// Colar no editor do blog: o que vem de um documento (Claude Docs, Google Docs, Word, página da web)
// ou em markdown vira HTML limpo do artigo: títulos, parágrafos, listas, negrito, itálico, links,
// citações e tabelas. Estilos, classes, imagens e o resto ficam de fora (o servidor limpa de novo ao salvar).

const SAFE_HREF = /^(https?:\/\/|\/(?!\/)|mailto:)/i
const BLOCK = {
    h2: 'h2', h3: 'h3', h4: 'h3', h5: 'h3', h6: 'h3', p: 'p', blockquote: 'blockquote',
    ul: 'ul', ol: 'ol', table: 'table', pre: 'pre', hr: 'hr',
}
const CONTAINER = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'body', 'html', 'center', 'figure', 'nav', 'details', 'summary'])
const DROP = new Set([
    'head', 'title', 'meta', 'link', 'style', 'script', 'noscript', 'template', 'svg', 'math', 'iframe', 'object', 'embed',
    'img', 'picture', 'video', 'audio', 'canvas', 'button', 'input', 'select', 'textarea', 'figcaption', 'colgroup', 'col', 'caption',
])
const INLINE = { strong: 'strong', b: 'strong', em: 'em', i: 'em', code: 'code', sup: 'sup', sub: 'sub', s: 's', u: 'u', mark: 'mark' }

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s) => esc(s).replace(/"/g, '&quot;')
const squash = (s) => s.replace(/[\s\u00a0]+/g, ' ')
const textOf = (html) => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()

// Pedaços: { block: false, html } para texto e marcas de linha; { block: true, tag, html, inner } para blocos.
function inline(html) { return { block: false, html } }
function block(tag, inner) {
    const html = tag === 'hr' ? '<hr>' : `<${tag}>${inner}</${tag}>`
    return { block: true, tag, inner, html }
}

// Junta os pedaços: trechos soltos entre blocos viram parágrafo
function flow(pieces) {
    const out = []
    let run = ''
    const close = () => {
        const t = run.trim()
        if (textOf(t)) out.push(block('p', t))
        run = ''
    }
    for (const p of pieces) {
        if (p.block) { close(); out.push(p) } else run += p.html
    }
    close()
    return out
}

// Dentro de um item de lista ou célula, parágrafos viram linhas (<br>) e só listas ficam como bloco
function cellContent(pieces) {
    let html = ''
    let lastWasP = false
    for (const p of pieces) {
        if (p.block && (p.tag === 'ul' || p.tag === 'ol')) { html += `\n${indent(p.html, 2)}\n`; lastWasP = false; continue }
        const piece = p.block ? p.inner : p.html
        if (p.block && lastWasP && textOf(html)) html += '<br>'
        html += piece
        lastWasP = p.block
    }
    return html.replace(/(<br>\s*)+$/g, '').trim()
}

const indent = (html, n) => html.split('\n').map((l) => ' '.repeat(n) + l).join('\n')

function styleOf(el) {
    const s = (el.getAttribute && el.getAttribute('style')) || ''
    return {
        bold: /font-weight\s*:\s*(bold|[6-9]00)/i.test(s),
        notBold: /font-weight\s*:\s*(normal|[1-4]00)/i.test(s),
        italic: /font-style\s*:\s*italic/i.test(s),
    }
}

// Teto de profundidade: HTML aninhado demais (milhares de níveis) estouraria a pilha; o resto vira texto
const MAX_LEVEL = 150
function walk(node, ctx) {
    const level = ctx.level || 0
    if (level > MAX_LEVEL) return node.nodeType === 1 || node.nodeType === 3 ? [inline(esc(squash(node.textContent || '')))] : []
    ctx.level = level + 1
    try { return walkNode(node, ctx) } finally { ctx.level = level }
}

function walkNode(node, ctx) {
    if (node.nodeType === 3) return [inline(esc(squash(node.nodeValue)))]
    if (node.nodeType !== 1) return []
    const tag = node.tagName.toLowerCase().replace(/^[a-z]+:/, '') // o:p do Word
    if (DROP.has(tag)) return []
    const kids = () => Array.from(node.childNodes).flatMap((c) => walk(c, ctx))
    const kidsIn = (extra) => Array.from(node.childNodes).flatMap((c) => walk(c, { ...ctx, ...extra }))

    if (tag === 'h1') { ctx.droppedTitle = true; return [] }
    if (tag === 'br') return [inline('<br>')]

    if (BLOCK[tag]) {
        const t = BLOCK[tag]
        if (t === 'hr') return [block('hr', '')]
        if (t === 'ul' || t === 'ol') {
            const items = Array.from(node.childNodes).flatMap((c) => {
                if (c.nodeType === 1 && c.tagName.toLowerCase() === 'li') {
                    const inner = cellContent(Array.from(c.childNodes).flatMap((g) => walk(g, ctx)))
                    return textOf(inner) ? [`  <li>${inner}</li>`] : []
                }
                // Listas aninhadas sem <li> em volta (Google Docs às vezes faz assim)
                return walk(c, ctx).filter((p) => p.block && (p.tag === 'ul' || p.tag === 'ol')).map((p) => indent(p.html, 2))
            })
            return items.length ? [block(t, `\n${items.join('\n')}\n`)] : []
        }
        if (t === 'table') return table(node, ctx)
        if (t === 'pre') {
            const text = esc(node.textContent || '').replace(/\n+$/, '')
            return text.trim() ? [block('pre', text)] : []
        }
        if (t === 'blockquote') {
            const inner = flow(kids())
            return inner.length ? [block('blockquote', inner.map((p) => p.html).join(''))] : []
        }
        const heading = t === 'h2' || t === 'h3'
        const inner = cleanEdges(join(heading ? kidsIn({ plainText: true }) : kids()))
        return textOf(inner) ? [block(t, inner)] : []
    }

    if (tag === 'a') {
        const inner = join(kids())
        const href = (node.getAttribute('href') || '').trim()
        if (!textOf(inner)) return []
        if (!SAFE_HREF.test(href) || ctx.plainText) return [inline(inner)]
        return [inline(`<a href="${escAttr(href)}">${inner}</a>`)]
    }

    if (INLINE[tag] || tag === 'span' || tag === 'font') {
        const st = styleOf(node)
        let t = INLINE[tag] || null
        // Google Docs embrulha tudo num <b style="font-weight:normal">, e marca negrito/itálico por estilo
        if (t === 'strong' && st.notBold) t = null
        if (!t && st.bold) t = 'strong'
        const pieces = kids()
        if (pieces.some((p) => p.block)) return pieces
        let inner = join(pieces)
        if (t !== 'em' && st.italic && !ctx.plainText && textOf(inner)) inner = `<em>${inner.trim()}</em>`
        if (!t || ctx.plainText || !textOf(inner)) return [inline(inner)]
        // Espaços ficam do lado de fora da marca: "<strong>texto</strong> e"
        const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/)
        return [inline(`${m[1]}<${t}>${m[2]}</${t}>${m[3]}`)]
    }

    if (tag === 'li') return [block('p', cellContent(kids()))]
    if (CONTAINER.has(tag)) return flow(kids())
    // Marca desconhecida: fica o texto
    return kids()
}

function join(pieces) {
    return pieces.map((p) => (p.block ? ` ${p.inner} ` : p.html)).join('')
}
function cleanEdges(html) {
    return squash(html).replace(/^(\s|<br>)+|(\s|<br>)+$/g, '')
}

function table(node, ctx) {
    const rows = Array.from(node.querySelectorAll('tr')).filter((tr) => tr.closest('table') === node)
    if (!rows.length) return []
    const cells = (tr) => Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName))
    const firstIsHead = node.querySelector('thead') || cells(rows[0]).every((c) => c.tagName.toLowerCase() === 'th')
    const line = (tr, tag) => `<tr>${cells(tr).map((c) => {
        const inner = cellContent(Array.from(c.childNodes).flatMap((g) => walk(g, { ...ctx, plainText: tag === 'th' })))
        return `<${tag}>${inner}</${tag}>`
    }).join('')}</tr>`
    const head = firstIsHead ? `  <thead>${line(rows[0], 'th')}</thead>\n` : ''
    const body = (firstIsHead ? rows.slice(1) : rows).map((tr) => `    ${line(tr, 'td')}`).join('\n')
    return [block('table', `\n${head}${body ? `  <tbody>\n${body}\n  </tbody>\n` : ''}`)]
}

/** HTML de fora → HTML do blog. Devolve { html, blocks, droppedTitle } ou null se não sobrar nada. */
export function htmlToBlog(raw, Parser = globalThis.DOMParser) {
    const doc = new Parser().parseFromString(String(raw || ''), 'text/html')
    const ctx = { droppedTitle: false }
    const pieces = Array.from(doc.body.childNodes).flatMap((c) => walk(c, ctx))
    if (!pieces.some((p) => p.block)) {
        const html = cleanEdges(join(pieces))
        return textOf(html) ? { html, blocks: false, droppedTitle: ctx.droppedTitle } : null
    }
    const html = flow(pieces).map((p) => p.html).join('\n')
    return textOf(html) ? { html, blocks: true, droppedTitle: ctx.droppedTitle } : null
}

// ─── Markdown ────────────────────────────────────────────────────────────────────────

function mdInline(s) {
    let out = esc(s)
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
    // Tamanhos limitados: sem limite, um texto com milhares de "[" levava segundos
    out = out.replace(/\[([^\]\n]{1,300})\]\(([^)\s]{1,2000})\)/g, (m, text, url) => (SAFE_HREF.test(url) ? `<a href="${escAttr(url)}">${text}</a>` : text))
    out = out.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (m, a, b) => `<strong>${a || b}</strong>`)
    out = out.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)|(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, (m, p1, a, p2, b) => `${p1 ?? p2}<em>${a ?? b}</em>`)
    return out
}

const MD_HINT = /^(#{1,6} |[-*+] |\d+[.)] |> |\|.*\|\s*$)/m

/** Markdown → HTML do blog. Só os casos comuns (títulos, listas, citação, tabela, negrito, itálico, link). */
export function markdownToBlog(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
    const out = []
    let droppedTitle = false
    let i = 0
    const isList = (l, ord) => (ord ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/).test(l)
    while (i < lines.length) {
        const l = lines[i]
        if (!l.trim()) { i++; continue }
        const h = l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
        if (h) {
            if (h[1].length === 1) droppedTitle = true
            else out.push(`<${h[1].length === 2 ? 'h2' : 'h3'}>${mdInline(h[2].replace(/\*\*/g, ''))}</${h[1].length === 2 ? 'h2' : 'h3'}>`)
            i++; continue
        }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue }
        if (isList(l, false) || isList(l, true)) {
            const ord = isList(l, true)
            const items = []
            while (i < lines.length && lines[i].trim() && (isList(lines[i], ord) || /^\s{2,}\S/.test(lines[i]))) {
                if (isList(lines[i], ord)) items.push(lines[i].replace(ord ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/, '').replace(/^\[[ xX]\]\s+/, ''))
                else items[items.length - 1] += ` ${lines[i].trim()}`
                i++
            }
            const t = ord ? 'ol' : 'ul'
            out.push(`<${t}>\n${items.map((x) => `  <li>${mdInline(x)}</li>`).join('\n')}\n</${t}>`)
            continue
        }
        if (/^\s*>/.test(l)) {
            const q = []
            while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++ }
            out.push(`<blockquote><p>${mdInline(q.join(' ').trim())}</p></blockquote>`)
            continue
        }
        if (/^\s*\|.*\|\s*$/.test(l)) {
            const rows = []
            while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(lines[i]); i++ }
            const split = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
            const sep = rows[1] && /^\s*\|?[\s:|-]+\|?\s*$/.test(rows[1]) && rows[1].includes('-')
            const head = sep ? `  <thead><tr>${split(rows[0]).map((c) => `<th>${mdInline(c.replace(/\*\*/g, ''))}</th>`).join('')}</tr></thead>\n` : ''
            const body = (sep ? rows.slice(2) : rows).map((r) => `    <tr>${split(r).map((c) => `<td>${mdInline(c)}</td>`).join('')}</tr>`).join('\n')
            out.push(`<table>\n${head}${body ? `  <tbody>\n${body}\n  </tbody>\n` : ''}</table>`)
            continue
        }
        const para = []
        while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*[-*+]\s|\s*\d+[.)]\s|\s*>|\s*\|)/.test(lines[i])) { para.push(lines[i].trim()); i++ }
        if (para.length) out.push(`<p>${mdInline(para.join(' '))}</p>`)
        else { out.push(`<p>${mdInline(l.trim())}</p>`); i++ }
    }
    const html = out.join('\n')
    return textOf(html) ? { html, blocks: true, droppedTitle } : null
}

// Texto que já é HTML (código copiado do VS Code, de outro artigo...) cola como está
const LOOKS_LIKE_SOURCE = /^\s*<(p|h[1-6]|ul|ol|li|div|table|blockquote|figure|details|strong|em|a|br|section)[\s>/]/i
export const looksLikeHtmlSource = (text) => LOOKS_LIKE_SOURCE.test(String(text || ''))

/**
 * Decide o que fazer com o que foi colado. Devolve { html, blocks, droppedTitle } para trocar
 * pela versão em HTML, ou null para deixar o navegador colar o texto normal.
 */
export function pasteToBlog(clipboard, Parser) {
    if (!clipboard) return null
    const plain = clipboard.getData('text/plain') || ''
    const html = clipboard.getData('text/html') || ''
    if (LOOKS_LIKE_SOURCE.test(plain)) return null
    if (html.trim()) return htmlToBlog(html, Parser)
    if (MD_HINT.test(plain) || /\*\*[^*\n]+\*\*/.test(plain)) return markdownToBlog(plain)
    return null
}
