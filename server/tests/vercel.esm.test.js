/**
 * Na Vercel, o require() de pacote em módulo ES falha (aconteceu com o svix em 28/11 e com o
 * sanitize-html do blog em 03/12, que derrubou toda a /api com erro 500). O Node daqui carrega
 * esses pacotes sem reclamar, então os outros testes não pegam.
 *
 * Este teste sobe o servidor como a Vercel faz (node --no-experimental-require-module) e confere
 * que ele carrega, que nenhuma rota fica desligada e que salvar um artigo do blog funciona.
 */
const { spawnSync } = require('child_process')
const path = require('path')

const ROOT = path.join(__dirname, '../..')
const SCRIPT = `
const app = require('./api/index.js')
const blog = require('./server/utils/blogContent')
blog.cleanArticleHtml('<h2>Oi</h2><p onclick="x()">texto<script>alert(1)</script></p>')
    .then((r) => { console.log('LIMPEZA:' + r.html); process.exit(typeof app === 'function' ? 0 : 3) })
    .catch((e) => { console.log('ERRO-LIMPEZA:' + (e && e.code) + ' ' + (e && e.message)); process.exit(4) })
`

test('o servidor sobe como na Vercel (sem require de módulo ES) e o blog funciona', () => {
    const r = spawnSync(process.execPath, ['--no-experimental-require-module', '-e', SCRIPT], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 30000,
        env: {
            PATH: process.env.PATH,
            NODE_ENV: 'production',
            VERCEL: '1',
            JWT_SECRET: 'so-para-o-teste',
            // Nunca o banco de verdade: endereço que não existe
            DATABASE_URL: 'postgres://ninguem@127.0.0.1:1/nada',
        },
    })
    const out = `${r.stdout}\n${r.stderr}`
    expect(out).not.toMatch(/ERR_REQUIRE_ESM/)
    expect(out).not.toMatch(/Blog desligado|E-mail recebido desligado/)
    expect(out).toContain('LIMPEZA:<h2 id="oi">Oi</h2><p>texto</p>')
    expect(r.status).toBe(0)
})
