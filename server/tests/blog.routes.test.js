/**
 * Blog: texto dos artigos limpo no servidor, dados conferidos, anúncios sem código colado,
 * rotas do admin só para administradores, página HTML sem injeção e política de segurança
 * que libera o AdSense só no blog.
 */
const mockDb = { query: jest.fn() }
jest.mock('../db', () => ({ db: mockDb, pool: { query: jest.fn(), connect: jest.fn() } }))
let mockRole = 'ADMIN'
jest.mock('../middleware/auth', () => ({
    authMiddleware: (req, res, next) => { req.user = { id: 1, role: mockRole }; next() },
    adminMiddleware: (req, res, next) => (req.user.role === 'ADMIN' ? next() : res.status(403).json({ message: 'Acesso negado.' })),
}))
const mockAudit = { log: jest.fn(async () => {}) }
jest.mock('../utils/auditLogger', () => mockAudit)

const fs = require('fs')
const path = require('path')
const express = require('express')
const request = require('supertest')
const blog = require('../utils/blogContent')
const routes = require('../routes/blog.routes')

const app = express()
app.use(express.json({ limit: '10mb' }))
app.use('/api/blog', routes.router)
app.use('/api/admin/blog', routes.admin)
app.get('/blog/:slug', routes.pageHandler)

const TEMPLATE = '<!doctype html><html><head><meta charset="UTF-8" /><meta name="description" content="x" /><meta property="og:title" content="x" /><meta property="og:url" content="x" /><title>EuSempreMEI</title></head><body><div id="root"></div></body></html>'
const longText = '<p>' + Array.from({ length: 60 }, (_, i) => `palavra${i}`).join(' ') + '</p>'
const validPost = (extra = {}) => ({ title: 'Limite do MEI em 2027', slug: 'limite-do-mei-2027', category: 'limite', lead: 'O limite sobe para R$ 110 mil em 2027 e o que muda para quem passou.', html: longText, status: 'published', ...extra })

beforeEach(() => {
    jest.clearAllMocks()
    mockRole = 'ADMIN'
    mockDb.query.mockReset()
    mockDb.query.mockResolvedValue({ rows: [] })
})

describe('texto do artigo', () => {
    test('tira script, eventos, javascript:, iframe, estilo e svg', async () => {
        const { html } = await blog.cleanArticleHtml(
            '<p onclick="roubar()" style="color:red">Oi <a href="javascript:alert(1)">x</a><script>alert(1)</script></p>' +
            '<img src="x" onerror="alert(1)"><img src="javascript:alert(1)"><iframe src="https://mal.com"></iframe>' +
            '<svg><script>alert(1)</script></svg><a href="//mal.com">y</a><a href="data:text/html,<script>">z</a>' +
            '<div class="blg-callout evil" onmouseover="a()">Na prática</div><form action="https://mal.com"><input></form>'
        )
        expect(html).not.toMatch(/script|onclick|onerror|onmouseover|javascript:|iframe|style=|svg|data:text|\/\/mal\.com|<form|<input|evil/i)
        expect(html).toContain('<div class="blg-callout">Na prática</div>')
    })

    test('link para fora abre em outra aba sem passar a página de origem; sumário pelos <h2>', async () => {
        const r = await blog.cleanArticleHtml('<h2>Quanto custa?</h2><p><a href="https://www.gov.br/mei">Portal</a> <a href="/simular">Simular</a></p><h2>Quanto custa?</h2><h3>Detalhe</h3>')
        expect(r.html).toContain('<a href="https://www.gov.br/mei" target="_blank" rel="noopener noreferrer">Portal</a>')
        expect(r.html).toContain('<a href="/simular">Simular</a>')
        expect(r.toc).toEqual([{ id: 'quanto-custa', text: 'Quanto custa?' }, { id: 'quanto-custa-2', text: 'Quanto custa?' }])
        expect(r.html).toContain('<h3 id="detalhe">')
    })

    test('imagem só do próprio blog ou https', async () => {
        const r = await blog.cleanArticleHtml('<img src="/api/blog/images/0123456789abcdef01234567" alt="a"><img src="http://inseguro.com/a.png"><img src="/etc/passwd">')
        expect(r.html).toContain('src="/api/blog/images/0123456789abcdef01234567"')
        expect(r.html).not.toMatch(/inseguro|passwd/)
    })

    test('pergunta que abre e fecha (<details>) fica, sem atributos nem eventos', async () => {
        const r = await blog.cleanArticleHtml('<details open ontoggle="alert(1)" class="x"><summary onclick="a()" style="color:red">Preciso pedir?</summary><p>Não.</p></details>')
        expect(r.html).toBe('<details><summary>Preciso pedir?</summary><p>Não.</p></details>')
        expect(r.toc).toEqual([])
    })
})

describe('texto do artigo: ataques conhecidos', () => {
    // Casos das falhas recentes do sanitize-html (textarea com barra, noscript, SVG/SMIL,
    // meta refresh) e truques clássicos de XSS. A saída é lida de novo e conferida marca por marca.
    const PAYLOADS = [
        '<textarea></textarea/><img src=x onerror=alert(1)>',
        '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
        '<svg><animate attributeName="href" values="javascript:alert(1)"/><a><text>x</text></a></svg>',
        '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
        '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
        '<!--><script>alert(1)</script>-->',
        '<![CDATA[<script>alert(1)</script>]]>',
        '<a href="jav&#x09;ascript:alert(1)">x</a><a href="&#106;avascript:alert(1)">y</a><a href=" javascript:alert(1)">z</a>',
        '<a href="JaVaScRiPt:alert(1)">x</a><a href="vbscript:msgbox(1)">x</a><a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
        '<img src="https://ok.com/a.png" onerror="alert(1)" style="x" srcset="javascript:1">',
        '<img src=https://ok.com/a.png"onerror=alert(1)//>',
        '<p onmouseover=alert(1)>a</p><div class="blg-callout" id="x" data-x="1">b</div>',
        '<scr<script>ipt>alert(1)</scr</script>ipt>',
        '&lt;script&gt;alert(1)&lt;/script&gt;',
        '<a href="/ok" target="_top" rel="opener">x</a>',
        '<iframe srcdoc="<script>alert(1)</script>"></iframe><object data="x"></object><embed src="x">',
        '<form action="https://mal.com"><input name=x><button formaction=javascript:alert(1)>x</button></form>',
        '<base href="https://mal.com/"><link rel=stylesheet href="https://mal.com/x.css">',
        '<style>@import "https://mal.com/x.css"</style><p style="background:url(javascript:alert(1))">x</p>',
        '<template><img src=x onerror=alert(1)></template><select><option><img src=x onerror=alert(1)></option></select>',
        '<td colspan="99999" rowspan="-1">x</td><th scope="javascript:1">y</th><ol start="1e9">z</ol>',
    ]
    const ALLOWED = {
        p: ['class'], h2: ['id'], h3: ['id'], h4: [], strong: [], em: [], u: [], s: [], mark: [], sup: [], sub: [], small: [],
        a: ['href', 'title', 'target', 'rel'], ul: [], ol: ['start'], li: [], blockquote: [], br: [], hr: [], code: [], pre: [],
        table: [], thead: [], tbody: [], tfoot: [], tr: [], th: ['colspan', 'rowspan', 'scope'], td: ['colspan', 'rowspan'], caption: [],
        figure: [], figcaption: [], img: ['src', 'alt', 'width', 'height', 'loading'], div: ['class'],
    }
    const parse = (html) => {
        const found = []
        const { Parser } = process.getBuiltinModule('module').createRequire(__filename)('htmlparser2')
        const p = new Parser({ onopentag: (name, attribs) => found.push({ name, attribs }) }, { decodeEntities: true })
        p.write(html); p.end()
        return found
    }

    test.each(PAYLOADS)('%s', async (payload) => {
        const { html } = await blog.cleanArticleHtml(payload)
        for (const { name, attribs } of parse(html)) {
            expect(Object.keys(ALLOWED)).toContain(name)
            for (const [k, v] of Object.entries(attribs)) {
                expect(ALLOWED[name]).toContain(k)
                if (k === 'href') expect(blog.isSafeHref(v)).toBe(true)
                if (k === 'src') expect(blog.isSafeImageUrl(v)).toBe(true)
                if (k === 'class') expect(v).toBe('blg-callout')
            }
        }
        expect(html).not.toMatch(/<script|<style|<iframe|<svg|<math|<form|<meta|<base|<link|javascript:|vbscript:|data:text|onerror|onmouseover|srcdoc/i)
    })

    test('texto com < e & continua texto', async () => {
        const { html } = await blog.cleanArticleHtml('<p>DAS &lt; R$ 90 &amp; INSS 5% &lt;script&gt;</p>')
        expect(html).toBe('<p>DAS &lt; R$ 90 &amp; INSS 5% &lt;script&gt;</p>')
    })

    test('marcas abertas e mal fechadas saem fechadas', async () => {
        const { html } = await blog.cleanArticleHtml('<p><strong>a<em>b</p><ul><li>c')
        expect(html).toBe('<p><strong>a<em>b</em></strong></p><ul><li>c</li></ul>')
    })
})

describe('dados do artigo', () => {
    test.each([
        [{ title: 'Oi' }, /título/],
        [{ slug: 'Com Espaço' }, /endereço/],
        [{ slug: '../admin' }, /endereço/],
        [{ category: 'outra' }, /categoria/],
        [{ status: 'apagado' }, /Situação/],
        [{ html: '<p>curto</p>' }, /50 palavras/],
        [{ lead: 'curto' }, /resumo/],
        [{ sources: [{ title: 'Fonte', url: 'javascript:alert(1)' }] }, /https/],
        [{ sources: 'texto' }, /fontes/],
        [{ coverUrl: 'javascript:alert(1)' }, /capa/],
        [{ coverUrl: '//mal.com/a.png' }, /capa/],
        [{ publishedAt: '2026-02-31T10:00' }, /Data/],
        [{ html: 'x'.repeat(200001) }, /grande/],
        [{ title: 123 }, /texto/],
        [{ featured: 'sim' }, /Destaque/],
    ])('recusa %o', async (extra, msg) => {
        const r = await blog.postDataOf(validPost(extra))
        expect(r.error).toMatch(msg)
    })

    test('aceita o artigo certo e monta o endereço pelo título quando vem vazio', async () => {
        const r = await blog.postDataOf(validPost({ slug: '', title: 'Perdão do INSS do MEI: o que fazer agora?' }))
        expect(r.error).toBeUndefined()
        expect(r.data.slug).toBe('perdao-do-inss-do-mei-o-que-fazer-agora')
        expect(r.data.readMinutes).toBeGreaterThanOrEqual(1)
    })

    test('rascunho pode ficar curto', async () => {
        expect(await blog.postDataOf(validPost({ status: 'draft', html: '', lead: '' })).error).toBeUndefined()
    })
})

describe('anúncios', () => {
    test('nunca guarda código: só os dados conferidos do bloco', async () => {
        const r = blog.adSlotOf({ type: 'adsense', client: 'ca-pub-1234567890123456', slot: '9876543210', format: 'auto', responsive: true, code: '<script>alert(1)</script>' })
        expect(r.slot).toEqual({ type: 'adsense', slot: '9876543210', format: 'auto', layout: null, responsive: true })
        expect(JSON.stringify(r)).not.toMatch(/script/)
    })

    test.each([
        [{ type: 'adsense', client: 'ca-pub-123', slot: '9876543210' }, /editor/],
        [{ type: 'adsense', client: 'ca-pub-1234567890123456', slot: '98765"><script>' }, /bloco/],
        [{ type: 'adsense', slot: '9876543210', format: 'auto" onload="x' }, /Formato/],
        [{ type: 'adsense', slot: '9876543210', layout: '"><img src=x onerror=1>' }, /Layout/],
        [{ type: 'house', image: 'https://a.com/b.png', href: 'javascript:alert(1)', alt: 'Banner' }, /link/],
        [{ type: 'house', image: 'https://a.com/b.png', href: '//mal.com', alt: 'Banner' }, /link/],
        [{ type: 'house', image: 'javascript:alert(1)', href: '/planos', alt: 'Banner' }, /imagem/],
        [{ type: 'house', image: '//mal.com/a.png', href: '/planos', alt: 'Banner' }, /imagem/],
        [{ type: 'house', image: '/banners/a.webp', href: '/planos', alt: '' }, /texto/],
        [{ type: 'script' }, /Escolha/],
    ])('recusa %o', (body, msg) => {
        expect(blog.adSlotOf(body).error).toMatch(msg)
    })

    test('PUT de espaço que não existe dá 404 e de dado ruim dá 400, sem gravar', async () => {
        expect((await request(app).put('/api/admin/blog/ads/rodape').send({ type: 'off' })).status).toBe(404)
        const res = await request(app).put('/api/admin/blog/ads/blog-topo').send({ type: 'house', image: 'https://a.com/b.png', href: 'javascript:alert(1)', alt: 'Banner' })
        expect(res.status).toBe(400)
        expect(mockDb.query).not.toHaveBeenCalled()
    })

    test('primeiro bloco do AdSense precisa do ID do editor', async () => {
        const res = await request(app).put('/api/admin/blog/ads/blog-topo').send({ type: 'adsense', slot: '9876543210' })
        expect(res.status).toBe(400)
        expect(res.body.message).toMatch(/ID do editor/)
    })

    test('bloco de outra conta do AdSense é recusado se outro espaço usa a atual', async () => {
        mockDb.query.mockImplementation(async (sql) => (/FROM system_settings/.test(sql)
            ? { rows: [{ value: JSON.stringify({ client: 'ca-pub-1111111111111111', slots: { 'lateral-1': { type: 'adsense', slot: '1234567890' } } }) }] }
            : { rows: [] }))
        const res = await request(app).put('/api/admin/blog/ads/blog-topo').send({ type: 'adsense', client: 'ca-pub-2222222222222222', slot: '9876543210' })
        expect(res.status).toBe(409)
        expect(mockDb.query.mock.calls.some(([sql]) => /INSERT INTO system_settings/.test(sql))).toBe(false)
    })

    test('salvar registra nos logs sem a palavra "key" (o registro esconderia o valor)', async () => {
        const res = await request(app).put('/api/admin/blog/ads/blog-topo').send({ type: 'adsense', client: 'ca-pub-1234567890123456', slot: '9876543210' })
        expect(res.status).toBe(200)
        const entry = mockAudit.log.mock.calls[0][0]
        expect(entry.event_type).toBe('BLOG_ADS_UPDATED')
        expect(entry.metadata).toEqual({ slot: 'blog-topo', block: '9876543210' })
    })

    test('espaços desligados e dados estranhos gravados não vão para o site', async () => {
        mockDb.query.mockResolvedValue({ rows: [{ value: JSON.stringify({ client: 'ca-pub-1234567890123456', slots: { 'blog-topo': { type: 'off' }, 'lateral-1': { type: 'adsense', slot: '<script>' }, 'lateral-2': { type: 'adsense', slot: '1234567890' }, 'x': { type: 'house' } } }) }] })
        const res = await request(app).get('/api/blog/ads')
        expect(res.body).toEqual({ client: 'ca-pub-1234567890123456', slots: { 'lateral-2': { type: 'adsense', slot: '1234567890', format: null, layout: null, responsive: false } } })
    })

    test('ads.txt sai do ID do editor gravado', async () => {
        mockDb.query.mockResolvedValue({ rows: [{ value: JSON.stringify({ client: 'ca-pub-1234567890123456', slots: {} }) }] })
        const res = await request(app).get('/api/blog/ads.txt')
        expect(res.text).toBe('google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n')
    })
})

describe('acesso do admin', () => {
    test.each([
        ['get', '/api/admin/blog/posts'], ['post', '/api/admin/blog/posts'], ['put', '/api/admin/blog/posts/1'],
        ['delete', '/api/admin/blog/posts/1'], ['post', '/api/admin/blog/images'], ['get', '/api/admin/blog/ads'],
        ['put', '/api/admin/blog/ads/blog-topo'], ['get', '/api/admin/blog/popular'], ['put', '/api/admin/blog/popular'],
    ])('%s %s: conta de cliente recebe 403', async (method, url) => {
        mockRole = 'USER'
        const res = await request(app)[method](url).send({})
        expect(res.status).toBe(403)
        expect(mockDb.query).not.toHaveBeenCalled()
    })

    test('id que não é número dá 404 sem ir ao banco', async () => {
        for (const id of ['abc', '1;DROP', '-1', '99999999999']) {
            expect((await request(app).put(`/api/admin/blog/posts/${id}`).send(validPost())).status).toBe(404)
        }
        expect(mockDb.query).not.toHaveBeenCalled()
    })

    test('endereço repetido dá 409', async () => {
        mockDb.query.mockImplementation(async (sql) => (/SELECT id FROM blog_posts WHERE \(slug/.test(sql) ? { rows: [{ id: 9 }] } : { rows: [] }))
        const res = await request(app).post('/api/admin/blog/posts').send(validPost())
        expect(res.status).toBe(409)
        expect(res.body.reason).toBe('slug')
    })

    test('dois artigos com o mesmo endereço ao mesmo tempo: o banco recusa e vira 409, não 500', async () => {
        mockDb.query.mockImplementation(async (sql) => {
            if (/INSERT INTO blog_posts/.test(sql)) throw Object.assign(new Error('duplicate'), { code: '23505' })
            return { rows: [] }
        })
        expect((await request(app).post('/api/admin/blog/posts').send(validPost())).status).toBe(409)
    })

    test('o texto é gravado já limpo', async () => {
        mockDb.query.mockImplementation(async (sql, params) => (/INSERT INTO blog_posts/.test(sql) ? { rows: [{ id: 1, slug: params[0], title: params[1], status: params[12], content_html: params[8] }] } : { rows: [] }))
        const res = await request(app).post('/api/admin/blog/posts').send(validPost({ html: longText + '<script>alert(1)</script><p onclick="x()">oi</p>' }))
        expect(res.status).toBe(201)
        const insert = mockDb.query.mock.calls.find(([sql]) => /INSERT INTO blog_posts/.test(sql))
        expect(insert[1][8]).not.toMatch(/script|onclick/)
        expect(mockAudit.log.mock.calls[0][0].event_type).toBe('BLOG_POST_CREATED')
    })

    test('imagem: só WebP, JPG ou PNG de verdade, até 1,5 MB', async () => {
        const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64')
        expect((await request(app).post('/api/admin/blog/images').send({ dataUrl: svg })).status).toBe(400)
        const fakeWebp = 'data:image/webp;base64,' + Buffer.from('<html><script>alert(1)</script></html>').toString('base64')
        expect((await request(app).post('/api/admin/blog/images').send({ dataUrl: fakeWebp })).status).toBe(400)
        const big = 'data:image/png;base64,' + Buffer.alloc(1.6 * 1024 * 1024).toString('base64')
        expect((await request(app).post('/api/admin/blog/images').send({ dataUrl: big })).status).toBe(413)
        expect(mockDb.query).not.toHaveBeenCalled()
        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)])
        const ok = await request(app).post('/api/admin/blog/images').send({ dataUrl: 'data:image/png;base64,' + png.toString('base64') })
        expect(ok.status).toBe(201)
        expect(ok.body.url).toMatch(/^\/api\/blog\/images\/[a-f0-9]{24}$/)
    })

    test('período dos mais lidos só aceita os da lista', async () => {
        expect((await request(app).put('/api/admin/blog/popular').send({ period: "7d'; DROP TABLE users;--" })).status).toBe(400)
        expect((await request(app).put('/api/admin/blog/popular').send({ period: '30d' })).status).toBe(200)
    })
})

describe('público', () => {
    test('endereço estranho não vai ao banco', async () => {
        expect((await request(app).get('/api/blog/posts/..%2Fadmin')).status).toBe(404)
        expect((await request(app).post('/api/blog/posts/' + 'a'.repeat(200) + '/view')).status).toBe(204)
        expect((await request(app).get('/api/blog/images/../../etc')).status).toBe(404)
        expect(mockDb.query).not.toHaveBeenCalled()
    })

    test('busca com % e _ procura o texto, não vira coringa', async () => {
        await request(app).get('/api/blog/posts?q=100%25_off&category=nada&page=-5')
        const call = mockDb.query.mock.calls.find(([sql]) => /ILIKE/.test(sql) && /LIMIT/.test(sql))
        expect(call[1]).toContain('%100\\%\\_off%')
        expect(call[0]).toMatch(/OFFSET 0/)
    })

    test('"Mais lidos" do site não mostra o número de leituras', async () => {
        mockDb.query.mockImplementation(async (sql) => (/blog_post_views/.test(sql) ? { rows: [{ slug: 'a', title: 'A', lead: '', category: 'limite', published_at: new Date(), read_minutes: 3, views: 99 }] } : { rows: [] }))
        const res = await request(app).get('/api/blog/popular')
        expect(res.body.posts[0]).not.toHaveProperty('views')
    })
})

describe('página do artigo', () => {
    beforeAll(() => {
        const dir = path.join(__dirname, '../../client/dist')
        routes._resetTemplate()
        jest.spyOn(fs, 'readFileSync').mockImplementation((file, enc) => {
            if (String(file).endsWith(path.join('client', 'dist', 'index.html'))) return TEMPLATE
            return jest.requireActual('fs').readFileSync(file, enc)
        })
        void dir
    })
    afterAll(() => fs.readFileSync.mockRestore?.())

    test('título com código vira texto, e o JSON-LD não fecha a marca', async () => {
        const evil = 'Oi </title><script>alert(1)</script>'
        mockDb.query.mockImplementation(async (sql) => (/WHERE p.slug = \$1/.test(sql)
            ? { rows: [{ id: 1, slug: 'artigo', title: evil, lead: '"><img src=x onerror=alert(1)>', category: 'limite', cover_url: '/api/blog/images/0123456789abcdef01234567', published_at: new Date('2026-12-01T12:00:00Z'), updated_at: new Date('2026-12-02T12:00:00Z'), read_minutes: 4, content_html: '<p>x</p>', toc: [], sources: [] }] }
            : { rows: [] }))
        const res = await request(app).get('/blog/artigo')
        expect(res.status).toBe(200)
        expect(res.text).not.toContain('<script>alert(1)</script>')
        expect(res.text).not.toContain('<img src=x')
        expect(res.text).toContain('&lt;/title&gt;&lt;script&gt;')
        expect(res.text).toContain('\\u003c/title\\u003e')
        expect(res.text).toContain('<meta property="og:image" content="https://www.eusempremei.com.br/api/blog/images/0123456789abcdef01234567" />')
        expect(res.text).toContain('max-image-preview:large')
        expect(res.text.match(/<title>/g)).toHaveLength(1)
        expect(res.headers['content-security-policy']).toBe(routes.BLOG_CSP)
    })

    test('artigo que mudou de endereço: 301 para o novo', async () => {
        mockDb.query.mockImplementation(async (sql) => (/ANY\(p.old_slugs\)/.test(sql) ? { rows: [{ slug: 'novo' }] } : { rows: [] }))
        const res = await request(app).get('/blog/antigo')
        expect(res.status).toBe(301)
        expect(res.headers.location).toBe('/blog/novo')
    })

    test('artigo que não existe: 404 com noindex', async () => {
        const res = await request(app).get('/blog/nao-existe')
        expect(res.status).toBe(404)
        expect(res.text).toContain('content="noindex"')
    })
})

describe('política de segurança (vercel.json)', () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8'))
    const rule = (src) => vercel.headers.find((h) => h.source === src)
    const csp = (h) => h.headers.find((x) => x.key === 'Content-Security-Policy').value

    test('no blog é a mesma do servidor, com o AdSense', async () => {
        expect(csp(rule('/blog'))).toBe(routes.BLOG_CSP)
        expect(csp(rule('/blog/(.*)'))).toBe(routes.BLOG_CSP)
        expect(routes.BLOG_CSP).toMatch(/frame-ancestors 'none'/)
    })

    test('fora do blog continua sem AdSense e sem janelas de fora', async () => {
        const general = vercel.headers[0]
        const re = new RegExp('^' + general.source + '$')
        expect(re.test('/dashboard')).toBe(true)
        expect(re.test('/blogueiro')).toBe(true)
        expect(re.test('/blog')).toBe(false)
        expect(re.test('/blog/limite-do-mei')).toBe(false)
        expect(csp(general)).not.toMatch(/googlesyndication/)
        expect(csp(general)).toMatch(/frame-src 'none'/)
    })

    test('os endereços do blog vão para o servidor antes da página do site', async () => {
        const sources = vercel.rewrites.map((r) => r.source)
        for (const s of ['/blog', '/blog/:slug', '/ads.txt', '/blog-sitemap.xml']) {
            expect(sources.indexOf(s)).toBeGreaterThan(-1)
            expect(sources.indexOf(s)).toBeLessThan(sources.length - 1)
        }
    })
})
