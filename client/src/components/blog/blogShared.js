// Blog: categorias, datas e capas. As capas de verdade são imagens 1200×675 (16:9)
// enviadas com o artigo; sem imagem, o artigo usa esta capa desenhada.
export const CATEGORIES = {
    impostos: { label: 'DAS e impostos', color: '#FF8C1A' },
    limite: { label: 'Limite e faturamento', color: '#2F8CFF' },
    dinheiro: { label: 'Dinheiro do MEI', color: '#4CC417' },
    novidades: { label: 'Novidades', color: '#10B981' },
}
export const categoryOf = (key) => CATEGORIES[key] || { label: 'Blog', color: '#2F8CFF' }

const TZ = 'America/Sao_Paulo'
export const dateBR = (iso, long = false) => {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    return new Intl.DateTimeFormat('pt-BR', long
        ? { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }
        : { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(d).replace('.', '')
}

// Capa desenhada (SVG) quando o artigo não tem imagem: azul-marinho com as barras da marca
export function drawnCover(post) {
    const color = categoryOf(post.category).color
    let seed = 0
    for (const ch of String(post.slug || '')) seed = (seed * 31 + ch.charCodeAt(0)) % 997
    const a = 120 + (seed % 140)
    const b = 60 + (seed % 90)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675">
<rect width="1200" height="675" fill="#12284A"/>
<circle cx="${960 - a}" cy="${120 + b}" r="${300 + b}" fill="${color}" opacity=".16"/>
<circle cx="1080" cy="610" r="${160 + a / 2}" fill="#2F8CFF" opacity=".12"/>
<g transform="translate(${700 + (seed % 120)} ${300 + (seed % 60)})">
<rect x="0" y="150" width="70" height="110" rx="14" fill="#4CC417"/>
<rect x="95" y="80" width="70" height="180" rx="14" fill="#FF8C1A"/>
<rect x="190" y="0" width="70" height="260" rx="14" fill="#2F8CFF"/>
</g>
<rect x="90" y="470" width="${220 + (seed % 160)}" height="18" rx="9" fill="#fff" opacity=".22"/>
<rect x="90" y="510" width="${140 + (seed % 110)}" height="18" rx="9" fill="#fff" opacity=".14"/>
</svg>`
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
export const coverOf = (post) => post.cover || drawnCover(post)

export const SITE = 'https://www.eusempremei.com.br'
export const isBlogPath = (path) => path === '/blog' || path.startsWith('/blog/')

// Título, descrição e imagem da página (o servidor já manda prontos na primeira visita;
// aqui ficam certos também quando a pessoa navega dentro do blog)
export function setPageMeta({ title, description, image }) {
    if (title) document.title = title
    const put = (selector, attrName, attrValue, content) => {
        let el = document.head.querySelector(selector)
        if (!content) { el?.remove(); return }
        if (!el) {
            el = document.createElement('meta')
            el.setAttribute(attrName, attrValue)
            document.head.appendChild(el)
        }
        el.setAttribute('content', content)
    }
    put('meta[name="description"]', 'name', 'description', description)
    put('meta[property="og:title"]', 'property', 'og:title', title)
    put('meta[property="og:description"]', 'property', 'og:description', description)
    put('meta[property="og:image"]', 'property', 'og:image', image ? (image.startsWith('/') ? SITE + image : image) : '')
    // Google Discover: permite prévia grande (exige imagem >= 1200px)
    put('meta[name="robots"]', 'name', 'robots', 'max-image-preview:large')
}

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` })
export async function getJson(url, { admin = false } = {}) {
    const res = await fetch(url, admin ? { headers: auth() } : undefined)
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) throw Object.assign(new Error('resposta inesperada'), { status: res.status })
    return body
}
export { auth }
