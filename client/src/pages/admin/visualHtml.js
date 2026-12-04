// Modo visual do editor do blog: transforma o que está na caixa editável (ou um HTML qualquer)
// no HTML do blog, com as mesmas marcas que o servidor aceita, e uma por linha para ler na aba HTML.
// O servidor limpa de novo ao salvar; aqui é para a aba HTML ficar arrumada e sem sujeira do navegador.

const SAFE_HREF = /^(https?:\/\/|\/(?!\/)|mailto:)/i
const SAFE_IMG = /^(https:\/\/|\/api\/blog\/images\/)/i
const RENAME = { b: 'strong', i: 'em', h1: 'h2', h5: 'h3', h6: 'h3', strike: 's', del: 's', ins: 'u' }
const INLINE = new Set(['strong', 'em', 'u', 's', 'mark', 'sup', 'sub', 'small', 'code', 'a', 'br', 'img'])
const LEAF_BLOCK = new Set(['p', 'h2', 'h3', 'h4', 'li', 'th', 'td', 'summary', 'figcaption', 'caption', 'pre'])
// Blocos cujos filhos vão um por linha, com recuo
const CONTAINER = new Set(['ul', 'ol', 'table', 'thead', 'tbody', 'tfoot', 'blockquote', 'details', 'figure', 'callout'])
// Onde texto solto vira parágrafo
const FLOWS = new Set(['root', 'blockquote', 'details', 'callout'])
const DROP = new Set([
    'script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'head', 'title', 'meta', 'link',
    'form', 'input', 'button', 'select', 'textarea', 'option', 'video', 'audio', 'canvas', 'colgroup', 'col',
])

// O espaço "duro" que o navegador põe ao digitar vira espaço comum
const esc = (s) => String(s).replace(/\u00a0/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s) => esc(s).replace(/"/g, '&quot;')
const hasText = (html) => /\S/.test(html.replace(/<(?!img)[^>]*>/g, '').replace(/&nbsp;/g, ' '))
const pad = (n) => '  '.repeat(n)

function kindOf(el) {
    let tag = el.tagName.toLowerCase()
    tag = RENAME[tag] || tag
    if (tag === 'div') {
        return String(el.getAttribute('class') || '').split(/\s+/).includes('blg-callout') ? 'callout' : 'div'
    }
    return tag
}

function attrs(tag, el) {
    const a = (k) => (el.getAttribute(k) || '').trim()
    if (tag === 'a') return SAFE_HREF.test(a('href')) ? ` href="${escAttr(a('href'))}"` : null
    if (tag === 'img') return SAFE_IMG.test(a('src')) ? ` src="${escAttr(a('src'))}" alt="${escAttr(a('alt'))}"` : null
    if (tag === 'th' || tag === 'td') {
        return ['colspan', 'rowspan'].map((k) => (/^\d{1,2}$/.test(a(k)) && a(k) !== '1' ? ` ${k}="${a(k)}"` : '')).join('')
    }
    if (tag === 'ol') return /^\d{1,5}$/.test(a('start')) && a('start') !== '1' ? ` start="${a('start')}"` : ''
    return ''
}

function styled(el) {
    const s = el.getAttribute('style') || ''
    return {
        bold: /font-weight\s*:\s*(bold|[6-9]00)/i.test(s),
        italic: /font-style\s*:\s*italic/i.test(s),
    }
}

// Conteúdo de linha (texto, negrito, link...). Blocos que aparecerem dentro viram texto corrido.
// Teto de profundidade: HTML aninhado demais (milhares de níveis) estouraria a pilha; o resto vira texto
const MAX_LEVEL = 150
let level = 0
const flatText = (node) => esc((node.textContent || '').replace(/[\t\r\n ]+/g, ' '))
function guarded(fn, node, ...rest) {
    if (level > MAX_LEVEL) return fn === block ? `<p>${flatText(node)}</p>` : flatText(node)
    level++
    try { return fn(node, ...rest) } finally { level-- }
}

// skip: filhos que ficam de fora (ex.: a lista dentro do item), sem copiar a árvore
function inline(node, skip) {
    return inlineNodes(skip ? Array.from(node.childNodes).filter((c) => !skip(c)) : node.childNodes)
}

function inlineNodes(nodes) {
    let out = ''
    for (const c of nodes) {
        if (c.nodeType === 3) { out += esc(c.nodeValue.replace(/[\t\r\n ]+/g, ' ')); continue }
        if (c.nodeType !== 1) continue
        const tag = kindOf(c)
        if (DROP.has(tag)) continue
        if (tag === 'br') { out += '<br>'; continue }
        if (tag === 'img') { const at = attrs('img', c); if (at) out += `<img${at}>`; continue }
        const inner = guarded(inline, c)
        if (INLINE.has(tag)) {
            const at = attrs(tag, c)
            if (at === null || !hasText(inner)) { out += inner; continue }
            out += `<${tag}${at}>${inner}</${tag}>`
            continue
        }
        if (tag === 'span' || tag === 'font') {
            const st = styled(c)
            let x = inner
            if (st.italic && hasText(x)) x = `<em>${x}</em>`
            if (st.bold && hasText(x)) x = `<strong>${x}</strong>`
            out += x
            continue
        }
        // Bloco dentro de linha (ex.: <p> dentro de <li>): fica o texto, separado por quebra
        out += (out && !out.endsWith('<br>') ? '<br>' : '') + inner
    }
    return out
}

const isInlineNode = (n) => n.nodeType === 3 || (n.nodeType === 1 && (INLINE.has(kindOf(n)) || ['span', 'font'].includes(kindOf(n))))

function trimInline(html) {
    return html.replace(/^(\s|&nbsp;|<br>)+/, '').replace(/(\s|&nbsp;|<br>)+$/, '')
}

// Filhos de um bloco: cada bloco numa linha; texto solto vira <p> onde faz sentido
function blocks(node, depth, where, skip) {
    const lines = []
    let run = []
    const flush = () => {
        if (!run.length) return
        const html = trimInline(inlineNodes(run))
        if (hasText(html)) lines.push(FLOWS.has(where) ? `${pad(depth)}<p>${html}</p>` : `${pad(depth)}${html}`)
        run = []
    }
    for (const c of node.childNodes) {
        if (skip && skip(c)) continue
        if (c.nodeType === 1 && DROP.has(kindOf(c))) continue
        if (isInlineNode(c)) { run.push(c); continue }
        if (c.nodeType !== 1) continue
        flush()
        const b = guarded(block, c, depth)
        if (b) lines.push(b)
    }
    flush()
    return lines
}

function block(el, depth) {
    const tag = kindOf(el)
    if (tag === 'hr') return `${pad(depth)}<hr>`
    if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main' || tag === 'center') {
        // <div> do navegador (Enter no modo visual) vira parágrafo; com blocos dentro, some
        const hasBlock = Array.from(el.childNodes).some((c) => c.nodeType === 1 && !isInlineNode(c) && !DROP.has(kindOf(c)))
        if (!hasBlock) {
            const html = trimInline(inline(el))
            return hasText(html) ? `${pad(depth)}<p>${html}</p>` : ''
        }
        return blocks(el, depth, 'root').join('\n')
    }
    if (tag === 'pre') {
        const text = esc(el.textContent || '').replace(/\n+$/, '')
        return text.trim() ? `${pad(depth)}<pre>${text}</pre>` : ''
    }
    if (LEAF_BLOCK.has(tag)) {
        if (tag === 'li') {
            // Item com lista dentro: texto na linha, lista nas linhas de baixo
            const isList = (c) => c.nodeType === 1 && ['ul', 'ol'].includes(kindOf(c))
            const nested = Array.from(el.children).filter(isList)
            const text = trimInline(inline(el, isList))
            if (!hasText(text) && !nested.length) return ''
            if (!nested.length) return `${pad(depth)}<li>${text}</li>`
            return `${pad(depth)}<li>${text}\n${nested.map((n) => guarded(block, n, depth + 1)).filter(Boolean).join('\n')}\n${pad(depth)}</li>`
        }
        const html = trimInline(inline(el))
        if (tag === 'th' || tag === 'td') return `<${tag}${attrs(tag, el)}>${html}</${tag}>`
        return hasText(html) ? `${pad(depth)}<${tag}>${html}</${tag}>` : ''
    }
    if (tag === 'tr') {
        const cells = Array.from(el.children).filter((c) => ['th', 'td'].includes(kindOf(c))).map((c) => block(c, 0))
        return cells.length ? `${pad(depth)}<tr>${cells.join('')}</tr>` : ''
    }
    if (CONTAINER.has(tag)) {
        if (tag === 'details') {
            const sum = Array.from(el.children).find((c) => kindOf(c) === 'summary')
            const q = sum ? trimInline(inline(sum)) : ''
            const body = blocks(el, depth + 1, 'details', (c) => c.nodeType === 1 && kindOf(c) === 'summary')
            if (!hasText(q) && !body.length) return ''
            return `${pad(depth)}<details>\n${pad(depth + 1)}<summary>${q || 'Pergunta?'}</summary>\n${body.join('\n')}${body.length ? '\n' : ''}${pad(depth)}</details>`
        }
        const open = tag === 'callout' ? '<div class="blg-callout">' : `<${tag}${attrs(tag, el)}>`
        const close = tag === 'callout' ? '</div>' : `</${tag}>`
        const inner = blocks(el, depth + 1, tag)
        if (!inner.length) return ''
        return `${pad(depth)}${open}\n${inner.join('\n')}\n${pad(depth)}${close}`
    }
    // Marca desconhecida: fica o que tem dentro
    return blocks(el, depth, 'root').join('\n')
}

/** Caixa editável (ou qualquer elemento) → HTML do blog, um bloco por linha. */
export function serializeBlog(root) {
    return blocks(root, 0, 'root').filter(Boolean).join('\n')
}

/** Texto HTML → HTML do blog arrumado (usa o próprio navegador para ler). */
export function tidyBlogHtml(html) {
    const t = document.createElement('template')
    t.innerHTML = String(html || '')
    return serializeBlog(t.content)
}

// ─── Arrumação da caixa editável ────────────────────────────────────────────────────
// O navegador às vezes deixa texto solto, lista dentro de parágrafo ou parágrafo dentro de parágrafo.
// Aqui cada bloco volta a ficar no primeiro nível, sem perder o lugar do cursor.

const TOP_BLOCKS = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'blockquote', 'table', 'figure', 'details', 'div', 'pre', 'hr'])
const isTopBlock = (n) => n.nodeType === 1 && TOP_BLOCKS.has(n.tagName.toLowerCase())
const meaningful = (n) => (n.textContent || '').trim() || (n.nodeType === 1 && n.querySelector && n.querySelector('img,table,details,hr'))

function keepSelection(fn) {
    const sel = window.getSelection()
    const saved = sel && sel.rangeCount ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null
    const changed = fn()
    if (changed && saved && saved[0] && saved[0].isConnected && saved[2] && saved[2].isConnected) {
        try { sel.setBaseAndExtent(saved[0], saved[1], saved[2], saved[3]) } catch { /* nó mudou de tamanho */ }
    }
    return changed
}

/** Deixa os blocos no primeiro nível. Devolve true se mexeu em algo. */
export function normalizeVisual(root) {
    return keepSelection(() => {
        let changed = false
        // 1) Parágrafo ou título com bloco dentro: os blocos saem para o lado
        for (const host of Array.from(root.querySelectorAll(':scope > p, :scope > h2, :scope > h3, :scope > h4'))) {
            if (!Array.from(host.childNodes).some(isTopBlock)) continue
            const parts = []
            let run = null
            for (const c of Array.from(host.childNodes)) {
                if (isTopBlock(c)) { run = null; parts.push(c); continue }
                if (!run) { run = document.createElement(host.tagName.toLowerCase()); parts.push(run) }
                run.appendChild(c)
            }
            host.replaceWith(...parts.filter((x) => x.tagName?.toLowerCase() !== host.tagName.toLowerCase() || meaningful(x) || x.querySelector('br')))
            changed = true
        }
        // 2) Texto solto no primeiro nível vira parágrafo
        let run = null
        for (const c of Array.from(root.childNodes)) {
            if (isTopBlock(c)) { run = null; continue }
            if (c.nodeType === 3 && !c.nodeValue.trim() && !run) { if (c.nodeValue.length) { c.remove(); changed = true }; continue }
            if (c.nodeType === 1 && c.tagName.toLowerCase() === 'br' && !run && root.childNodes.length > 1) { c.remove(); changed = true; continue }
            if (!run) { run = document.createElement('p'); c.before(run); changed = true }
            run.appendChild(c)
        }
        // 3) Citações vizinhas viram uma só (o botão cria uma por parágrafo)
        for (let q = root.firstElementChild; q; q = q.nextElementSibling) {
            while (q.tagName.toLowerCase() === 'blockquote' && q.nextElementSibling && q.nextElementSibling.tagName.toLowerCase() === 'blockquote') {
                const n = q.nextElementSibling
                q.append(...Array.from(n.childNodes))
                n.remove()
                changed = true
            }
        }
        // 4) Caixa vazia começa com um parágrafo
        if (!root.firstChild) { const p = document.createElement('p'); p.appendChild(document.createElement('br')); root.appendChild(p); changed = true }
        return changed
    })
}

/**
 * Coloca blocos (quadro, tabela, pergunta, imagem, texto colado) depois do bloco onde está o cursor,
 * ou no lugar dele se estiver vazio. select: 'sample' seleciona o texto de exemplo; 'end' põe o cursor no fim.
 */
export function insertBlocks(root, html, select = 'sample') {
    const sel = window.getSelection()
    let node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null
    while (node && node.parentNode !== root) node = node.parentNode
    const t = document.createElement('template')
    t.innerHTML = html
    const nodes = Array.from(t.content.childNodes)
    if (!nodes.length) return
    if (node && root.contains(node)) {
        const empty = !meaningful(node)
        node.after(...nodes)
        if (empty) node.remove()
    } else {
        root.append(...nodes)
    }
    const r = document.createRange()
    if (select === 'sample') {
        const leaf = nodes.find((n) => n.nodeType === 1)?.querySelector('summary, th, p, li, td, h2, h3, figcaption')
        const texts = leaf ? Array.from(leaf.childNodes).flatMap(function all(n) { return n.nodeType === 3 ? [n] : Array.from(n.childNodes).flatMap(all) }) : []
        const last = texts.filter((x) => x.nodeValue.trim()).pop()
        if (last) {
            const lead = last.nodeValue.match(/^\s*/)[0].length
            r.setStart(last, lead); r.setEnd(last, last.nodeValue.length)
        } else { r.selectNodeContents(nodes[nodes.length - 1]); r.collapse(false) }
    } else {
        const lastEl = [...nodes].reverse().find((n) => n.nodeType === 1) || nodes[nodes.length - 1]
        r.selectNodeContents(lastEl); r.collapse(false)
    }
    sel.removeAllRanges()
    sel.addRange(r)
}

/** Sem texto, imagem, tabela ou pergunta: mostra a dica de onde começar. */
export const visualIsEmpty = (root) => !meaningful(root)

export const hasBlockHtml = (html) => /<(p|h[1-6]|ul|ol|li|div|table|blockquote|figure|details|pre|hr)[\s>/]/i.test(html)

/**
 * Botão de citação: os blocos do primeiro nível tocados pela seleção entram numa citação só
 * (cada parágrafo continua parágrafo). Se todos já estão citados, a citação sai.
 */
export function toggleQuote(root) {
    const sel = window.getSelection()
    if (!sel || !sel.rangeCount) return
    const r = sel.getRangeAt(0)
    const top = (n) => { while (n && n.parentNode !== root) n = n.parentNode; return n }
    const a = top(r.startContainer)
    const z = top(r.endContainer)
    if (!a || !z) return
    const list = []
    for (let n = a; n; n = n.nextSibling) { list.push(n); if (n === z) break }
    const els = list.filter((n) => n.nodeType === 1)
    keepSelection(() => {
        if (els.length && els.every((n) => n.tagName.toLowerCase() === 'blockquote')) {
            for (const q of els) q.replaceWith(...Array.from(q.childNodes))
        } else {
            const q = document.createElement('blockquote')
            a.before(q)
            for (const n of list) {
                if (n.nodeType === 1 && n.tagName.toLowerCase() === 'blockquote') { q.append(...Array.from(n.childNodes)); n.remove() } else q.append(n)
            }
        }
        return true
    })
    // Texto solto dentro da citação vira parágrafo
    for (const q of Array.from(root.querySelectorAll(':scope > blockquote'))) {
        keepSelection(() => {
            let run = null
            let changed = false
            for (const c of Array.from(q.childNodes)) {
                if (isTopBlock(c)) { run = null; continue }
                if (c.nodeType === 3 && !c.nodeValue.trim()) { if (!run) { c.remove(); changed = true; continue } }
                if (!run) { run = document.createElement('p'); c.before(run); changed = true }
                run.appendChild(c)
            }
            return changed
        })
    }
    normalizeVisual(root)
}
