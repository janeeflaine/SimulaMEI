import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import {
    Plus, Pencil, Trash2, ExternalLink, ArrowLeft, Save, AlertTriangle, ImagePlus, X,
    Heading2, Heading3, Bold, Italic, List, ListOrdered, Link2, Quote, Table, Lightbulb, Eye, PenLine,
    FileText, Star, Search, Loader2, ListCollapse, Type, Code,
} from 'lucide-react'
import Select from '../../components/ui/Select'
import { useConfirmDialog } from '../../components/ui/ConfirmDialog'
import { showToast } from '../../utils/toast'
import { auth, getJson, coverOf, categoryOf, CATEGORIES, SITE } from '../../components/blog/blogShared'
import { pasteToBlog, looksLikeHtmlSource } from './pasteToBlog'
import { serializeBlog, tidyBlogHtml, normalizeVisual, insertBlocks, visualIsEmpty, hasBlockHtml, toggleQuote } from './visualHtml'
import '../blog/Blog.css'

const TZ = 'America/Sao_Paulo'
const CATEGORY_OPTIONS = Object.entries(CATEGORIES).map(([value, c]) => ({ value, label: c.label }))
const STATUS_OPTIONS = [
    { value: 'draft', label: 'Rascunho (só no admin)' },
    { value: 'published', label: 'Publicado no blog' },
]
const EMPTY = {
    title: '', slug: '', category: 'impostos', lead: '', seoTitle: '', seoDescription: '',
    coverUrl: '', coverAlt: '', html: '', sources: [], author: '', status: 'draft', publishedAt: '', featured: false,
}

// Mesmo endereço que o servidor monta a partir do título
export function slugify(text) {
    return String(text || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
        .slice(0, 80).replace(/-+$/g, '')
}

// Data e hora em Brasília ↔ campo "datetime-local" (Brasília não tem horário de verão desde 2019)
function toInput(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(d).map((x) => [x.type, x.value]))
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}
const fromInput = (v) => (v ? new Date(`${v}:00-03:00`).toISOString() : '')
const dateTimeBR = (iso) => (iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '')
const dateBRshort = (iso) => (iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso)) : '')
// Caixa de texto que cresce com o texto (título e resumo sem rolagem escondida)
const grow = (el) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 3}px`
}
const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()

// Reduz a imagem no navegador: capa recortada em 16:9 (1200 × 675); no texto, até 1200 px de largura. Sai em WebP.
async function shrinkImage(file, { cover }) {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error('Escolha uma imagem PNG, JPG ou WebP.')
    if (file.size > 15 * 1024 * 1024) throw new Error('A imagem passa de 15 MB. Escolha uma menor.')
    const bitmap = await createImageBitmap(file)
    let sx = 0, sy = 0, sw = bitmap.width, sh = bitmap.height, w, h
    if (cover) {
        const ratio = 16 / 9
        if (sw / sh > ratio) { sw = Math.round(sh * ratio); sx = Math.round((bitmap.width - sw) / 2) } else { sh = Math.round(sw / ratio); sy = Math.round((bitmap.height - sh) / 2) }
        w = 1200; h = 675
    } else {
        w = Math.min(1200, sw); h = Math.round(sh * (w / sw))
    }
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, w, h)
    bitmap.close?.()
    for (const q of [0.84, 0.72, 0.6]) {
        const url = canvas.toDataURL('image/webp', q)
        if (url.startsWith('data:image/webp') && url.length < 1.9 * 1024 * 1024) return url
        if (!url.startsWith('data:image/webp')) return canvas.toDataURL('image/jpeg', q) // navegador sem WebP
    }
    throw new Error('A imagem ficou grande demais mesmo reduzida.')
}

async function uploadImage(file, cover) {
    const dataUrl = await shrinkImage(file, { cover })
    const res = await fetch('/api/admin/blog/images', { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) })
    const out = await res.json().catch(() => ({}))
    if (!res.ok || !out.url) throw new Error(out.message || 'Não deu para enviar a imagem.')
    return out.url
}

function StatusTag({ post }) {
    if (post.status === 'draft') return <span className="abg-tag abg-tag--draft">Rascunho</span>
    if (post.scheduled) return <span className="abg-tag abg-tag--scheduled">Agendado</span>
    return <span className="abg-tag abg-tag--adsense">Publicado</span>
}

// ─── Lista ───────────────────────────────────────────────────────────────────────────

export function PostsList({ onEdit, onNew, onChanged }) {
    const [posts, setPosts] = useState(null)
    const [failed, setFailed] = useState(false)
    const [q, setQ] = useState('')
    const { confirm, dialog } = useConfirmDialog()

    const load = useCallback(() => {
        setFailed(false)
        getJson('/api/admin/blog/posts', { admin: true }).then((b) => { setPosts(b.posts || []); onChanged?.(b.posts || []) }).catch(() => setFailed(true))
    }, [onChanged])
    useEffect(() => { load() }, [load])

    const remove = async (p) => {
        const ok = await confirm({
            title: 'Excluir o artigo?',
            message: p.status === 'published' && !p.scheduled ? 'Ele sai do blog na hora, e quem abrir o endereço vai ver "Artigo não encontrado". Não dá para desfazer.' : 'O rascunho é apagado. Não dá para desfazer.',
            details: [
                { label: 'Artigo', value: p.title, strong: true },
                { label: 'Leituras contadas', value: new Intl.NumberFormat('pt-BR').format(p.views) },
            ],
            confirmLabel: 'Excluir artigo',
            tone: 'danger',
        })
        if (!ok) return
        try {
            const res = await fetch(`/api/admin/blog/posts/${p.id}`, { method: 'DELETE', headers: auth() })
            const out = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(out.message || 'Não deu para excluir.')
            showToast('Artigo excluído.', 'success')
            load()
        } catch (e) { showToast(e.message, 'error') }
    }

    const shown = useMemo(() => {
        const term = q.trim().toLowerCase()
        return (posts || []).filter((p) => !term || p.title.toLowerCase().includes(term) || p.slug.includes(term))
    }, [posts, q])
    const counts = useMemo(() => ({
        published: (posts || []).filter((p) => p.status === 'published' && !p.scheduled).length,
        scheduled: (posts || []).filter((p) => p.scheduled).length,
        drafts: (posts || []).filter((p) => p.status === 'draft').length,
        views: (posts || []).reduce((n, p) => n + p.views, 0),
    }), [posts])

    return (
        <section className="abg-card abg-posts" aria-labelledby="abg-posts-t">
            {dialog}
            <div className="abg-pop-head">
                <div>
                    <h2 id="abg-posts-t">Artigos do blog</h2>
                    {posts && <p>{counts.published} publicado{counts.published === 1 ? '' : 's'}{counts.scheduled ? `, ${counts.scheduled} agendado${counts.scheduled === 1 ? '' : 's'}` : ''}, {counts.drafts} rascunho{counts.drafts === 1 ? '' : 's'} e {new Intl.NumberFormat('pt-BR').format(counts.views)} leituras no total.</p>}
                </div>
                <button type="button" className="abg-btn abg-btn--primary" onClick={onNew}><Plus size={16} aria-hidden="true" />Novo artigo</button>
            </div>
            {failed && <p className="abg-err" role="alert"><AlertTriangle size={16} aria-hidden="true" />Não deu para carregar os artigos. <button type="button" className="abg-inline" onClick={load}>Tentar de novo</button></p>}
            {!posts && !failed && <div className="abg-skel" aria-hidden="true" />}
            {posts && posts.length > 6 && (
                <label className="abg-search">
                    <Search size={16} aria-hidden="true" />
                    <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar artigo" aria-label="Buscar artigo" />
                </label>
            )}
            {posts && posts.length === 0 && (
                <div className="abg-empty">
                    <span className="abg-empty__icon" aria-hidden="true"><FileText size={22} /></span>
                    <h3>Nenhum artigo ainda</h3>
                    <p>Escreva o primeiro artigo. Ele fica como rascunho até você publicar.</p>
                    <button type="button" className="abg-btn abg-btn--primary" onClick={onNew}><Plus size={16} aria-hidden="true" />Escrever o primeiro artigo</button>
                </div>
            )}
            {posts && posts.length > 0 && (
                <ul className="abg-list">
                    {shown.map((p) => {
                        const cat = categoryOf(p.category)
                        const live = p.status === 'published' && !p.scheduled
                        return (
                            <li key={p.id} className="abg-row">
                                <img src={coverOf(p)} alt="" width="96" height="54" loading="lazy" />
                                <div className="abg-row__main">
                                    <button type="button" className="abg-row__title" onClick={() => onEdit(p.id)}>{p.title}</button>
                                    <span className="abg-row__meta">
                                        <span className="abg-row__cat" style={{ '--cat': cat.color }}>{cat.label}</span>
                                        <span>{p.status === 'draft' ? `Alterado em ${dateBRshort(p.updatedAt)}` : p.scheduled ? `Sai em ${dateTimeBR(p.publishedAt)}` : `Publicado em ${dateBRshort(p.publishedAt)}`}</span>
                                        {p.status === 'published' && <span>{new Intl.NumberFormat('pt-BR').format(p.views)} leituras</span>}
                                        {p.featured && <span className="abg-row__star"><Star size={13} aria-hidden="true" />Destaque</span>}
                                    </span>
                                </div>
                                <StatusTag post={p} />
                                <div className="abg-row__actions">
                                    {live && <a className="abg-icon-btn" href={`/blog/${p.slug}`} target="_blank" rel="noopener noreferrer" aria-label={`Ver "${p.title}" no blog`} title="Ver no blog"><ExternalLink size={16} aria-hidden="true" /></a>}
                                    <button type="button" className="abg-icon-btn" onClick={() => onEdit(p.id)} aria-label={`Editar "${p.title}"`} title="Editar"><Pencil size={16} aria-hidden="true" /></button>
                                    <button type="button" className="abg-icon-btn abg-icon-btn--danger" onClick={() => remove(p)} aria-label={`Excluir "${p.title}"`} title="Excluir"><Trash2 size={16} aria-hidden="true" /></button>
                                </div>
                            </li>
                        )
                    })}
                    {shown.length === 0 && <li className="abg-row abg-row--none">Nenhum artigo com "{q}".</li>}
                </ul>
            )}
        </section>
    )
}

// ─── Editor ──────────────────────────────────────────────────────────────────────────

const TOOLS = [
    { id: 'h2', icon: Heading2, label: 'Título de seção', wrap: ['<h2>', '</h2>'], block: true, sample: 'Título da seção' },
    { id: 'h3', icon: Heading3, label: 'Subtítulo', wrap: ['<h3>', '</h3>'], block: true, sample: 'Subtítulo' },
    { id: 'p', icon: PenLine, label: 'Parágrafo', wrap: ['<p>', '</p>'], block: true, sample: 'Texto do parágrafo.' },
    { id: 'b', icon: Bold, label: 'Negrito', wrap: ['<strong>', '</strong>'], sample: 'texto' },
    { id: 'i', icon: Italic, label: 'Itálico', wrap: ['<em>', '</em>'], sample: 'texto' },
    { id: 'ul', icon: List, label: 'Lista', wrap: ['<ul>\n  <li>', '</li>\n  <li>Outro item</li>\n</ul>'], block: true, sample: 'Primeiro item' },
    { id: 'ol', icon: ListOrdered, label: 'Lista numerada', wrap: ['<ol>\n  <li>', '</li>\n  <li>Segundo passo</li>\n</ol>'], block: true, sample: 'Primeiro passo' },
    { id: 'link', icon: Link2, label: 'Link' },
    { id: 'callout', icon: Lightbulb, label: 'Quadro "Na prática"', wrap: ['<div class="blg-callout"><p><strong>Na prática:</strong> ', '</p></div>'], block: true, sample: 'o que a pessoa deve fazer.' },
    { id: 'quote', icon: Quote, label: 'Citação', wrap: ['<blockquote><p>', '</p></blockquote>'], block: true, sample: 'Trecho citado.' },
    { id: 'faq', icon: ListCollapse, label: 'Pergunta que abre e fecha (perguntas frequentes)', wrap: ['<details>\n  <summary>', '</summary>\n  <p>Resposta.</p>\n</details>'], block: true, sample: 'Pergunta?' },
    { id: 'table', icon: Table, label: 'Tabela', wrap: ['<table>\n  <thead><tr><th>Coluna</th><th>Valor</th></tr></thead>\n  <tbody>\n    <tr><td>', '</td><td>R$ 0,00</td></tr>\n  </tbody>\n</table>'], block: true, sample: 'Linha' },
    { id: 'img', icon: ImagePlus, label: 'Imagem' },
]

// Modo visual: comandos do navegador para cada botão, e os blocos prontos do blog
const COMMANDS = {
    h2: ['formatBlock', 'h2'], h3: ['formatBlock', 'h3'], p: ['formatBlock', 'p'],
    b: ['bold'], i: ['italic'], ul: ['insertUnorderedList'], ol: ['insertOrderedList'],
}
const SNIPPETS = {
    callout: '<div class="blg-callout"><p><strong>Na prática:</strong> o que a pessoa deve fazer.</p></div><p><br></p>',
    table: '<table><thead><tr><th>Coluna</th><th>Valor</th></tr></thead><tbody><tr><td>Linha</td><td>R$ 0,00</td></tr></tbody></table><p><br></p>',
    faq: '<details open><summary>Pergunta?</summary><p>Resposta.</p></details><p><br></p>',
}
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// No modo visual as perguntas ficam sempre abertas, para dar para editar a resposta
const openAll = (el) => el.querySelectorAll('details').forEach((d) => { if (!d.open) d.open = true })

function Counter({ value, ideal, max }) {
    const n = value.length
    return <span className={`abg-count${n > ideal ? ' is-over' : ''}`}>{n}/{ideal}{n > max ? ' (longo demais)' : ''}</span>
}

export function PostEditor({ id, onClose }) {
    const [form, setForm] = useState(null)
    const [saved, setSaved] = useState(null)
    const [meta, setMeta] = useState({ status: 'draft', publishedAt: null, slug: '' })
    const [loadError, setLoadError] = useState(false)
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)
    const [uploading, setUploading] = useState('')
    const [mode, setMode] = useState('visual')
    const [linkOpen, setLinkOpen] = useState(false)
    const [link, setLink] = useState({ url: '', text: '' })
    const [imgBox, setImgBox] = useState(null)
    const [visualKey, setVisualKey] = useState(0)
    const [stuck, setStuck] = useState(false)
    const [slugTouched, setSlugTouched] = useState(!!id)
    const [postId, setPostId] = useState(id || null)
    const areaRef = useRef(null)
    const bodyImgRef = useRef(null)
    const coverRef = useRef(null)
    const errorRef = useRef(null)
    const visualRef = useRef(null)
    const rangeRef = useRef(null)
    const stickRef = useRef(null)
    const sentinelRef = useRef(null)
    const formRef = useRef(null)
    formRef.current = form
    const { confirm, dialog } = useConfirmDialog()
    const ready = !!form

    // A barra de botões fica presa no topo ao descer pelo texto; presa, ganha sombra
    useEffect(() => {
        const mark = sentinelRef.current
        const bar = stickRef.current
        if (!mark || !bar || typeof IntersectionObserver === 'undefined') return undefined
        const top = parseFloat(getComputedStyle(bar).top) || 0
        const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < top + 1), { rootMargin: `-${top + 1}px 0px 0px 0px` })
        io.observe(mark)
        return () => { io.disconnect(); setStuck(false) }
    }, [mode, ready])

    // Ao abrir a aba Visual (ou depois de salvar), a caixa editável recebe o HTML atual.
    // Ela não é controlada pelo React: cada mudança dentro dela vira HTML em form.html.
    useEffect(() => {
        const el = visualRef.current
        if (mode !== 'visual' || !el) return undefined
        el.innerHTML = DOMPurify.sanitize(formRef.current?.html || '', { ADD_ATTR: ['target'] })
        normalizeVisual(el)
        openAll(el)
        el.classList.toggle('is-empty', visualIsEmpty(el))
        rangeRef.current = null
        const reopen = (e) => { if (e.target.tagName === 'DETAILS' && !e.target.open) e.target.open = true }
        el.addEventListener('toggle', reopen, true)
        return () => el.removeEventListener('toggle', reopen, true)
    }, [mode, visualKey, ready])

    useEffect(() => {
        if (!id) { setForm(EMPTY); setSaved(EMPTY); return }
        getJson(`/api/admin/blog/posts/${id}`, { admin: true })
            .then(({ post }) => {
                const f = { ...EMPTY, ...post, publishedAt: toInput(post.publishedAt), sources: post.sources || [] }
                for (const k of ['id', 'updatedAt', 'createdAt', 'readMinutes']) delete f[k]
                setForm(f); setSaved(f); setMeta({ status: post.status, publishedAt: post.publishedAt, slug: post.slug })
            })
            .catch(() => setLoadError(true))
    }, [id])

    const dirty = form && saved && JSON.stringify(form) !== JSON.stringify(saved)
    useEffect(() => {
        if (!dirty) return undefined
        const warn = (e) => { e.preventDefault(); e.returnValue = '' }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [dirty])

    const set = (k, v) => setForm((f) => {
        const next = { ...f, [k]: v }
        // O endereço segue o título até alguém mexer nele (ou o artigo já ter saído)
        if (k === 'title' && !slugTouched) next.slug = slugify(v)
        return next
    })

    const leave = async () => {
        if (dirty && !(await confirm({ title: 'Sair sem salvar?', message: 'As mudanças deste artigo ainda não foram salvas e vão se perder.', confirmLabel: 'Sair sem salvar', cancelLabel: 'Continuar editando', tone: 'danger' }))) return
        onClose()
    }

    const insert = (before, after = '', sample = '', block = false) => {
        const el = areaRef.current
        const value = form.html
        const start = el ? el.selectionStart : value.length
        const end = el ? el.selectionEnd : value.length
        const chosen = value.slice(start, end) || sample
        const pre = block && start > 0 && value[start - 1] !== '\n' ? '\n' : ''
        const post = block ? '\n' : ''
        const next = value.slice(0, start) + pre + before + chosen + after + post + value.slice(end)
        set('html', next)
        requestAnimationFrame(() => {
            if (!el) return
            el.focus()
            const s = start + pre.length + before.length
            el.setSelectionRange(s, s + chosen.length)
        })
    }

    // Coloca o texto onde está o cursor; pelo navegador, para o Ctrl+Z desfazer
    const putText = (text, block) => {
        const el = areaRef.current
        if (!el) return
        const value = el.value
        const start = el.selectionStart
        const pre = block && start > 0 && value[start - 1] !== '\n' ? '\n' : ''
        const full = pre + text + (block ? '\n' : '')
        el.focus()
        let done = false
        try { done = document.execCommand('insertText', false, full) } catch { done = false }
        if (!done) {
            const end = el.selectionEnd
            set('html', value.slice(0, start) + full + value.slice(end))
            requestAnimationFrame(() => { el.setSelectionRange(start + full.length, start + full.length) })
        }
    }

    // Texto copiado de um documento (doc, Google Docs, Word, página) ou em markdown vira HTML ao colar
    const onPaste = (e) => {
        let out = null
        try { out = pasteToBlog(e.clipboardData) } catch { out = null }
        if (!out) return
        e.preventDefault()
        putText(out.html, out.blocks)
        if (out.blocks) {
            showToast(out.droppedTitle
                ? 'Colado com a formatação. O título principal ficou de fora: ele vai no campo Título.'
                : 'Colado com a formatação: títulos, listas, negrito e links viraram HTML.', 'success')
        }
    }

    // ─── Modo visual ───
    const syncVisual = (e) => {
        const el = visualRef.current
        if (!el) return
        // Durante a digitação com acento composto não mexe na estrutura
        if (!e?.nativeEvent?.isComposing) normalizeVisual(el)
        openAll(el)
        el.classList.toggle('is-empty', visualIsEmpty(el))
        set('html', serializeBlog(el))
    }
    const inVisual = (range) => !!(range && visualRef.current && visualRef.current.contains(range.commonAncestorContainer))
    const saveRange = () => {
        const sel = window.getSelection()
        if (sel && sel.rangeCount && inVisual(sel.getRangeAt(0))) rangeRef.current = sel.getRangeAt(0).cloneRange()
    }
    // Cursor dentro da caixa: onde estava, ou no fim do texto
    const restoreRange = () => {
        const el = visualRef.current
        if (!el) return
        el.focus()
        const sel = window.getSelection()
        let r = rangeRef.current && el.contains(rangeRef.current.commonAncestorContainer) ? rangeRef.current : null
        if (!r && sel.rangeCount && inVisual(sel.getRangeAt(0))) return
        if (!r) { r = document.createRange(); r.selectNodeContents(el); r.collapse(false) }
        sel.removeAllRanges()
        sel.addRange(r)
    }
    const putHtml = (html) => {
        restoreRange()
        document.execCommand('insertHTML', false, html)
        syncVisual()
    }
    // Quadro, tabela, pergunta e imagem entram como bloco depois do parágrafo atual
    const putBlocks = (html, select = 'sample') => {
        restoreRange()
        insertBlocks(visualRef.current, html, select)
        syncVisual()
        saveRange()
    }
    const visualTool = (t) => {
        if (SNIPPETS[t.id]) { putBlocks(SNIPPETS[t.id]); return }
        restoreRange()
        // Citação feita aqui: o comando do navegador junta os parágrafos num só
        if (t.id === 'quote') { toggleQuote(visualRef.current); syncVisual(); saveRange(); return }
        if (COMMANDS[t.id]) document.execCommand(COMMANDS[t.id][0], false, COMMANDS[t.id][1])
        syncVisual()
        saveRange()
    }
    // Colar no modo visual: documento e markdown viram blog; HTML colado como texto vira o próprio HTML
    const onVisualPaste = (e) => {
        const cd = e.clipboardData
        if (!cd) return
        const plain = cd.getData('text/plain') || ''
        const rich = cd.getData('text/html') || ''
        let html = ''
        let droppedTitle = false
        try {
            if (looksLikeHtmlSource(plain)) html = tidyBlogHtml(DOMPurify.sanitize(plain))
            else if (/blg-callout|<details|<summary/i.test(rich)) html = tidyBlogHtml(DOMPurify.sanitize(rich))
            else {
                const out = pasteToBlog(cd)
                if (out) { html = out.html; droppedTitle = out.droppedTitle }
            }
        } catch { html = '' }
        if (!html) return
        e.preventDefault()
        const clean = DOMPurify.sanitize(html)
        if (hasBlockHtml(clean)) { insertBlocks(visualRef.current, clean, 'end'); syncVisual() } else {
            document.execCommand('insertHTML', false, clean)
            syncVisual()
        }
        if (droppedTitle) showToast('O título principal ficou de fora: ele vai no campo Título.', 'success')
    }
    // Clicar na pergunta não fecha a resposta enquanto se escreve
    const keepOpen = (e) => { if (e.target.closest && e.target.closest('summary')) e.preventDefault() }
    const setParagraphs = () => { try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* navegador antigo */ } }

    const tool = (t) => {
        if (mode === 'visual') saveRange()
        if (t.id === 'link') {
            const el = areaRef.current
            const text = mode === 'visual' ? (rangeRef.current && inVisual(rangeRef.current) ? rangeRef.current.toString() : '') : (el ? form.html.slice(el.selectionStart, el.selectionEnd) : '')
            setLink({ url: '', text })
            setLinkOpen(true)
            return
        }
        if (t.id === 'img') { bodyImgRef.current?.click(); return }
        if (mode === 'visual') { visualTool(t); return }
        insert(t.wrap[0], t.wrap[1], t.sample, t.block)
    }

    const addLink = () => {
        const url = link.url.trim()
        if (!/^(https:\/\/|http:\/\/|\/(?!\/)|mailto:)/i.test(url)) { showToast('O link precisa começar com https:// ou / (página do site).', 'error'); return }
        const text = (link.text || url).replace(/[<>]/g, '')
        const safe = url.replace(/"/g, '%22')
        if (mode === 'visual') putHtml(`<a href="${escHtml(url)}">${escHtml(text)}</a>`)
        else insert(`<a href="${safe}">`, '</a>', text)
        setLinkOpen(false)
    }

    const addImage = () => {
        const alt = imgBox.alt.trim()
        if (!alt) { showToast('Escreva a descrição da imagem.', 'error'); return }
        const cap = imgBox.caption.trim()
        putBlocks(`<figure><img src="${escHtml(imgBox.url)}" alt="${escHtml(alt)}">${cap ? `<figcaption>${escHtml(cap)}</figcaption>` : ''}</figure><p><br></p>`, 'end')
        setImgBox(null)
    }

    const onBodyImage = async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        setUploading('body')
        try {
            const url = await uploadImage(file, false)
            if (mode === 'visual') {
                setLinkOpen(false)
                setImgBox({ url, alt: '', caption: '' })
            } else {
                insert(`<figure><img src="${url}" alt="`, '" /><figcaption>Legenda (opcional)</figcaption></figure>', 'Descreva a imagem', true)
                showToast('Imagem enviada. Escreva a descrição dela no texto.', 'success')
            }
        } catch (err) { showToast(err.message, 'error') } finally { setUploading('') }
    }

    const onCover = async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        setUploading('cover')
        try {
            set('coverUrl', await uploadImage(file, true))
        } catch (err) { showToast(err.message, 'error') } finally { setUploading('') }
    }

    const setSource = (i, k, v) => set('sources', form.sources.map((s, j) => (j === i ? { ...s, [k]: v } : s)))

    const save = async () => {
        setError('')
        const body = { ...form, publishedAt: fromInput(form.publishedAt), sources: form.sources.filter((s) => s.title.trim() || s.url.trim()) }
        if (!body.title.trim()) return fail('Escreva o título do artigo.')
        if (body.status === 'published' && plain(body.html).split(' ').length < 50) return fail('Para publicar, o texto precisa ter pelo menos 50 palavras.')
        setSaving(true)
        try {
            const res = await fetch(postId ? `/api/admin/blog/posts/${postId}` : '/api/admin/blog/posts', {
                method: postId ? 'PUT' : 'POST',
                headers: { ...auth(), 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const out = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(out.message || 'Não deu para salvar o artigo.')
            const p = out.post
            const f = { ...EMPTY, ...p, publishedAt: toInput(p.publishedAt), sources: p.sources || [] }
            for (const k of ['id', 'updatedAt', 'createdAt', 'readMinutes']) delete f[k]
            setForm(f); setSaved(f); setPostId(p.id); setSlugTouched(true); setVisualKey((k) => k + 1)
            setMeta({ status: p.status, publishedAt: p.publishedAt, slug: p.slug })
            const live = p.status === 'published' && new Date(p.publishedAt) <= new Date()
            showToast(p.status === 'draft' ? 'Rascunho salvo.' : live ? 'Artigo salvo e publicado no blog.' : `Artigo agendado para ${dateTimeBR(p.publishedAt)}.`, 'success')
        } catch (e) {
            fail(e.message)
        } finally {
            setSaving(false)
        }
    }
    function fail(msg) {
        setError(msg)
        requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    }

    const preview = useMemo(() => (form && mode === 'preview' ? DOMPurify.sanitize(form.html, { ADD_ATTR: ['target'] }) : ''), [form, mode])

    if (loadError) {
        return (
            <section className="abg-card">
                <p className="abg-err" role="alert"><AlertTriangle size={16} aria-hidden="true" />Não deu para abrir o artigo.</p>
                <button type="button" className="abg-btn" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" />Voltar aos artigos</button>
            </section>
        )
    }
    if (!form) return <div className="abg-skel abg-skel--tall" aria-hidden="true" />

    const words = plain(form.html).split(' ').filter(Boolean).length
    const live = meta.status === 'published' && meta.publishedAt && new Date(meta.publishedAt) <= new Date()
    const future = form.status === 'published' && form.publishedAt && new Date(fromInput(form.publishedAt)) > new Date()
    const googleTitle = `${form.seoTitle || form.title || 'Título do artigo'} | EuSempreMEI`
    const googleDesc = form.seoDescription || form.lead || 'O resumo do artigo aparece aqui.'

    return (
        <div className="abg-editor">
            {dialog}
            <div className="abg-editor__bar">
                <button type="button" className="abg-back" onClick={leave}><ArrowLeft size={16} aria-hidden="true" />Artigos</button>
                <span className="abg-editor__state" aria-live="polite">{dirty ? 'Alterações não salvas' : postId ? 'Tudo salvo' : 'Artigo novo'}</span>
                {live && <a className="abg-link" href={`/blog/${meta.slug}`} target="_blank" rel="noopener noreferrer">Ver no blog<ExternalLink size={14} aria-hidden="true" /></a>}
            </div>

            {error && <p ref={errorRef} className="abg-err abg-err--box" role="alert"><AlertTriangle size={16} aria-hidden="true" />{error}</p>}

            <div className="abg-editor__grid">
                <div className="abg-editor__main">
                    <section className="abg-card abg-fields">
                        <label className="abg-field" htmlFor="abg-title">Título do artigo
                            <textarea id="abg-title" ref={grow} onInput={(e) => grow(e.target)} className="abg-title-input" rows={2} maxLength={140} value={form.title} onChange={(e) => set('title', e.target.value.replace(/\n/g, ' '))} placeholder="Ex.: Limite do MEI em 2027: quem passou de R$ 81 mil pode continuar?" />
                        </label>
                        <label className="abg-field" htmlFor="abg-lead">Resumo (aparece embaixo do título e na lista)
                            <textarea id="abg-lead" ref={grow} onInput={(e) => grow(e.target)} rows={3} maxLength={320} value={form.lead} onChange={(e) => set('lead', e.target.value.replace(/\n/g, ' '))} placeholder="Duas frases que dizem o que a pessoa vai aprender." />
                            <Counter value={form.lead} ideal={155} max={320} />
                        </label>
                    </section>

                    <section className="abg-card abg-body" aria-label="Texto do artigo">
                        <div className="abg-body__head">
                            <h2>Texto do artigo</h2>
                            <div className="abg-seg" role="tablist" aria-label="Modo">
                                <button type="button" role="tab" aria-selected={mode === 'visual'} className={mode === 'visual' ? 'is-on' : ''} onClick={() => setMode('visual')}><Type size={15} aria-hidden="true" />Visual</button>
                                <button type="button" role="tab" aria-selected={mode === 'html'} className={mode === 'html' ? 'is-on' : ''} onClick={() => setMode('html')}><Code size={15} aria-hidden="true" />HTML</button>
                                <button type="button" role="tab" aria-selected={mode === 'preview'} className={mode === 'preview' ? 'is-on' : ''} onClick={() => setMode('preview')}><Eye size={15} aria-hidden="true" />Ver como fica</button>
                            </div>
                        </div>
                        {mode !== 'preview' && (
                            <>
                                <div ref={sentinelRef} className="abg-sticky-mark" aria-hidden="true" />
                                <div ref={stickRef} className={`abg-sticky${stuck ? ' is-stuck' : ''}`}>
                                <div className="abg-tools" role="toolbar" aria-label="Formatação">
                                    {TOOLS.map((t) => (
                                        <button key={t.id} type="button" className="abg-tool" onMouseDown={(e) => e.preventDefault()} onClick={() => tool(t)} title={t.label} aria-label={t.label} disabled={t.id === 'img' && uploading === 'body'}>
                                            {t.id === 'img' && uploading === 'body' ? <Loader2 size={17} className="abg-spin" aria-hidden="true" /> : <t.icon size={17} aria-hidden="true" />}
                                        </button>
                                    ))}
                                    <input ref={bodyImgRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onBodyImage} />
                                </div>
                                {linkOpen && (
                                    <div className="abg-linkbox">
                                        <label className="abg-field">Endereço<input value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} placeholder="https://www.gov.br/..." autoFocus /></label>
                                        <label className="abg-field">Texto do link<input value={link.text} onChange={(e) => setLink({ ...link, text: e.target.value })} placeholder="Portal do Empreendedor" /></label>
                                        <div className="abg-linkbox__actions">
                                            <button type="button" className="abg-btn" onClick={() => setLinkOpen(false)}>Cancelar</button>
                                            <button type="button" className="abg-btn abg-btn--primary" onClick={addLink}>Inserir link</button>
                                        </div>
                                    </div>
                                )}
                                {imgBox && (
                                    <div className="abg-linkbox">
                                        <label className="abg-field">Descrição da imagem (para leitores de tela)<input value={imgBox.alt} maxLength={200} onChange={(e) => setImgBox({ ...imgBox, alt: e.target.value })} placeholder="Tela do PGMEI com a guia de agosto" autoFocus /></label>
                                        <label className="abg-field">Legenda (opcional)<input value={imgBox.caption} maxLength={200} onChange={(e) => setImgBox({ ...imgBox, caption: e.target.value })} placeholder="Fonte: Receita Federal" /></label>
                                        <div className="abg-linkbox__actions">
                                            <button type="button" className="abg-btn" onClick={() => setImgBox(null)}>Cancelar</button>
                                            <button type="button" className="abg-btn abg-btn--primary" onClick={addImage}>Inserir imagem</button>
                                        </div>
                                    </div>
                                )}
                                </div>
                                {mode === 'visual' ? (
                                    <div className="blg abg-visual-wrap">
                                        <div ref={visualRef} className="abg-visual blg-prose" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Texto do artigo" lang="pt-BR" spellCheck="true"
                                            data-placeholder="Comece pelo que a pessoa precisa saber."
                                            onInput={syncVisual} onPaste={onVisualPaste} onFocus={setParagraphs} onClick={keepOpen} onKeyUp={saveRange} onMouseUp={saveRange} onBlur={saveRange} />
                                    </div>
                                ) : (
                                    <textarea ref={areaRef} className="abg-html" value={form.html} onChange={(e) => set('html', e.target.value)} onPaste={onPaste} spellCheck="true" lang="pt-BR" aria-label="Texto do artigo em HTML"
                                        placeholder={'<p>Comece pelo que a pessoa precisa saber.</p>\n<h2>Primeira seção</h2>\n<p>...</p>'} />
                                )}
                                {mode === 'visual' && <p className="abg-help">Escreva como num documento: os botões acima fazem títulos, listas, links, quadros, tabelas, perguntas e imagens (Ctrl+B e Ctrl+I também valem). Colar de um doc, do Google Docs ou do Word mantém a formatação. A aba HTML mostra o mesmo texto em código; as duas mexem no mesmo artigo.</p>}
                                {mode === 'html' && <p className="abg-help">Use os botões acima para os títulos, listas, links e quadros. Texto copiado de um documento (doc, Google Docs, Word) ou em markdown já cola em HTML, com títulos, listas, negrito e links; Ctrl+Z desfaz. Cada &lt;h2&gt; vira um item de "Neste artigo". Scripts, estilos e códigos de fora são tirados ao salvar.</p>}
                            </>
                        )}
                        {mode === 'preview' && (
                            <div className="abg-preview blg">
                                {form.html.trim() ? <div className="blg-prose" dangerouslySetInnerHTML={{ __html: preview }} /> : <p className="abg-help">Nada escrito ainda.</p>}
                            </div>
                        )}
                        <p className="abg-words">{words} palavras · cerca de {Math.max(1, Math.round(words / 200))} min de leitura</p>
                    </section>

                    <section className="abg-card abg-sources" aria-labelledby="abg-src-t">
                        <h2 id="abg-src-t">Fontes oficiais</h2>
                        <p className="abg-help">Aparecem no fim do artigo, no quadro "Fontes oficiais". Use as páginas de onde saem os números (Planalto, Receita, PGFN, gov.br).</p>
                        {form.sources.map((s, i) => (
                            <div key={i} className="abg-source">
                                <label className="abg-field">Nome<input value={s.title} maxLength={200} onChange={(e) => setSource(i, 'title', e.target.value)} placeholder="Lei Complementar 238/2026 (Planalto)" /></label>
                                <label className="abg-field">Endereço<input value={s.url} maxLength={500} onChange={(e) => setSource(i, 'url', e.target.value)} placeholder="https://www.planalto.gov.br/..." inputMode="url" /></label>
                                <button type="button" className="abg-icon-btn abg-icon-btn--danger" onClick={() => set('sources', form.sources.filter((_, j) => j !== i))} aria-label={`Tirar a fonte ${i + 1}`} title="Tirar fonte"><X size={16} aria-hidden="true" /></button>
                            </div>
                        ))}
                        {form.sources.length < 20 && <button type="button" className="abg-btn" onClick={() => set('sources', [...form.sources, { title: '', url: '' }])}><Plus size={16} aria-hidden="true" />Adicionar fonte</button>}
                    </section>
                </div>

                <aside className="abg-editor__side">
                    <section className="abg-card abg-publish" aria-labelledby="abg-pub-t">
                        <h2 id="abg-pub-t">Publicação</h2>
                        <div className="abg-field">
                            <label htmlFor="abg-status">Situação</label>
                            <Select id="abg-status" variant="field" value={form.status} onChange={(v) => set('status', v)} options={STATUS_OPTIONS} />
                        </div>
                        <label className="abg-field" htmlFor="abg-date">Data de publicação
                            <input id="abg-date" type="datetime-local" value={form.publishedAt} onChange={(e) => set('publishedAt', e.target.value)} />
                            <small>{form.status === 'draft' ? 'Rascunho não aparece no blog.' : future ? 'Data no futuro: o artigo entra no blog sozinho nessa hora (horário de Brasília).' : form.publishedAt ? 'Horário de Brasília.' : 'Em branco: sai agora, ao salvar.'}</small>
                        </label>
                        <button type="button" role="switch" aria-checked={form.featured} className={`abg-switch${form.featured ? ' is-on' : ''}`} onClick={() => set('featured', !form.featured)}>
                            <span className="abg-switch__track" aria-hidden="true"><span className="abg-switch__dot" /></span>
                            <span><b>Destaque da página do blog</b><small>O destaque mais recente aparece grande no topo.</small></span>
                        </button>
                        <button type="button" className="abg-btn abg-btn--primary abg-btn--block" onClick={save} disabled={saving || (!dirty && !!postId)}>
                            <Save size={16} aria-hidden="true" />{saving ? 'Salvando…' : form.status === 'draft' ? 'Salvar rascunho' : future ? 'Agendar artigo' : live ? 'Salvar alterações' : 'Publicar artigo'}
                        </button>
                    </section>

                    <section className="abg-card" aria-labelledby="abg-cover-t">
                        <h2 id="abg-cover-t">Capa</h2>
                        <div className="abg-cover">
                            <img src={coverOf({ cover: form.coverUrl, slug: form.slug, category: form.category })} alt="" width="1200" height="675" />
                            {uploading === 'cover' && <span className="abg-cover__busy"><Loader2 size={22} className="abg-spin" aria-hidden="true" />Enviando…</span>}
                        </div>
                        <div className="abg-cover__actions">
                            <button type="button" className="abg-btn" onClick={() => coverRef.current?.click()} disabled={uploading === 'cover'}><ImagePlus size={16} aria-hidden="true" />{form.coverUrl ? 'Trocar capa' : 'Enviar capa'}</button>
                            {form.coverUrl && <button type="button" className="abg-inline" onClick={() => set('coverUrl', '')}>Usar a capa desenhada</button>}
                            <input ref={coverRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onCover} />
                        </div>
                        <small className="abg-help">Imagem 16:9 (recortada para 1200 × 675), sem texto e sem logo. Sem capa, o blog usa a desenhada.</small>
                        {form.coverUrl && (
                            <label className="abg-field" htmlFor="abg-alt">Descrição da capa (para leitores de tela)
                                <input id="abg-alt" value={form.coverAlt} maxLength={160} onChange={(e) => set('coverAlt', e.target.value)} placeholder="Mulher conferindo a guia do DAS no celular" />
                            </label>
                        )}
                    </section>

                    <section className="abg-card" aria-labelledby="abg-org-t">
                        <h2 id="abg-org-t">Organização</h2>
                        <div className="abg-field">
                            <label htmlFor="abg-cat">Categoria</label>
                            <Select id="abg-cat" variant="field" value={form.category} onChange={(v) => set('category', v)} options={CATEGORY_OPTIONS} />
                        </div>
                        <label className="abg-field" htmlFor="abg-slug">Endereço
                            <span className="abg-slug"><span>/blog/</span><input id="abg-slug" value={form.slug} maxLength={80} onChange={(e) => { setSlugTouched(true); set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-')) }} spellCheck="false" /></span>
                            <small>{live && saved && form.slug !== saved.slug ? 'O endereço antigo continua levando ao artigo.' : 'Curto, com a palavra-chave e sem acentos.'}</small>
                        </label>
                        <label className="abg-field" htmlFor="abg-author">Autor
                            <input id="abg-author" value={form.author} maxLength={80} onChange={(e) => set('author', e.target.value)} placeholder="Equipe EuSempreMEI" />
                        </label>
                    </section>

                    <section className="abg-card" aria-labelledby="abg-seo-t">
                        <h2 id="abg-seo-t">No Google</h2>
                        <div className="abg-google" aria-label="Como aparece no Google">
                            <span className="abg-google__url">www.eusempremei.com.br › blog › {form.slug || '…'}</span>
                            <span className="abg-google__title">{googleTitle}</span>
                            <span className="abg-google__desc">{googleDesc}</span>
                        </div>
                        <label className="abg-field" htmlFor="abg-seot">Título para o Google (opcional)
                            <input id="abg-seot" value={form.seoTitle} maxLength={70} onChange={(e) => set('seoTitle', e.target.value)} placeholder={form.title.slice(0, 60) || 'Se ficar vazio, vale o título do artigo'} />
                            <Counter value={form.seoTitle || form.title} ideal={60} max={70} />
                        </label>
                        <label className="abg-field" htmlFor="abg-seod">Descrição para o Google (opcional)
                            <textarea id="abg-seod" ref={grow} onInput={(e) => grow(e.target)} rows={3} value={form.seoDescription} maxLength={170} onChange={(e) => set('seoDescription', e.target.value.replace(/\n/g, ' '))} placeholder="Se ficar vazia, vale o resumo." />
                            <Counter value={form.seoDescription || form.lead} ideal={155} max={170} />
                        </label>
                        <small className="abg-help">O endereço do artigo no blog: {SITE.replace('https://', '')}/blog/{form.slug || '…'}</small>
                    </section>
                </aside>
            </div>
        </div>
    )
}
