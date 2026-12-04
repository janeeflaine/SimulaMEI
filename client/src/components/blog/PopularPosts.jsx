import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { TrendingUp } from 'lucide-react'
import { coverOf, getJson } from './blogShared'

const PERIOD_LABEL = { '7d': 'nesta semana', '30d': 'neste mês', '12m': 'neste ano', all: 'de todos os tempos' }

// Top 5 mais lidos. O período é escolhido pelo admin (Admin > Blog e anúncios).
export default function PopularPosts({ exclude }) {
    const [data, setData] = useState(null)
    useEffect(() => { getJson('/api/blog/popular').then(setData).catch(() => setData({ posts: [] })) }, [])
    const posts = (data?.posts || []).filter((p) => p.slug !== exclude).slice(0, 5)
    if (data && posts.length === 0) return null
    return (
        <section className="blg-pop" aria-labelledby="blg-pop-t">
            <h2 id="blg-pop-t"><TrendingUp size={18} aria-hidden="true" />Mais lidos {PERIOD_LABEL[data?.period] || ''}</h2>
            {!data ? <div className="blg-pop__skel" aria-hidden="true" /> : (
                <ol>
                    {posts.map((p, i) => (
                        <li key={p.slug}>
                            <Link to={`/blog/${p.slug}`}>
                                <span className="blg-pop__n" aria-hidden="true">{i + 1}</span>
                                <span className="blg-pop__t">{p.title}</span>
                                <img src={coverOf(p)} alt="" width="96" height="54" loading="lazy" />
                            </Link>
                        </li>
                    ))}
                </ol>
            )}
        </section>
    )
}
