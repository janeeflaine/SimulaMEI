/**
 * Pixel da Meta, só com o aceite explícito da pessoa para cookies de Publicidade (LGPD, art. 7º, I).
 *
 * Integrado ao gerenciador unificado `cookieConsent.js`:
 * - O script da Meta só é baixado depois que `ads: true` for aceito.
 * - Se `VITE_META_PIXEL_ID` não estiver configurado, nenhum script da Meta é carregado,
 *   mas o aviso de cookies continua funcionando normalmente para cookies essenciais e Google.
 * - Eventos: PageView (cada página), CompleteRegistration (conta criada), StartTrial
 *   (conta criada já no teste grátis) e Subscribe (assinatura confirmada). Nenhum dado
 *   pessoal é enviado nos eventos (nada de e-mail, nome ou telefone).
 */

import {
    getConsentPreferences,
    saveConsentPreferences,
    reopenConsentBanner,
    onConsentPreferencesChange,
} from './cookieConsent'

export const PIXEL_ID = String(import.meta.env.VITE_META_PIXEL_ID || '').trim()
export const pixelConfigured = /^\d{5,20}$/.test(PIXEL_ID)

/** 'granted' | 'denied' | null (ainda não escolheu) */
export function getConsent() {
    if (!pixelConfigured) return 'denied'
    const prefs = getConsentPreferences()
    if (!prefs) return null
    return prefs.ads ? 'granted' : 'denied'
}

export function setConsent(granted) {
    const current = getConsentPreferences()
    saveConsentPreferences({
        analytics: current ? current.analytics : !!granted,
        ads: !!granted,
    })
    applyPixelConsent(!!granted)
}

function applyPixelConsent(granted) {
    if (!pixelConfigured) return
    if (granted) loadPixel()
    else if (typeof window !== 'undefined' && window.fbq) {
        window.fbq('consent', 'revoke')
    }
}

// Mantém o Pixel da Meta sempre sincronizado com qualquer alteração no gerenciador central
onConsentPreferencesChange(prefs => {
    if (prefs) applyPixelConsent(prefs.ads)
})

/** Pede para o aviso de cookies abrir de novo (link "Cookies" do rodapé) */
export function reopenConsent() {
    reopenConsentBanner()
}

export function onConsentChange(fn) {
    return onConsentPreferencesChange(prefs => {
        if (!prefs) {
            fn(null)
            return
        }
        applyPixelConsent(prefs.ads)
        fn(prefs.ads ? 'granted' : 'denied')
    })
}

let loaded = false
function loadPixel() {
    if (!pixelConfigured || typeof window === 'undefined') return
    if (loaded) { window.fbq?.('consent', 'grant'); return }
    loaded = true
    /* eslint-disable */
    !function (f, b, e, v, n, t, s) {
        if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) }
        if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []
        t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s)
    }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js')
    /* eslint-enable */
    window.fbq('consent', 'grant')
    window.fbq('init', PIXEL_ID)
}

/** Começa o Pixel se a pessoa já aceitou numa visita anterior */
export function startPixelIfAllowed() {
    if (getConsent() === 'granted') loadPixel()
}

/** Evento padrão da Meta; não faz nada sem o aceite */
export function track(event, params) {
    if (getConsent() !== 'granted') return
    loadPixel()
    try { params ? window.fbq('track', event, params) : window.fbq('track', event) } catch { /* bloqueador de anúncios */ }
}
