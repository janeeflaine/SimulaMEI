import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import DOMPurify from 'dompurify'
import { ChevronRight, Link2, Check, ExternalLink, ListOrdered } from 'lucide-react'
import { AdsProvider } from '../../components/blog/AdsContext'
import AdSlot from '../../components/blog/AdSlot'
import PostCard from '../../components/blog/PostCard'
import PopularPosts from '../../components/blog/PopularPosts'
import BlogCta from '../../components/blog/BlogCta'
import BrandMark from '../../components/ui/BrandMark'
import { SITE, categoryOf, coverOf, dateBR, getJson, setPageMeta } from '../../components/blog/blogShared'
import './Blog.css'

// O texto vem do servidor já limpo; o DOMPurify aqui é a segunda trava.
// Divide o corpo depois do 2º parágrafo solto para o anúncio "dentro do artigo"
// (parágrafo dentro de quadro, lista, tabela ou pergunta que abre e fecha não conta).
const SPLIT_RE = /<(\/?)(div|details|blockquote|table|ul|ol|figure)\b[^>]*>|<\/p>/gi
function splitBody(html) {
    const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target'] })
    let depth = 0
    let n = 0
    for (const m of clean.matchAll(SPLIT_RE)) {
        if (m[2]) { depth = Math.max(0, depth + (m[1] ? -1 : 1)); continue }
        if (depth === 0 && ++n === 2) {
            const at = m.index + m[0].length
            return [clean.slice(0, at), clean.slice(at)]
        }
    }
    return [clean, '']
}

function WhatsAppIcon() {
    return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" /></svg>
}

export default function BlogPost() {
    const { slug } = useParams()
    const navigate = useNavigate()
    const [data, setData] = useState(null)
    const [status, setStatus] = useState('loading')
    const [copied, setCopied] = useState(false)

    useEffect(() => {
        setStatus('loading')
        getJson(`/api/blog/posts/${encodeURIComponent(slug)}`)
            .then((b) => {
                // O artigo mudou de endereço: vai para o novo sem deixar o antigo no histórico
                if (b.redirect) return navigate(`/blog/${b.redirect}`, { replace: true })
                setData(b)
                setStatus('ready')
                setPageMeta({ title: `${b.post.seoTitle || b.post.title} | EuSempreMEI`, description: b.post.seoDescription || b.post.lead, image: b.post.cover })
            })
            .catch((e) => setStatus(e.status === 404 ? 'missing' : 'error'))
        // Uma leitura por artigo por sessão (sem cookie e sem dado pessoal)
        try {
            const key = `blg-v-${slug}`
            if (!sessionStorage.getItem(key)) {
                sessionStorage.setItem(key, '1')
                fetch(`/api/blog/posts/${encodeURIComponent(slug)}/view`, { method: 'POST', keepalive: true }).catch(() => {})
            }
        } catch (_) { /* navegação privada */ }
        window.scrollTo(0, 0)
    }, [slug, navigate])

    const [before, after] = useMemo(() => (data ? splitBody(data.post.html) : ['', '']), [data])

    if (status === 'missing') {
        return <div className="blg blg-wrap blg-state"><h1>Artigo não encontrado</h1><p>Ele pode ter mudado de endereço.</p><Link to="/blog" className="blg-btn">Ver todos os artigos</Link></div>
    }
    if (status === 'error') {
        return <div className="blg blg-wrap blg-state" role="alert"><h1>Não deu para abrir o artigo</h1><p>Tente de novo em alguns segundos.</p><Link to="/blog" className="blg-btn">Voltar ao blog</Link></div>
    }
    if (status === 'loading') return <div className="blg blg-wrap"><div className="blg-post-skel" aria-hidden="true" /></div>

    const { post, related = [] } = data
    const cat = categoryOf(post.category)
    const url = `${SITE}/blog/${post.slug}`
    const copy = async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch (_) { /* sem permissão */ }
    }

    return (
        <AdsProvider>
            <div className="blg blg-article">
                <div className="blg-wrap">
                    <nav className="blg-crumbs" aria-label="Você está em">
                        <Link to="/blog">Blog</Link><ChevronRight size={14} aria-hidden="true" />
                        <Link to={`/blog?categoria=${post.category}`}>{cat.label}</Link>
                    </nav>
                    <header className="blg-head">
                        <span className="blg-cat" style={{ '--cat': cat.color }}>{cat.label}</span>
                        <h1>{post.title}</h1>
                        <p className="blg-head__lead">{post.lead}</p>
                        <div className="blg-byline">
                            <span className="blg-byline__avatar" aria-hidden="true"><BrandMark size={22} /></span>
                            <span><b>{post.author || 'Equipe EuSempreMEI'}</b>
                                <span className="blg-meta">
                                    <span>Atualizado em <time dateTime={post.updatedAt}>{dateBR(post.updatedAt, true)}</time></span>
                                    <span>{post.readMinutes} min de leitura</span>
                                </span>
                            </span>
                        </div>
                    </header>
                    <figure className="blg-cover">
                        <img src={coverOf(post)} alt={post.coverAlt || ''} width="1200" height="675" fetchpriority="high" />
                    </figure>

                    <div className="blg-layout blg-layout--post">
                        <main className="blg-main">
                            {post.toc?.length > 2 && (
                                <details className="blg-toc" open>
                                    <summary><ListOrdered size={18} aria-hidden="true" />Neste artigo</summary>
                                    <ol>{post.toc.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.text}</a></li>)}</ol>
                                </details>
                            )}
                            <div className="blg-prose" dangerouslySetInnerHTML={{ __html: before }} />
                            <AdSlot id="artigo-meio" />
                            <div className="blg-prose" dangerouslySetInnerHTML={{ __html: after }} />

                            {post.sources?.length > 0 && (
                                <section className="blg-sources" aria-labelledby="blg-src-t">
                                    <h2 id="blg-src-t">Fontes oficiais</h2>
                                    <ul>{post.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}<ExternalLink size={14} aria-hidden="true" /></a></li>)}</ul>
                                    <p>Conferido em {dateBR(post.updatedAt, true)}. As regras do MEI mudam: na dúvida, confirme no Portal do Empreendedor.</p>
                                </section>
                            )}

                            <div className="blg-share">
                                <span>Compartilhe</span>
                                <a className="blg-btn" href={`https://wa.me/?text=${encodeURIComponent(`${post.title} ${url}`)}`} target="_blank" rel="noopener noreferrer"><WhatsAppIcon />WhatsApp</a>
                                <button type="button" className="blg-btn" onClick={copy}>{copied ? <Check size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}{copied ? 'Link copiado' : 'Copiar link'}</button>
                            </div>

                            <AdSlot id="artigo-fim" />
                            <BlogCta />
                        </main>
                        <aside className="blg-side">
                            <PopularPosts exclude={post.slug} />
                            <AdSlot id="lateral-1" />
                            <div className="blg-side__sticky"><AdSlot id="lateral-2" /></div>
                        </aside>
                    </div>

                    {related.length > 0 && (
                        <section className="blg-related" aria-labelledby="blg-rel-t">
                            <h2 id="blg-rel-t">Leia também</h2>
                            <div className="blg-related__grid">{related.slice(0, 3).map((p) => <PostCard key={p.slug} post={p} />)}</div>
                        </section>
                    )}
                </div>
            </div>
        </AdsProvider>
    )
}
