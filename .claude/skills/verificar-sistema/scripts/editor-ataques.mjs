// Ataques ao editor do blog, parte 1 (Node): cada ataque de ../ataques.json passa pelos 5 caminhos de
// entrada do editor (aba HTML, colar documento, colar markdown, colar na aba Visual, abrir na aba Visual)
// e pela limpeza do servidor. Grava /tmp/editor-ataques.json para a parte 2 (Chrome).
// Precisa de jsdom e dompurify em $TOOLS/node_modules (o verificar.sh instala numa pasta temporária).
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import { pathToFileURL } from 'url'

const root = process.cwd()
const tools = createRequire(path.join(process.env.TOOLS || '/tmp/verificar-editor', 'node_modules', 'x.js'))
const { JSDOM } = tools('jsdom')
const createDOMPurify = tools('dompurify')
const dom = new JSDOM('<!doctype html><body></body>')
Object.assign(globalThis, { window: dom.window, document: dom.window.document, DOMParser: dom.window.DOMParser, Node: dom.window.Node })
const DOMPurify = createDOMPurify(dom.window)

const load = (f) => import(pathToFileURL(path.join(root, f)).href)
const { pasteToBlog } = await load('client/src/pages/admin/pasteToBlog.js')
const { tidyBlogHtml, serializeBlog, normalizeVisual } = await load('client/src/pages/admin/visualHtml.js')
const { cleanArticleHtml } = createRequire(path.join(root, 'server', 'x.js'))('./utils/blogContent.js')

const payloads = JSON.parse(fs.readFileSync(path.join(root, '.claude/skills/verificar-sistema/ataques.json'), 'utf8'))
const cb = (o) => ({ getData: (t) => o[t] || '' })
const out = []
for (const [i, p] of payloads.entries()) {
    const ed = document.createElement('div')
    ed.innerHTML = DOMPurify.sanitize(p, { ADD_ATTR: ['target'] })
    normalizeVisual(ed)
    const routes = {
        html: p,
        colarDoc: pasteToBlog(cb({ 'text/html': p, 'text/plain': 'x' }))?.html ?? '',
        colarMd: pasteToBlog(cb({ 'text/plain': p }))?.html ?? '',
        visualCola: tidyBlogHtml(DOMPurify.sanitize(p)),
        visualAbre: serializeBlog(ed),
    }
    for (const [via, html] of Object.entries(routes)) out.push({ i, via, client: html, server: (await cleanArticleHtml(html)).html })
}
fs.writeFileSync('/tmp/editor-ataques.json', JSON.stringify({ payloads, rows: out }))
console.log(`${payloads.length} ataques x 5 caminhos = ${out.length} combinações gravadas`)
