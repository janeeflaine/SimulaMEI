import { createContext, useContext, useEffect, useState } from 'react'
import { getJson, isBlogPath } from './blogShared'
import { getConsentPreferences } from '../../utils/cookieConsent'

const Ctx = createContext({ client: null, slots: null, preview: false })
export const useAds = () => useContext(Ctx)

// Script do AdSense: carregado uma vez, só nas páginas do blog. Sem o aceite de cookies de
// publicidade, o Google mostra só anúncios não personalizados.
let scriptLoaded = false
export function loadAdsense(client) {
    if (scriptLoaded || !/^ca-pub-\d{16}$/.test(client || '')) return
    scriptLoaded = true
    const queue = (window.adsbygoogle = window.adsbygoogle || [])
    queue.requestNonPersonalizedAds = getConsentPreferences()?.ads ? 0 : 1
    const s = document.createElement('script')
    s.async = true
    s.crossOrigin = 'anonymous'
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}`
    document.head.appendChild(s)
}

// Busca uma vez a configuração dos espaços de anúncio do blog.
// ?anuncios=previa mostra os espaços vazios com o tamanho (só para conferir a posição).
export function AdsProvider({ children }) {
    const [state, setState] = useState({ client: null, slots: null, preview: false })
    useEffect(() => {
        const preview = new URLSearchParams(window.location.search).get('anuncios') === 'previa'
        getJson('/api/blog/ads')
            .then((b) => setState({ client: b.client || null, slots: b.slots || {}, preview }))
            .catch(() => setState({ client: null, slots: {}, preview }))
        // Anúncio só no blog: saindo do blog depois de o AdSense carregar, a página nova abre
        // do zero (sem o script), para nenhum anúncio aparecer na área logada
        return () => {
            if (scriptLoaded && !isBlogPath(window.location.pathname)) window.location.reload()
        }
    }, [])
    return <Ctx.Provider value={state}>{children}</Ctx.Provider>
}
