import { useEffect, useRef } from 'react'
import { useAds, loadAdsense } from './AdsContext'

// Tamanhos de cada espaço (o mesmo quadro do Admin > Blog e anúncios).
// A altura reservada evita que a página "pule" quando o anúncio chega.
export const SLOT_SIZES = {
    'blog-topo': { label: '728 × 90 no computador, 320 × 100 no celular', w: 728, h: 90, mh: 100 },
    'lista-entre': { label: 'Responsivo (in-feed) ou 336 × 280', w: 336, h: 280 },
    'artigo-meio': { label: 'Responsivo (in-article)', w: 336, h: 280 },
    'artigo-fim': { label: '336 × 280 ou 300 × 250', w: 336, h: 280 },
    'lateral-1': { label: '300 × 250', w: 300, h: 250 },
    'lateral-2': { label: '300 × 600 (fica parado ao rolar)', w: 300, h: 600 },
}

// Um espaço de anúncio. Sem nada configurado, não ocupa lugar (no modo prévia,
// mostra o tamanho reservado para o dono ver onde fica).
export default function AdSlot({ id, className = '' }) {
    const { client, slots, preview } = useAds()
    const cfg = slots?.[id]
    const insRef = useRef(null)
    const size = SLOT_SIZES[id]

    useEffect(() => {
        if (!cfg || cfg.type !== 'adsense' || !insRef.current) return
        loadAdsense(client)
        try { (window.adsbygoogle = window.adsbygoogle || []).push({}) } catch (_) { /* bloqueador de anúncio */ }
    }, [cfg, client])

    if (!cfg && !preview) return null
    const style = { '--ad-w': `${size.w}px`, '--ad-h': `${size.h}px`, '--ad-mh': `${size.mh || size.h}px` }
    return (
        <aside className={`blg-ad blg-ad--${id} ${className}`} style={style} aria-label="Anúncio">
            <span className="blg-ad__label">Anúncios</span>
            <div className="blg-ad__box">
                {!cfg && <span className="blg-ad__ph">Espaço de anúncio<br /><b>{size.label}</b></span>}
                {cfg?.type === 'adsense' && (
                    <ins ref={insRef} className="adsbygoogle" style={{ display: 'block' }}
                        data-ad-client={client} data-ad-slot={cfg.slot}
                        {...(cfg.format ? { 'data-ad-format': cfg.format } : {})}
                        {...(cfg.layout ? { 'data-ad-layout': cfg.layout } : {})}
                        {...(cfg.responsive ? { 'data-full-width-responsive': 'true' } : {})} />
                )}
                {cfg?.type === 'house' && (
                    <a href={cfg.href} className="blg-ad__house" rel={cfg.href.startsWith('/') ? undefined : 'sponsored noopener'}>
                        <img src={cfg.image} alt={cfg.alt} width={size.w} height={size.h} loading="lazy" />
                    </a>
                )}
            </div>
        </aside>
    )
}
