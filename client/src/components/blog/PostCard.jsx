import { Link } from 'react-router-dom'
import { categoryOf, coverOf, dateBR } from './blogShared'

export default function PostCard({ post, size = 'md', headingLevel = 3 }) {
    const cat = categoryOf(post.category)
    const H = `h${headingLevel}`
    return (
        <article className={`blg-card blg-card--${size}`}>
            <Link to={`/blog/${post.slug}`} className="blg-card__link">
                <span className="blg-card__img"><img src={coverOf(post)} alt="" width="1200" height="675" loading={size === 'lg' ? 'eager' : 'lazy'} /></span>
                <span className="blg-card__body">
                    <span className="blg-cat" style={{ '--cat': cat.color }}>{cat.label}</span>
                    <H className="blg-card__title">{post.title}</H>
                    {size !== 'sm' && post.lead && <p className="blg-card__lead">{post.lead}</p>}
                    <span className="blg-meta"><time dateTime={post.publishedAt}>{dateBR(post.publishedAt)}</time><span>{post.readMinutes} min de leitura</span></span>
                </span>
            </Link>
        </article>
    )
}
