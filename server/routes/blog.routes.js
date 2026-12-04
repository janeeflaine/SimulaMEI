/**
 * Blog do EuSempreMEI.
 *
 * Público (/api/blog): lista e artigo, leitura (uma por visita), "Mais lidos", anúncios,
 * imagens, feed RSS, sitemap e ads.txt; página HTML de cada artigo com título, descrição,
 * imagem e dados estruturados prontos para o Google e para o WhatsApp (pageHandler).
 *
 * Admin (/api/admin/blog): artigos (criar, editar, publicar, excluir), imagens, espaços de
 * anúncio e período dos "Mais lidos". Tudo registrado nos logs de auditoria.
 */
const express = require('express')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { rateLimit, ipKeyGenerator } = require('express-rate-limit')
const { db } = require('../db')
const { authMiddleware, adminMiddleware } = require('../middleware/auth')
const { getClientIp } = require('../middleware/requestContext')
const auditLogger = require('../utils/auditLogger')
const blog = require('../utils/blogContent')

const SITE = 'https://www.eusempremei.com.br'
const PAGE_SIZE = 8
const PERIODS = ['7d', '30d', '12m', 'all']
const DEFAULT_AUTHOR = 'Equipe EuSempreMEI'
const CATEGORY_LABEL = { impostos: 'DAS e impostos', limite: 'Limite e faturamento', dinheiro: 'Dinheiro do MEI', novidades: 'Novidades' }

// Política de segurança das páginas do blog (a mesma do vercel.json para /blog): libera o
// AdSense só aqui. O resto do site continua sem scripts e janelas de anúncio.
const BLOG_CSP = "default-src 'self'; script-src 'self' https://connect.facebook.net https://www.googletagmanager.com https://*.googlesyndication.com https://*.googletagservices.com https://*.googleadservices.com https://*.doubleclick.net https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https://*.facebook.com https://connect.facebook.net https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.g.doubleclick.net https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google; frame-src https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests"

// "Hoje" no horário de Brasília (leituras por dia e período dos "Mais lidos")
const TODAY_BR = "(NOW() AT TIME ZONE 'America/Sao_Paulo')::date"
const PERIOD_START = {
    '7d': `${TODAY_BR} - 6`,
    '30d': `${TODAY_BR} - 29`,
    '12m': `(${TODAY_BR} - INTERVAL '12 months' + INTERVAL '1 day')::date`,
}
const PUBLISHED = "p.status = 'published' AND p.published_at IS NOT NULL AND p.published_at <= NOW()"

const ipKey = (ip) => {
    try { return ipKeyGenerator(String(ip), 64) } catch (_) { return String(ip) }
}
const limiter = (windowMs, limit) => rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Muitos pedidos. Espere um pouco e tente de novo.' },
    keyGenerator: (req) => ipKey(getClientIp(req)),
    validate: { xForwardedForHeader: false, trustProxy: false },
})
// Leitura: no máximo 40 por IP a cada 10 minutos (o navegador já manda uma por artigo por visita)
const viewLimiter = limiter(10 * 60 * 1000, 40)

const isSlug = (s) => typeof s === 'string' && s.length <= 80 && blog.SLUG_RE.test(s)
const toId = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null)
const iso = (d) => (d ? new Date(d).toISOString() : null)

// Cartão da lista (sem o texto)
function cardOf(r) {
    return {
        slug: r.slug,
        title: r.title,
        lead: r.lead,
        category: r.category,
        cover: r.cover_url || null,
        publishedAt: iso(r.published_at),
        readMinutes: Number(r.read_minutes) || 1,
    }
}
const CARD_COLUMNS = 'p.id, p.slug, p.title, p.lead, p.category, p.cover_url, p.published_at, p.read_minutes'

async function getSetting(key) {
    const r = await db.query('SELECT value FROM system_settings WHERE key = $1', [key])
    return r.rows[0]?.value ?? null
}
async function setSetting(key, value) {
    await db.query(
        `INSERT INTO system_settings (key, value, "updatedAt") VALUES ($1, $2, CURRENT_TIMESTAMP)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = CURRENT_TIMESTAMP`,
        [key, value]
    )
}

// Anúncios gravados: { client, slots: { 'blog-topo': { type, ... } } }. Dado estranho no banco vira vazio.
async function readAds() {
    let raw = null
    try { raw = JSON.parse((await getSetting('blog_ads')) || 'null') } catch (_) { raw = null }
    const client = raw && typeof raw.client === 'string' && blog.AD_CLIENT_RE.test(raw.client) ? raw.client : null
    const slots = {}
    for (const k of blog.AD_SLOTS) {
        const s = raw?.slots?.[k]
        if (!s) continue
        const checked = blog.adSlotOf(s)
        if (!checked.error) slots[k] = checked.slot
    }
    return { client, slots }
}

async function readPeriod() {
    const p = await getSetting('blog_popular_period')
    return PERIODS.includes(p) ? p : '7d'
}

// Mais lidos do período (com leituras); se faltar, completa com os mais novos
async function popularPosts(period, limit = 5) {
    const since = PERIOD_START[period]
    const viewsJoin = since ? `AND v.day >= ${since}` : ''
    const r = await db.query(
        `SELECT ${CARD_COLUMNS}, COALESCE(SUM(v.views), 0)::int AS views
         FROM blog_posts p
         LEFT JOIN blog_post_views v ON v.post_id = p.id ${viewsJoin}
         WHERE ${PUBLISHED}
         GROUP BY p.id
         ORDER BY views DESC, p.published_at DESC
         LIMIT $1`,
        [limit]
    )
    return r.rows.map((row) => ({ ...cardOf(row), views: Number(row.views) || 0 }))
}

// ─── Público ─────────────────────────────────────────────────────────────────────────

const router = express.Router()

// Lista: ?category=&q=&page=. Na primeira página, sem filtro, o destaque vem à parte.
router.get('/posts', async (req, res) => {
    try {
        const category = blog.CATEGORIES.includes(req.query.category) ? req.query.category : null
        const q = typeof req.query.q === 'string' ? req.query.q.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
        const page = Math.min(500, Math.max(1, Number.parseInt(req.query.page, 10) || 1))

        const where = [PUBLISHED]
        const params = []
        if (category) { params.push(category); where.push(`p.category = $${params.length}`) }
        if (q) {
            params.push(`%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`)
            where.push(`(p.title ILIKE $${params.length} OR p.lead ILIKE $${params.length})`)
        }

        // Destaque: o último marcado como destaque (ou o mais novo), só sem filtro
        let featured = null
        if (!category && !q) {
            const f = await db.query(
                `SELECT ${CARD_COLUMNS} FROM blog_posts p WHERE ${PUBLISHED}
                 ORDER BY p.featured DESC, p.published_at DESC LIMIT 1`
            )
            if (f.rows[0]) {
                featured = f.rows[0]
                params.push(featured.id)
                where.push(`p.id <> $${params.length}`)
            }
        }

        const whereSql = where.join(' AND ')
        const count = await db.query(`SELECT COUNT(*)::int AS n FROM blog_posts p WHERE ${whereSql}`, params)
        const total = Number(count.rows[0]?.n) || 0
        const list = await db.query(
            `SELECT ${CARD_COLUMNS} FROM blog_posts p WHERE ${whereSql}
             ORDER BY p.published_at DESC, p.id DESC
             LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
            params
        )
        res.set('Cache-Control', 'public, max-age=60, s-maxage=60')
        res.json({
            featured: featured && page === 1 ? cardOf(featured) : null,
            posts: list.rows.map(cardOf),
            total: total + (featured ? 1 : 0),
            pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
            page,
        })
    } catch (err) {
        console.error('[blog] lista:', err.message)
        res.status(500).json({ message: 'Não deu para carregar os artigos.' })
    }
})

async function findPublished(slug) {
    const r = await db.query(`SELECT p.* FROM blog_posts p WHERE p.slug = $1 AND ${PUBLISHED}`, [slug])
    if (r.rows[0]) return { post: r.rows[0] }
    // Endereço antigo (o artigo mudou de endereço): manda para o novo
    const old = await db.query(`SELECT p.slug FROM blog_posts p WHERE $1 = ANY(p.old_slugs) AND ${PUBLISHED} LIMIT 1`, [slug])
    if (old.rows[0]) return { redirect: old.rows[0].slug }
    return {}
}

function postOf(r) {
    return {
        ...cardOf(r),
        seoTitle: r.seo_title || null,
        seoDescription: r.seo_description || null,
        coverAlt: r.cover_alt || '',
        html: r.content_html,
        toc: Array.isArray(r.toc) ? r.toc : [],
        sources: Array.isArray(r.sources) ? r.sources : [],
        author: r.author || DEFAULT_AUTHOR,
        updatedAt: iso(r.updated_at > r.published_at ? r.updated_at : r.published_at),
    }
}

router.get('/posts/:slug', async (req, res) => {
    try {
        const { slug } = req.params
        if (!isSlug(slug)) return res.status(404).json({ message: 'Artigo não encontrado.' })
        const found = await findPublished(slug)
        if (found.redirect) return res.json({ redirect: found.redirect })
        if (!found.post) return res.status(404).json({ message: 'Artigo não encontrado.' })
        const p = found.post
        // Leia também: primeiro da mesma categoria, depois os mais novos
        const rel = await db.query(
            `SELECT ${CARD_COLUMNS} FROM blog_posts p WHERE ${PUBLISHED} AND p.id <> $1
             ORDER BY (p.category = $2) DESC, p.published_at DESC LIMIT 3`,
            [p.id, p.category]
        )
        res.set('Cache-Control', 'public, max-age=60, s-maxage=60')
        res.json({ post: postOf(p), related: rel.rows.map(cardOf) })
    } catch (err) {
        console.error('[blog] artigo:', err.message)
        res.status(500).json({ message: 'Não deu para abrir o artigo.' })
    }
})

// Uma leitura (o navegador manda uma vez por artigo por visita). Só conta artigo publicado.
// Nada da pessoa é gravado: só o artigo, o dia e o total.
router.post('/posts/:slug/view', viewLimiter, async (req, res) => {
    try {
        const { slug } = req.params
        if (!isSlug(slug)) return res.status(204).end()
        await db.query(
            `INSERT INTO blog_post_views (post_id, day, views)
             SELECT p.id, ${TODAY_BR}, 1 FROM blog_posts p WHERE p.slug = $1 AND ${PUBLISHED}
             ON CONFLICT (post_id, day) DO UPDATE SET views = blog_post_views.views + 1`,
            [slug]
        )
        res.status(204).end()
    } catch (err) {
        console.error('[blog] leitura:', err.message)
        res.status(204).end()
    }
})

router.get('/popular', async (req, res) => {
    try {
        const period = await readPeriod()
        // 6: na página de um artigo ele mesmo sai da lista e ainda ficam 5
        const posts = await popularPosts(period, 6)
        res.set('Cache-Control', 'public, max-age=300, s-maxage=300')
        // O número de leituras fica só no admin
        res.json({ period, posts: posts.map(({ views, ...p }) => p) })
    } catch (err) {
        console.error('[blog] mais lidos:', err.message)
        res.status(500).json({ message: 'Não deu para carregar os mais lidos.' })
    }
})

// Espaços ligados (desligado não vai): o site monta o anúncio só com estes dados
router.get('/ads', async (req, res) => {
    try {
        const ads = await readAds()
        const slots = {}
        for (const [k, s] of Object.entries(ads.slots)) {
            if (s.type === 'off') continue
            if (s.type === 'adsense' && !ads.client) continue
            slots[k] = s
        }
        res.set('Cache-Control', 'public, max-age=300, s-maxage=300')
        res.json({ client: ads.client, slots })
    } catch (err) {
        console.error('[blog] anúncios:', err.message)
        res.json({ client: null, slots: {} })
    }
})

router.get('/images/:id', async (req, res) => {
    try {
        const id = String(req.params.id).replace(/\.(webp|jpe?g|png)$/, '')
        if (!/^[a-f0-9]{24}$/.test(id)) return res.status(404).end()
        const r = await db.query('SELECT mime, data FROM blog_images WHERE id = $1', [id])
        const img = r.rows[0]
        if (!img) return res.status(404).end()
        res.set({
            'Content-Type': img.mime,
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Content-Security-Policy': "default-src 'none'",
        })
        res.send(img.data)
    } catch (err) {
        console.error('[blog] imagem:', err.message)
        res.status(500).end()
    }
})

// ads.txt (pedido pelo Google na raiz do site: a Vercel manda /ads.txt para cá)
async function adsTxtHandler(req, res) {
    try {
        const { client } = await readAds()
        res.type('text/plain').set('Cache-Control', 'public, max-age=3600, s-maxage=3600')
        if (!client) return res.status(404).send('')
        res.send(`google.com, ${client.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n`)
    } catch (err) {
        res.status(503).type('text/plain').send('')
    }
}
router.get('/ads.txt', adsTxtHandler)

const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

async function feedHandler(req, res) {
    try {
        const r = await db.query(
            `SELECT p.slug, p.title, p.lead, p.category, p.published_at, p.author FROM blog_posts p
             WHERE ${PUBLISHED} ORDER BY p.published_at DESC LIMIT 30`
        )
        const items = r.rows.map((p) => `
    <item>
      <title>${xml(p.title)}</title>
      <link>${SITE}/blog/${p.slug}</link>
      <guid isPermaLink="true">${SITE}/blog/${p.slug}</guid>
      <pubDate>${new Date(p.published_at).toUTCString()}</pubDate>
      <category>${xml(CATEGORY_LABEL[p.category] || 'Blog')}</category>
      <description>${xml(p.lead)}</description>
    </item>`).join('')
        res.type('application/rss+xml; charset=utf-8').set('Cache-Control', 'public, max-age=600, s-maxage=600')
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Blog do EuSempreMEI</title>
    <link>${SITE}/blog</link>
    <atom:link href="${SITE}/blog/feed.xml" rel="self" type="application/rss+xml" />
    <description>DAS, limite de faturamento e o dinheiro do MEI, sem juridiquês.</description>
    <language>pt-BR</language>${items}
  </channel>
</rss>
`)
    } catch (err) {
        console.error('[blog] feed:', err.message)
        res.status(503).type('text/plain').send('')
    }
}
router.get('/feed.xml', feedHandler)

async function sitemapHandler(req, res) {
    try {
        const r = await db.query(`SELECT p.slug, p.updated_at, p.published_at FROM blog_posts p WHERE ${PUBLISHED} ORDER BY p.published_at DESC`)
        const last = r.rows.reduce((m, p) => Math.max(m, new Date(p.updated_at).getTime(), new Date(p.published_at).getTime()), 0)
        const urls = [`  <url><loc>${SITE}/blog</loc>${last ? `<lastmod>${new Date(last).toISOString()}</lastmod>` : ''}</url>`]
        for (const p of r.rows) {
            const mod = new Date(Math.max(new Date(p.updated_at).getTime(), new Date(p.published_at).getTime())).toISOString()
            urls.push(`  <url><loc>${SITE}/blog/${p.slug}</loc><lastmod>${mod}</lastmod></url>`)
        }
        res.type('application/xml; charset=utf-8').set('Cache-Control', 'public, max-age=600, s-maxage=600')
        res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`)
    } catch (err) {
        console.error('[blog] sitemap:', err.message)
        res.status(503).type('text/plain').send('')
    }
}
router.get('/sitemap.xml', sitemapHandler)

// ─── Página HTML pronta (Google, Discover e prévia do link no WhatsApp) ──────────────

let templateCache = null
async function indexTemplate() {
    if (templateCache) return templateCache
    const candidates = [
        path.join(__dirname, '../../client/dist/index.html'),
        path.join(process.cwd(), 'client/dist/index.html'),
    ]
    for (const file of candidates) {
        try {
            const html = fs.readFileSync(file, 'utf8')
            if (html.includes('<div id="root">')) { templateCache = html; return html }
        } catch (_) { /* tenta o próximo */ }
    }
    // Último recurso: a página publicada do próprio site (nunca um endereço vindo do pedido)
    const res = await fetch(`${SITE}/index.html`, { signal: AbortSignal.timeout(4000) })
    const html = await res.text()
    if (!res.ok || !html.includes('<div id="root">')) throw new Error('página base indisponível')
    templateCache = html
    return html
}

const attr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
// JSON dentro de <script type="application/ld+json">: nada que feche a marca
const jsonLd = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
const absolute = (url) => (url && url.startsWith('/') ? SITE + url : url)

function renderHead(template, { title, description, url, image, imageAlt, type = 'website', robots = 'index, follow, max-image-preview:large', ld = [], extra = '' }) {
    let html = template
        .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
        .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
        .replace(/<meta\s+property="og:title"[^>]*>\s*/i, '')
        .replace(/<meta\s+property="og:url"[^>]*>\s*/i, '')
        .replace(/<link\s+rel="canonical"[^>]*>\s*/i, '')
    const tags = [
        `<title>${attr(title)}</title>`,
        `<meta name="description" content="${attr(description)}" />`,
        `<meta name="robots" content="${attr(robots)}" />`,
        `<link rel="canonical" href="${attr(url)}" />`,
        `<link rel="alternate" type="application/rss+xml" title="Blog do EuSempreMEI" href="${SITE}/blog/feed.xml" />`,
        `<meta property="og:type" content="${type}" />`,
        `<meta property="og:locale" content="pt_BR" />`,
        `<meta property="og:title" content="${attr(title)}" />`,
        `<meta property="og:description" content="${attr(description)}" />`,
        `<meta property="og:url" content="${attr(url)}" />`,
        image ? `<meta property="og:image" content="${attr(image)}" />` : '',
        image ? '<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="675" />' : '',
        image && imageAlt ? `<meta property="og:image:alt" content="${attr(imageAlt)}" />` : '',
        `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
        extra,
        ...ld.map((o) => `<script type="application/ld+json">${jsonLd(o)}</script>`),
    ].filter(Boolean).join('\n    ')
    return html.replace('</head>', `    ${tags}\n  </head>`)
}

async function pageHandler(req, res) {
    const slug = req.params.slug
    let template
    try {
        template = await indexTemplate()
    } catch (err) {
        console.error('[blog] página base:', err.message)
        return res.status(503).type('text/plain').set('Retry-After', '30').send('O blog está indisponível agora. Tente de novo em alguns segundos.')
    }
    try {
        res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': BLOG_CSP, 'X-Frame-Options': 'DENY' })

        if (!slug) {
            res.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600')
            return res.send(renderHead(template, {
                title: 'Blog do EuSempreMEI: DAS, limite e dinheiro do MEI',
                description: 'O que todo MEI precisa saber, sem juridiquês: DAS, limite de faturamento, declaração anual e dinheiro do negócio, com as fontes oficiais.',
                url: `${SITE}/blog`,
                ld: [{ '@context': 'https://schema.org', '@type': 'Blog', name: 'Blog do EuSempreMEI', url: `${SITE}/blog`, inLanguage: 'pt-BR', publisher: { '@type': 'Organization', name: 'EuSempreMEI', url: SITE } }],
            }))
        }

        if (!isSlug(slug)) return res.status(404).send(renderHead(template, { title: 'Artigo não encontrado | Blog do EuSempreMEI', description: 'Este artigo não existe.', url: `${SITE}/blog`, robots: 'noindex' }))
        const found = await findPublished(slug)
        if (found.redirect) return res.redirect(301, `/blog/${found.redirect}`)
        if (!found.post) {
            res.set('Cache-Control', 'no-store')
            return res.status(404).send(renderHead(template, { title: 'Artigo não encontrado | Blog do EuSempreMEI', description: 'Este artigo não existe ou mudou de endereço.', url: `${SITE}/blog`, robots: 'noindex' }))
        }

        const p = postOf(found.post)
        const url = `${SITE}/blog/${p.slug}`
        const image = absolute(p.cover)
        const description = p.seoDescription || p.lead
        res.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600')
        res.send(renderHead(template, {
            title: `${p.seoTitle || p.title} | EuSempreMEI`,
            description,
            url,
            image,
            imageAlt: p.coverAlt,
            type: 'article',
            extra: [
                `<meta property="article:published_time" content="${attr(p.publishedAt)}" />`,
                `<meta property="article:modified_time" content="${attr(p.updatedAt)}" />`,
                `<meta property="article:section" content="${attr(CATEGORY_LABEL[p.category] || 'Blog')}" />`,
            ].join('\n    '),
            ld: [
                {
                    '@context': 'https://schema.org',
                    '@type': 'BlogPosting',
                    headline: p.title.slice(0, 110),
                    description,
                    ...(image ? { image: [image] } : {}),
                    datePublished: p.publishedAt,
                    dateModified: p.updatedAt,
                    inLanguage: 'pt-BR',
                    articleSection: CATEGORY_LABEL[p.category] || 'Blog',
                    author: p.author === DEFAULT_AUTHOR
                        ? { '@type': 'Organization', name: DEFAULT_AUTHOR, url: SITE }
                        : { '@type': 'Person', name: p.author },
                    publisher: { '@type': 'Organization', name: 'EuSempreMEI', url: SITE, logo: { '@type': 'ImageObject', url: `${SITE}/favicon.svg` } },
                    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
                },
                {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                        { '@type': 'ListItem', position: 1, name: 'Blog', item: `${SITE}/blog` },
                        { '@type': 'ListItem', position: 2, name: p.title, item: url },
                    ],
                },
            ],
        }))
    } catch (err) {
        // Banco fora do ar: entrega a página do site sem os dados do artigo (o site busca de novo)
        console.error('[blog] página:', err.message)
        res.status(200).set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': BLOG_CSP }).send(template)
    }
}
router.get('/page', pageHandler)
router.get('/page/:slug', pageHandler)

// ─── Admin ───────────────────────────────────────────────────────────────────────────

const admin = express.Router()
admin.use(authMiddleware)
admin.use(adminMiddleware)
admin.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next() })

const audit = (req, event_type, extra = {}) => auditLogger.log({
    level: 'INFO',
    event_type,
    actor: { user_id: req.user?.id, role: req.user?.role },
    context: req.context || {},
    ...extra,
})

function adminPostOf(r) {
    return {
        id: r.id,
        slug: r.slug,
        title: r.title,
        lead: r.lead,
        category: r.category,
        seoTitle: r.seo_title || '',
        seoDescription: r.seo_description || '',
        coverUrl: r.cover_url || '',
        coverAlt: r.cover_alt || '',
        html: r.content_html,
        sources: Array.isArray(r.sources) ? r.sources : [],
        author: r.author || '',
        status: r.status,
        featured: !!r.featured,
        readMinutes: Number(r.read_minutes) || 1,
        publishedAt: iso(r.published_at),
        updatedAt: iso(r.updated_at),
        createdAt: iso(r.created_at),
    }
}

admin.get('/posts', async (req, res) => {
    try {
        const r = await db.query(
            `SELECT p.id, p.slug, p.title, p.category, p.status, p.featured, p.cover_url, p.published_at, p.updated_at, p.read_minutes,
                    COALESCE((SELECT SUM(v.views) FROM blog_post_views v WHERE v.post_id = p.id), 0)::int AS views
             FROM blog_posts p
             ORDER BY (p.status = 'draft') DESC, COALESCE(p.published_at, p.updated_at) DESC, p.id DESC`
        )
        res.json({
            posts: r.rows.map((p) => ({
                id: p.id,
                slug: p.slug,
                title: p.title,
                category: p.category,
                status: p.status,
                scheduled: p.status === 'published' && p.published_at && new Date(p.published_at) > new Date(),
                featured: !!p.featured,
                cover: p.cover_url || null,
                publishedAt: iso(p.published_at),
                updatedAt: iso(p.updated_at),
                readMinutes: Number(p.read_minutes) || 1,
                views: Number(p.views) || 0,
            })),
        })
    } catch (err) {
        console.error('[blog admin] lista:', err.message)
        res.status(500).json({ message: 'Não deu para carregar os artigos.' })
    }
})

admin.get('/posts/:id', async (req, res) => {
    const id = toId(req.params.id)
    if (!id) return res.status(404).json({ message: 'Artigo não encontrado.' })
    try {
        const r = await db.query('SELECT * FROM blog_posts WHERE id = $1', [id])
        if (!r.rows[0]) return res.status(404).json({ message: 'Artigo não encontrado.' })
        res.json({ post: adminPostOf(r.rows[0]) })
    } catch (err) {
        console.error('[blog admin] artigo:', err.message)
        res.status(500).json({ message: 'Não deu para abrir o artigo.' })
    }
})

// Endereço em uso por outro artigo (atual ou antigo)
async function slugTaken(slug, exceptId) {
    const r = await db.query(
        'SELECT id FROM blog_posts WHERE (slug = $1 OR $1 = ANY(old_slugs)) AND id <> $2 LIMIT 1',
        [slug, exceptId || 0]
    )
    return !!r.rows[0]
}

const SLUG_TAKEN = { message: 'Já existe um artigo com este endereço. Escolha outro.', reason: 'slug' }

admin.post('/posts', async (req, res) => {
    const checked = await blog.postDataOf(req.body)
    if (checked.error) return res.status(400).json({ message: checked.error })
    const d = checked.data
    try {
        if (await slugTaken(d.slug)) return res.status(409).json(SLUG_TAKEN)
        const publishedAt = d.status === 'published' ? (d.publishedAt || new Date().toISOString()) : d.publishedAt
        const r = await db.query(
            `INSERT INTO blog_posts (slug, title, seo_title, seo_description, lead, category, cover_url, cover_alt,
                content_html, toc, sources, author, status, featured, read_minutes, published_at, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13,$14,$15,$16,$17)
             RETURNING *`,
            [d.slug, d.title, d.seoTitle || null, d.seoDescription || null, d.lead, d.category, d.coverUrl || null, d.coverAlt || null,
                d.html, JSON.stringify(d.toc), JSON.stringify(d.sources), d.author, d.status, d.featured, d.readMinutes, publishedAt, req.user.id]
        )
        const post = r.rows[0]
        await audit(req, 'BLOG_POST_CREATED', { target: { resource_type: 'blog_post', resource_id: post.id }, metadata: { slug: post.slug, title: post.title, status: post.status } })
        res.status(201).json({ post: adminPostOf(post) })
    } catch (err) {
        if (err.code === '23505') return res.status(409).json(SLUG_TAKEN)
        console.error('[blog admin] criar:', err.message)
        res.status(500).json({ message: 'Não deu para salvar o artigo.' })
    }
})

admin.put('/posts/:id', async (req, res) => {
    const id = toId(req.params.id)
    if (!id) return res.status(404).json({ message: 'Artigo não encontrado.' })
    const checked = await blog.postDataOf(req.body)
    if (checked.error) return res.status(400).json({ message: checked.error })
    const d = checked.data
    try {
        const cur = await db.query('SELECT id, slug, status, published_at FROM blog_posts WHERE id = $1', [id])
        const before = cur.rows[0]
        if (!before) return res.status(404).json({ message: 'Artigo não encontrado.' })
        if (await slugTaken(d.slug, id)) return res.status(409).json(SLUG_TAKEN)
        // Publicado e sem data: mantém a data da primeira publicação (ou agora)
        const publishedAt = d.publishedAt || (d.status === 'published' ? (iso(before.published_at) || new Date().toISOString()) : null)
        // Mudou o endereço de um artigo que já saiu: o antigo continua levando ao novo
        const keepOld = before.slug !== d.slug && before.status === 'published' && before.published_at && new Date(before.published_at) <= new Date()
        const r = await db.query(
            `UPDATE blog_posts SET slug = $2, title = $3, seo_title = $4, seo_description = $5, lead = $6, category = $7,
                cover_url = $8, cover_alt = $9, content_html = $10, toc = $11::jsonb, sources = $12::jsonb, author = $13,
                status = $14, featured = $15, read_minutes = $16, published_at = $17, updated_at = NOW(),
                old_slugs = CASE WHEN $18::boolean THEN array_remove(array_append(old_slugs, slug), $2) ELSE array_remove(old_slugs, $2) END
             WHERE id = $1
             RETURNING *`,
            [id, d.slug, d.title, d.seoTitle || null, d.seoDescription || null, d.lead, d.category, d.coverUrl || null, d.coverAlt || null,
                d.html, JSON.stringify(d.toc), JSON.stringify(d.sources), d.author, d.status, d.featured, d.readMinutes, publishedAt, keepOld]
        )
        const post = r.rows[0]
        if (!post) return res.status(404).json({ message: 'Artigo não encontrado.' })
        await audit(req, 'BLOG_POST_UPDATED', {
            target: { resource_type: 'blog_post', resource_id: id },
            changes: { old_value: { slug: before.slug, status: before.status }, new_value: { slug: post.slug, status: post.status } },
            metadata: { title: post.title },
        })
        res.json({ post: adminPostOf(post) })
    } catch (err) {
        if (err.code === '23505') return res.status(409).json(SLUG_TAKEN)
        console.error('[blog admin] editar:', err.message)
        res.status(500).json({ message: 'Não deu para salvar o artigo.' })
    }
})

admin.delete('/posts/:id', async (req, res) => {
    const id = toId(req.params.id)
    if (!id) return res.status(404).json({ message: 'Artigo não encontrado.' })
    try {
        const r = await db.query('DELETE FROM blog_posts WHERE id = $1 RETURNING id, slug, title, status', [id])
        const post = r.rows[0]
        if (!post) return res.status(404).json({ message: 'Artigo não encontrado.' })
        await audit(req, 'BLOG_POST_DELETED', { level: 'WARN', target: { resource_type: 'blog_post', resource_id: id }, metadata: { slug: post.slug, title: post.title, status: post.status } })
        res.json({ deleted: { id: post.id, slug: post.slug } })
    } catch (err) {
        console.error('[blog admin] excluir:', err.message)
        res.status(500).json({ message: 'Não deu para excluir o artigo.' })
    }
})

// Imagem enviada pelo admin (capa ou dentro do texto): o site já reduz para 1200 px em WebP.
// Confere o tipo pelo conteúdo do arquivo, não só pelo nome.
const MAX_IMAGE = 1.5 * 1024 * 1024
const MAGIC = {
    'image/webp': (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
    'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/png': (b) => b.length > 8 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
}
admin.post('/images', async (req, res) => {
    const m = typeof req.body?.dataUrl === 'string' && req.body.dataUrl.match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/)
    if (!m) return res.status(400).json({ message: 'Envie uma imagem WebP, JPG ou PNG.' })
    const buf = Buffer.from(m[2], 'base64')
    if (!buf.length || buf.length > MAX_IMAGE) return res.status(413).json({ message: 'A imagem pode ter até 1,5 MB.' })
    if (!MAGIC[m[1]](buf)) return res.status(400).json({ message: 'O arquivo não é uma imagem válida.' })
    try {
        const id = crypto.randomBytes(12).toString('hex')
        await db.query('INSERT INTO blog_images (id, mime, data, bytes, created_by) VALUES ($1, $2, $3, $4, $5)', [id, m[1], buf, buf.length, req.user.id])
        await audit(req, 'BLOG_IMAGE_UPLOADED', { target: { resource_type: 'blog_image', resource_id: id }, metadata: { mime: m[1], bytes: buf.length } })
        res.status(201).json({ url: `/api/blog/images/${id}` })
    } catch (err) {
        console.error('[blog admin] imagem:', err.message)
        res.status(500).json({ message: 'Não deu para guardar a imagem.' })
    }
})

admin.get('/ads', async (req, res) => {
    try {
        res.json(await readAds())
    } catch (err) {
        console.error('[blog admin] anúncios:', err.message)
        res.status(500).json({ message: 'Não deu para carregar os anúncios.' })
    }
})

admin.put('/ads/:slot', async (req, res) => {
    const name = req.params.slot
    if (!blog.AD_SLOTS.includes(name)) return res.status(404).json({ message: 'Espaço de anúncio não encontrado.' })
    const checked = blog.adSlotOf(req.body)
    if (checked.error) return res.status(400).json({ message: checked.error })
    try {
        const ads = await readAds()
        const before = ads.slots[name] || { type: 'off' }
        let client = ads.client
        if (checked.slot.type === 'adsense') {
            if (!checked.client && !client) return res.status(400).json({ message: 'O código não tem o ID do editor (ca-pub-…). Copie o bloco inteiro do AdSense.' })
            if (checked.client && client && checked.client !== client) {
                // Outro ID de editor: só se nenhum outro espaço usa o atual
                const others = Object.entries(ads.slots).some(([k, s]) => k !== name && s.type === 'adsense')
                if (others) return res.status(409).json({ message: `Este código é de outra conta do AdSense (${checked.client}). Os outros espaços usam ${client}.` })
            }
            client = checked.client || client
        }
        const slots = { ...ads.slots, [name]: checked.slot }
        await setSetting('blog_ads', JSON.stringify({ client, slots }))
        await audit(req, 'BLOG_ADS_UPDATED', {
            target: { resource_type: 'blog_ad', resource_id: name },
            changes: { old_value: { type: before.type }, new_value: { type: checked.slot.type } },
            metadata: { slot: name, ...(checked.slot.type === 'adsense' ? { block: checked.slot.slot } : {}) },
        })
        res.json({ client, slot: checked.slot })
    } catch (err) {
        console.error('[blog admin] salvar anúncio:', err.message)
        res.status(500).json({ message: 'Não deu para salvar o espaço.' })
    }
})

admin.get('/popular', async (req, res) => {
    try {
        const period = PERIODS.includes(req.query.period) ? req.query.period : await readPeriod()
        res.json({ period, posts: await popularPosts(period) })
    } catch (err) {
        console.error('[blog admin] mais lidos:', err.message)
        res.status(500).json({ message: 'Não deu para carregar os mais lidos.' })
    }
})

admin.put('/popular', async (req, res) => {
    const period = req.body?.period
    if (!PERIODS.includes(period)) return res.status(400).json({ message: 'Período inválido.' })
    try {
        const before = await readPeriod()
        await setSetting('blog_popular_period', period)
        await audit(req, 'BLOG_POPULAR_UPDATED', { changes: { old_value: { period: before }, new_value: { period } } })
        res.json({ period })
    } catch (err) {
        console.error('[blog admin] período:', err.message)
        res.status(500).json({ message: 'Não deu para salvar o período.' })
    }
})

module.exports = { router, admin, pageHandler, feedHandler, sitemapHandler, adsTxtHandler, BLOG_CSP, _resetTemplate: () => { templateCache = null } }
