/**
 * Blog: limpeza do texto dos artigos, sumário, conferência dos dados e dos anúncios.
 *
 * O texto do artigo (HTML) vem do editor do admin. Ele é limpo aqui, no servidor, antes
 * de gravar: só ficam as marcas de texto da lista abaixo (sem script, estilo, iframe,
 * eventos como onclick, nem links javascript:). O site limpa de novo com o DOMPurify.
 */
// Leitor de HTML (htmlparser2): carregado só quando um artigo é salvo, com import(), que
// funciona na Vercel (lá o require de pacote em módulo ES falha, como já acontecia com o
// svix). No Jest o import() não funciona: lá vem pelo require do próprio Node.
let parserModule = null
async function loadParser() {
    if (parserModule) return parserModule
    try {
        parserModule = await import('htmlparser2')
    } catch (err) {
        parserModule = process.getBuiltinModule('module').createRequire(__filename)('htmlparser2')
    }
    return parserModule
}

const CATEGORIES = ['impostos', 'limite', 'dinheiro', 'novidades']
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const IMAGE_PATH_RE = /^\/api\/blog\/images\/[a-f0-9]{24}$/
const MAX_HTML = 200000

// Endereço de imagem aceito: do próprio site (imagem enviada pelo admin) ou https
// Aspas, espaços, < > e crase nunca aparecem num endereço de verdade (o navegador os codifica)
const BAD_URL_CHARS = /["'<>`\s\\]/

function isSafeImageUrl(url) {
    if (typeof url !== 'string' || url.length > 500 || BAD_URL_CHARS.test(url)) return false
    if (IMAGE_PATH_RE.test(url)) return true
    try {
        const u = new URL(url)
        return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password
    } catch {
        return false
    }
}

// Link aceito: https, http, e-mail, telefone, âncora (#) ou caminho do site (/...)
function isSafeHref(href) {
    if (typeof href !== 'string' || href.length > 1000 || BAD_URL_CHARS.test(href)) return false
    if (/^#[A-Za-z0-9_-]{1,80}$/.test(href)) return true
    if (href.startsWith('/') && !href.startsWith('//') && !/[\\\s]/.test(href)) return true
    try {
        const u = new URL(href)
        return ['https:', 'http:', 'mailto:', 'tel:'].includes(u.protocol)
    } catch {
        return false
    }
}

const isExternal = (href) => /^(https?:)?\/\//i.test(href)

// Texto do título vira o id usado no sumário ("Quanto custa pagar atrasado" → "quanto-custa-pagar-atrasado")
function slugify(text, max = 80) {
    return String(text || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/&[a-z]+;/g, ' ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, max)
        .replace(/-+$/g, '')
}

const decodeEntities = (s) => String(s)
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")

const plainText = (html) => decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

// Marcas que ficam (o resto sai, mantendo o texto de dentro) e as que saem com o conteúdo
const ALLOWED_TAGS = new Set([
    'p', 'h2', 'h3', 'h4', 'strong', 'em', 'u', 's', 'mark', 'sup', 'sub', 'small',
    'a', 'ul', 'ol', 'li', 'blockquote', 'br', 'hr', 'code', 'pre',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
    'figure', 'figcaption', 'img', 'div',
    'details', 'summary', // pergunta que abre e fecha (acordeão)
])
const RENAME = { b: 'strong', i: 'em', h1: 'h2' }
const VOID_TAGS = new Set(['br', 'hr', 'img'])
const DROP_WITH_CONTENT = new Set([
    'script', 'style', 'textarea', 'option', 'select', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed',
    'svg', 'math', 'template', 'title', 'head', 'xmp', 'noembed', 'noframes', 'plaintext', 'canvas', 'audio', 'video',
])
const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s) => escText(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const intIn = (v, min, max) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= min && n <= max ? String(n) : null
}

// Atributos de cada marca, já conferidos (o que não está aqui sai). null = a marca sai e o texto fica.
function attrsFor(tag, a) {
    const out = []
    if (tag === 'a') {
        const href = String(a.href || '').trim()
        if (!isSafeHref(href)) return null
        out.push(['href', href])
        if (a.title) out.push(['title', String(a.title).slice(0, 200)])
        // Link para fora abre em outra aba e não passa a página de origem
        if (isExternal(href) || a.target === '_blank') out.push(['target', '_blank'], ['rel', 'noopener noreferrer'])
    } else if (tag === 'img') {
        const src = String(a.src || '').trim()
        if (!isSafeImageUrl(src)) return null
        out.push(['src', src], ['alt', String(a.alt || '').slice(0, 200)])
        for (const k of ['width', 'height']) { const n = intIn(a[k], 1, 4000); if (n) out.push([k, n]) }
        out.push(['loading', 'lazy'])
    } else if (tag === 'th' || tag === 'td') {
        for (const k of ['colspan', 'rowspan']) { const n = intIn(a[k], 1, 50); if (n) out.push([k, n]) }
        if (tag === 'th' && ['row', 'col', 'rowgroup', 'colgroup'].includes(a.scope)) out.push(['scope', a.scope])
    } else if (tag === 'div' || tag === 'p') {
        if (String(a.class || '').split(/\s+/).includes('blg-callout')) out.push(['class', 'blg-callout'])
    } else if (tag === 'ol') {
        const n = intIn(a.start, 0, 10000)
        if (n) out.push(['start', n])
    }
    return out
}

/**
 * Limpa o HTML do artigo e monta o sumário pelos títulos <h2> (cada um ganha um id).
 * O HTML é lido e escrito de novo do zero: só saem as marcas e os atributos da lista,
 * com todo texto e valor escapados. Devolve { html, toc: [{ id, text }], words, readMinutes }.
 */
async function cleanArticleHtml(raw) {
    const { Parser } = await loadParser()
    let out = ''
    let skip = 0 // dentro de uma marca que sai com o conteúdo (script, style, svg...)
    const stack = [] // marcas abertas: { tag, written }
    const parser = new Parser({
        onopentag(name, attribs) {
            if (skip) { skip++; return }
            if (DROP_WITH_CONTENT.has(name)) { skip = 1; return }
            const tag = RENAME[name] || name
            const attrs = ALLOWED_TAGS.has(tag) ? attrsFor(tag, attribs) : null
            const written = !!attrs
            if (written) out += `<${tag}${attrs.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')}${VOID_TAGS.has(tag) ? ' /' : ''}>`
            if (!VOID_TAGS.has(name)) stack.push({ name, tag, written })
        },
        ontext(text) {
            if (!skip) out += escText(text)
        },
        onclosetag(name) {
            if (skip) { skip--; return }
            if (VOID_TAGS.has(name)) return
            const i = stack.map((e) => e.name).lastIndexOf(name)
            if (i === -1) return
            while (stack.length > i) {
                const e = stack.pop()
                if (e.written) out += `</${e.tag}>`
            }
        },
    }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true, recognizeSelfClosing: false, recognizeCDATA: false })
    parser.write(String(raw || ''))
    parser.end()
    while (stack.length) {
        const e = stack.pop()
        if (e.written) out += `</${e.tag}>`
    }

    // Sumário: ids estáveis a partir do texto de cada <h2> (repetidos ganham -2, -3...)
    const used = new Set()
    const toc = []
    const withIds = out.replace(/<(h2|h3)>([\s\S]*?)<\/\1>/g, (m, tag, inner) => {
        const text = plainText(inner).slice(0, 160)
        let id = slugify(text, 60) || 'secao'
        let n = 2
        while (used.has(id)) id = `${slugify(text, 56) || 'secao'}-${n++}`
        used.add(id)
        if (tag === 'h2' && text) toc.push({ id, text })
        return `<${tag} id="${id}">${inner}</${tag}>`
    })

    const words = plainText(withIds).split(' ').filter(Boolean).length
    return { html: withIds, toc: toc.slice(0, 40), words, readMinutes: Math.max(1, Math.round(words / 200)) }
}

const cleanLine = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim() : v)

/**
 * Confere os dados de um artigo vindos do admin. Devolve { error } ou { data }.
 * Campos: title, slug, category, lead, seoTitle, seoDescription, coverUrl, coverAlt,
 * html, sources [{ title, url }], author, status (draft|published), publishedAt, featured.
 */
async function postDataOf(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Dados do artigo inválidos.' }
    const str = (k) => (body[k] == null ? '' : body[k])
    for (const k of ['title', 'slug', 'category', 'lead', 'seoTitle', 'seoDescription', 'coverUrl', 'coverAlt', 'html', 'author', 'status', 'publishedAt']) {
        if (body[k] != null && typeof body[k] !== 'string') return { error: `O campo ${k} precisa ser texto.` }
    }

    const title = cleanLine(str('title'))
    if (title.length < 5 || title.length > 140) return { error: 'O título precisa ter de 5 a 140 letras.' }

    const slug = String(str('slug')).trim().toLowerCase() || slugify(title)
    if (slug.length < 3 || slug.length > 80 || !SLUG_RE.test(slug)) return { error: 'O endereço precisa ter de 3 a 80 letras minúsculas, números e hífens (ex.: limite-do-mei-2027).' }

    const category = String(str('category'))
    if (!CATEGORIES.includes(category)) return { error: 'Escolha a categoria do artigo.' }

    const lead = cleanLine(str('lead'))
    if (lead.length > 320) return { error: 'O resumo pode ter até 320 letras.' }
    const seoTitle = cleanLine(str('seoTitle'))
    if (seoTitle.length > 70) return { error: 'O título para o Google pode ter até 70 letras.' }
    const seoDescription = cleanLine(str('seoDescription'))
    if (seoDescription.length > 170) return { error: 'A descrição para o Google pode ter até 170 letras.' }

    const coverUrl = String(str('coverUrl')).trim()
    if (coverUrl && !isSafeImageUrl(coverUrl)) return { error: 'A capa precisa ser uma imagem enviada aqui ou um endereço https.' }
    const coverAlt = cleanLine(str('coverAlt'))
    if (coverAlt.length > 160) return { error: 'A descrição da capa pode ter até 160 letras.' }

    const rawHtml = String(str('html'))
    if (rawHtml.length > MAX_HTML) return { error: 'O texto do artigo está grande demais.' }
    let article
    try {
        article = await cleanArticleHtml(rawHtml)
    } catch (err) {
        console.error('[blog] limpeza do texto:', err && err.message)
        return { error: 'Não deu para conferir o texto do artigo agora. Tente de novo em alguns minutos.' }
    }

    let sources = body.sources == null ? [] : body.sources
    if (!Array.isArray(sources) || sources.length > 20) return { error: 'Coloque até 20 fontes.' }
    const seen = new Set()
    const cleanSources = []
    for (const s of sources) {
        if (!s || typeof s !== 'object' || typeof s.title !== 'string' || typeof s.url !== 'string') return { error: 'Cada fonte precisa de nome e endereço.' }
        const t = cleanLine(s.title)
        const u = s.url.trim()
        if (!t && !u) continue
        if (t.length < 2 || t.length > 200) return { error: 'O nome de cada fonte precisa ter de 2 a 200 letras.' }
        let ok = false
        try { ok = ['https:', 'http:'].includes(new URL(u).protocol) && u.length <= 500 } catch { ok = false }
        if (!ok) return { error: `O endereço da fonte "${t.slice(0, 40)}" precisa começar com https://.` }
        if (seen.has(u)) continue
        seen.add(u)
        cleanSources.push({ title: t, url: u })
    }

    const author = cleanLine(str('author'))
    if (author.length > 80) return { error: 'O nome do autor pode ter até 80 letras.' }

    const status = str('status') || 'draft'
    if (!['draft', 'published'].includes(status)) return { error: 'Situação do artigo inválida.' }

    let publishedAt = null
    if (str('publishedAt')) {
        const raw = str('publishedAt')
        const d = new Date(raw)
        const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
        const dayExists = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDate() === +m[3]
        if (!dayExists || Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2020 || d.getUTCFullYear() > 2100) return { error: 'Data de publicação inválida.' }
        publishedAt = d.toISOString()
    }
    if (status === 'published') {
        if (lead.length < 20) return { error: 'Para publicar, escreva um resumo de pelo menos 20 letras.' }
        if (article.words < 50) return { error: 'Para publicar, o texto do artigo precisa ter pelo menos 50 palavras.' }
    }
    if (body.featured != null && typeof body.featured !== 'boolean') return { error: 'Destaque inválido.' }

    return {
        data: {
            title, slug, category, lead, seoTitle, seoDescription, coverUrl, coverAlt,
            html: article.html, toc: article.toc, readMinutes: article.readMinutes,
            sources: cleanSources, author: author || null, status, publishedAt, featured: body.featured === true,
        },
    }
}

// ---- Anúncios ----------------------------------------------------------------------

const AD_SLOTS = ['blog-topo', 'lista-entre', 'artigo-meio', 'artigo-fim', 'lateral-1', 'lateral-2']
const AD_CLIENT_RE = /^ca-pub-\d{16}$/
const AD_SLOT_RE = /^\d{8,12}$/
const AD_FORMATS = ['auto', 'fluid', 'rectangle', 'horizontal', 'vertical']
const AD_LAYOUT_RE = /^[-+a-z0-9,]{1,60}$/i

/**
 * Confere a configuração de um espaço de anúncio. O código colado do AdSense nunca chega
 * aqui: o admin manda só os dados do bloco (cliente, número do bloco, formato...).
 * Devolve { error } ou { slot, client } (client = ID do editor do AdSense, se veio).
 */
function adSlotOf(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Dados do anúncio inválidos.' }
    const type = body.type
    if (type === 'off') return { slot: { type: 'off' } }
    if (type === 'adsense') {
        const client = body.client == null || body.client === '' ? null : body.client
        if (client !== null && (typeof client !== 'string' || !AD_CLIENT_RE.test(client))) return { error: 'O ID do editor (ca-pub-…) não parece certo.' }
        if (typeof body.slot !== 'string' || !AD_SLOT_RE.test(body.slot)) return { error: 'Não achei o número do bloco (data-ad-slot).' }
        const format = body.format == null || body.format === '' ? null : body.format
        if (format !== null && !AD_FORMATS.includes(format)) return { error: 'Formato do bloco não reconhecido.' }
        const layout = body.layout == null || body.layout === '' ? null : body.layout
        if (layout !== null && (typeof layout !== 'string' || !AD_LAYOUT_RE.test(layout))) return { error: 'Layout do bloco não reconhecido.' }
        if (body.responsive != null && typeof body.responsive !== 'boolean') return { error: 'Opção responsiva inválida.' }
        return { client, slot: { type: 'adsense', slot: body.slot, format, layout, responsive: body.responsive === true } }
    }
    if (type === 'house') {
        const image = typeof body.image === 'string' ? body.image.trim() : ''
        const href = typeof body.href === 'string' ? body.href.trim() : ''
        const alt = cleanLine(typeof body.alt === 'string' ? body.alt : '')
        if (!isSafeImageUrl(image) && !(image.startsWith('/') && !image.startsWith('//') && /^\/[A-Za-z0-9/_.-]{1,200}$/.test(image))) {
            return { error: 'A imagem do banner precisa ser um endereço https ou do site (/...).' }
        }
        if (!/^https:\/\//i.test(href) && !(href.startsWith('/') && !href.startsWith('//'))) return { error: 'O link do banner precisa começar com https:// ou / (página do site).' }
        if (!isSafeHref(href)) return { error: 'O link do banner não é válido.' }
        if (alt.length < 3 || alt.length > 120) return { error: 'Escreva o texto da imagem (3 a 120 letras).' }
        return { slot: { type: 'house', image, href, alt } }
    }
    return { error: 'Escolha o que mostrar no espaço.' }
}

module.exports = {
    CATEGORIES, SLUG_RE, AD_SLOTS, AD_CLIENT_RE,
    cleanArticleHtml, postDataOf, adSlotOf, slugify, plainText, isSafeImageUrl, isSafeHref,
}
