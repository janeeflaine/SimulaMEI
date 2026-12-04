import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search, RotateCw } from 'lucide-react'
import { AdsProvider } from '../../components/blog/AdsContext'
import AdSlot from '../../components/blog/AdSlot'
import PostCard from '../../components/blog/PostCard'
import PopularPosts from '../../components/blog/PopularPosts'
import BlogCta from '../../components/blog/BlogCta'
import { CATEGORIES, getJson, setPageMeta } from '../../components/blog/blogShared'
import './Blog.css'

export default function BlogHome() {
    const [params, setParams] = useSearchParams()
    const category = CATEGORIES[params.get('categoria')] ? params.get('categoria') : ''
    const page = Math.max(1, Number(params.get('pagina')) || 1)
    const [q, setQ] = useState(params.get('busca') || '')
    const [data, setData] = useState(null)
    const [failed, setFailed] = useState(false)

    const query = useMemo(() => {
        const p = new URLSearchParams()
        if (category) p.set('category', category)
        if (params.get('busca')) p.set('q', params.get('busca'))
        p.set('page', String(page))
        return p.toString()
    }, [category, page, params])

    useEffect(() => {
        setPageMeta({
            title: 'Blog do EuSempreMEI: DAS, limite e dinheiro do MEI',
            description: 'O que todo MEI precisa saber, sem juridiquês: DAS, limite de faturamento, declaração anual e dinheiro do negócio, com as fontes oficiais.',
        })
        setFailed(false)
        getJson(`/api/blog/posts?${query}`).then(setData).catch(() => setFailed(true))
    }, [query])

    const go = (changes) => {
        const p = new URLSearchParams(params)
        for (const [k, v] of Object.entries(changes)) v ? p.set(k, v) : p.delete(k)
        if (!('pagina' in changes)) p.delete('pagina')
        setParams(p)
    }
    const searching = !!params.get('busca')
    const showFeatured = data?.featured && page === 1 && !category && !searching
    const posts = data?.posts || []

    return (
        <AdsProvider>
            <div className="blg">
                <header className="blg-hero">
                    <div className="blg-wrap">
                        <p className="blg-hero__kicker">Blog do EuSempreMEI</p>
                        <h1>O que todo MEI precisa saber, sem juridiquês</h1>
                        <div className="blg-hero__row">
                            <nav className="blg-chips" aria-label="Categorias">
                                <button type="button" className={!category ? 'is-on' : ''} aria-pressed={!category} onClick={() => go({ categoria: '' })}>Todos</button>
                                {Object.entries(CATEGORIES).map(([k, c]) => (
                                    <button key={k} type="button" className={category === k ? 'is-on' : ''} aria-pressed={category === k} style={{ '--cat': c.color }} onClick={() => go({ categoria: k })}>
                                        <i aria-hidden="true" />{c.label}
                                    </button>
                                ))}
                            </nav>
                            <form className="blg-search" role="search" onSubmit={(e) => { e.preventDefault(); go({ busca: q.trim().slice(0, 80) }) }}>
                                <Search size={18} aria-hidden="true" />
                                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar no blog" aria-label="Buscar no blog" maxLength={80} />
                            </form>
                        </div>
                    </div>
                </header>

                <div className="blg-wrap">
                    <AdSlot id="blog-topo" />

                    {failed && (
                        <div className="blg-state" role="alert">
                            <p>Não deu para carregar os artigos.</p>
                            <button type="button" className="blg-btn" onClick={() => go({})}><RotateCw size={16} aria-hidden="true" />Tentar de novo</button>
                        </div>
                    )}

                    {showFeatured && <div className="blg-featured"><PostCard post={data.featured} size="lg" headingLevel={2} /></div>}

                    <div className="blg-layout">
                        <main className="blg-main" aria-busy={!data && !failed}>
                            <h2 className="blg-section-t">
                                {searching ? `Resultados para "${params.get('busca')}"` : category ? CATEGORIES[category].label : 'Artigos recentes'}
                            </h2>
                            {!data && !failed && <div className="blg-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="blg-skel" aria-hidden="true" />)}</div>}
                            {data && posts.length === 0 && (
                                <p className="blg-empty">Nenhum artigo encontrado. <Link to="/blog">Ver todos os artigos</Link></p>
                            )}
                            {data && posts.length > 0 && (
                                <div className="blg-grid">
                                    {posts.slice(0, 4).map((p) => <PostCard key={p.slug} post={p} />)}
                                    {posts.length > 4 && <AdSlot id="lista-entre" className="blg-grid__full" />}
                                    {posts.slice(4).map((p) => <PostCard key={p.slug} post={p} />)}
                                </div>
                            )}
                            {data && data.pages > 1 && (
                                <nav className="blg-pager" aria-label="Páginas">
                                    {page > 1 && <button type="button" className="blg-btn" onClick={() => go({ pagina: String(page - 1) })}>Mais novos</button>}
                                    <span>Página {page} de {data.pages}</span>
                                    {page < data.pages && <button type="button" className="blg-btn" onClick={() => go({ pagina: String(page + 1) })}>Mais antigos</button>}
                                </nav>
                            )}
                        </main>
                        <aside className="blg-side">
                            <PopularPosts />
                            <AdSlot id="lateral-1" />
                            <BlogCta compact />
                            <div className="blg-side__sticky"><AdSlot id="lateral-2" /></div>
                        </aside>
                    </div>
                </div>
            </div>
        </AdsProvider>
    )
}
