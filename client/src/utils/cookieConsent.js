/**
 * Gerenciador central de consentimento de cookies (LGPD, Meta Business Tools e Google Consent Mode v2).
 *
 * Categorias:
 * - essential: sempre ativo (autenticação, sessão, segurança antifraude, preferências básicas).
 * - analytics: Google Analytics (GA4) / métricas de uso (analytics_storage).
 * - ads: Meta Pixel e Google Ads / Tag Manager (ad_storage, ad_user_data, ad_personalization).
 *
 * Regras de conformidade:
 * 1. Google Consent Mode v2 é inicializado com todos os sinais não essenciais em 'denied' antes de qualquer tag.
 * 2. Scripts de terceiros (Meta Pixel, GA4, Google Ads, GTM) só são carregados após consentimento explícito.
 * 3. O usuário pode aceitar tudo, recusar não essenciais, ou personalizar por categoria, e alterar depois pelo rodapé.
 */

export const CONSENT_STORAGE_KEY = 'cookie-consent'
export const CONSENT_VERSION = 2

export const GA_MEASUREMENT_ID = String(import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim()
export const GOOGLE_ADS_ID = String(import.meta.env.VITE_GOOGLE_ADS_ID || '').trim()
export const GOOGLE_ADS_SUBSCRIBE_SEND_TO = String(import.meta.env.VITE_GOOGLE_ADS_SUBSCRIBE_SEND_TO || '').trim()
export const GTM_ID = String(import.meta.env.VITE_GTM_ID || '').trim()

export const gaConfigured = /^G-[A-Z0-9]+$/i.test(GA_MEASUREMENT_ID)
export const googleAdsConfigured = /^AW-[A-Z0-9]+$/i.test(GOOGLE_ADS_ID)
export const gtmConfigured = /^GTM-[A-Z0-9]+$/i.test(GTM_ID)

const listeners = new Set()
let googleDefaultInitialized = false
let gtagScriptLoaded = false
let gtmScriptLoaded = false

function ensureGtagStub() {
    if (typeof window === 'undefined') return
    window.dataLayer = window.dataLayer || []
    if (typeof window.gtag !== 'function') {
        window.gtag = function gtag() {
            window.dataLayer.push(arguments)
        }
    }
}

/**
 * Inicializa o Google Consent Mode v2 em estado padrão 'denied' para tags não essenciais.
 * Deve rodar o quanto antes (antes de qualquer script do Google).
 */
export function initGoogleConsentDefault() {
    if (googleDefaultInitialized || typeof window === 'undefined') return
    googleDefaultInitialized = true
    ensureGtagStub()

    const saved = getConsentPreferences()
    const analyticsState = saved?.analytics ? 'granted' : 'denied'
    const adsState = saved?.ads ? 'granted' : 'denied'

    window.gtag('consent', 'default', {
        ad_storage: adsState,
        ad_user_data: adsState,
        ad_personalization: adsState,
        analytics_storage: analyticsState,
        functionality_storage: 'granted',
        security_storage: 'granted',
        wait_for_update: 500,
    })
}

function updateGoogleConsent(prefs) {
    if (typeof window === 'undefined') return
    initGoogleConsentDefault()
    const analyticsState = prefs.analytics ? 'granted' : 'denied'
    const adsState = prefs.ads ? 'granted' : 'denied'

    window.gtag('consent', 'update', {
        ad_storage: adsState,
        ad_user_data: adsState,
        ad_personalization: adsState,
        analytics_storage: analyticsState,
    })
}

function loadGoogleScripts(prefs) {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    initGoogleConsentDefault()

    // Carrega gtag.js apenas se houver ID configurado e consentimento correspondente
    const primaryGtagId = (prefs.analytics && gaConfigured)
        ? GA_MEASUREMENT_ID
        : (prefs.ads && googleAdsConfigured ? GOOGLE_ADS_ID : null)

    if (primaryGtagId && !gtagScriptLoaded) {
        gtagScriptLoaded = true
        const script = document.createElement('script')
        script.async = true
        script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(primaryGtagId)}`
        document.head.appendChild(script)
        window.gtag('js', new Date())
    }

    if (prefs.analytics && gaConfigured) {
        window.gtag('config', GA_MEASUREMENT_ID, { anonymize_ip: true })
    }
    if (prefs.ads && googleAdsConfigured) {
        window.gtag('config', GOOGLE_ADS_ID)
    }

    // Carrega GTM se configurado e houver ao menos um consentimento não essencial
    if (gtmConfigured && (prefs.analytics || prefs.ads) && !gtmScriptLoaded) {
        gtmScriptLoaded = true
        window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' })
        const gtmScript = document.createElement('script')
        gtmScript.async = true
        gtmScript.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`
        document.head.appendChild(gtmScript)
    }
}

/**
 * Lê as preferências salvas no navegador.
 * Retorna `{ essential: true, analytics: boolean, ads: boolean, v: number, at: string }` ou `null` se ainda não escolheu.
 * Também migra o formato legado (v: 1, que só tinha `{ ads }`).
 */
export function getConsentPreferences() {
    if (typeof window === 'undefined') return null
    try {
        const raw = localStorage.getItem(CONSENT_STORAGE_KEY)
        if (!raw) return null
        const saved = JSON.parse(raw)
        if (!saved || typeof saved !== 'object') return null

        if (saved.v === CONSENT_VERSION && typeof saved.analytics === 'boolean' && typeof saved.ads === 'boolean') {
            return {
                essential: true,
                analytics: saved.analytics,
                ads: saved.ads,
                v: saved.v,
                at: saved.at || null,
            }
        }

        // Migração suave do formato v1 (apenas ads)
        if (saved.v === 1 && typeof saved.ads === 'boolean') {
            return {
                essential: true,
                analytics: saved.ads,
                ads: saved.ads,
                v: CONSENT_VERSION,
                at: saved.at || null,
            }
        }
    } catch {
        /* localStorage indisponível ou JSON inválido */
    }
    return null
}

function expireCookie(name) {
    if (typeof document === 'undefined') return
    const host = window.location.hostname
    const parts = host.split('.')
    const domains = ['', host]
    if (parts.length >= 2) {
        domains.push(`.${parts.slice(-2).join('.')}`)
    }
    for (const domain of domains) {
        const domainAttr = domain ? `; domain=${domain}` : ''
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}`
    }
}

function clearNonEssentialCookies(prefs) {
    if (typeof document === 'undefined') return
    const cookieNames = document.cookie
        .split(';')
        .map(c => c.trim().split('=')[0])
        .filter(Boolean)

    if (!prefs.analytics) {
        for (const name of cookieNames) {
            if (name === '_ga' || name.startsWith('_ga_') || name === '_gid' || name.startsWith('_gat')) {
                expireCookie(name)
            }
        }
    }

    if (!prefs.ads) {
        for (const name of cookieNames) {
            if (name === '_fbp' || name === '_fbc' || name === '_gcl_au') {
                expireCookie(name)
            }
        }
    }
}

/**
 * Salva as preferências de consentimento e aplica imediatamente ao Google Consent Mode e scripts.
 */
export function saveConsentPreferences({ analytics = false, ads = false } = {}) {
    const prefs = {
        v: CONSENT_VERSION,
        essential: true,
        analytics: !!analytics,
        ads: !!ads,
        at: new Date().toISOString(),
    }

    try {
        localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(prefs))
    } catch {
        /* localStorage indisponível */
    }

    updateGoogleConsent(prefs)
    clearNonEssentialCookies(prefs)
    if (prefs.analytics || prefs.ads) {
        loadGoogleScripts(prefs)
    }

    listeners.forEach(fn => fn(prefs))
    return prefs
}

/**
 * Inicializa Consent Mode e carrega scripts do Google se o visitante já tiver consentido em visita anterior.
 */
export function startConsentServicesIfAllowed() {
    initGoogleConsentDefault()
    const prefs = getConsentPreferences()
    if (prefs && (prefs.analytics || prefs.ads)) {
        updateGoogleConsent(prefs)
        loadGoogleScripts(prefs)
    }
}

/** Reabre o aviso/painel de cookies (acionado pelo botão "Cookies" no rodapé). */
export function reopenConsentBanner() {
    listeners.forEach(fn => fn(null))
}

export function onConsentPreferencesChange(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
}

/** Envia page_view ao GA4 quando analytics estiver autorizado e GA4 estiver configurado. */
export function trackGooglePageView(path) {
    const prefs = getConsentPreferences()
    if (!prefs?.analytics || !gaConfigured || typeof window === 'undefined' || typeof window.gtag !== 'function') return
    window.gtag('event', 'page_view', { page_path: path })
}

/**
 * Envia conversão do Google Ads somente quando o usuário aceitou cookies de publicidade.
 * @param {string} sendTo - Código no formato 'AW-XXXXXXXXXX/YYYYYYYYYYYY'
 * @param {{ value?: number, currency?: string, transactionId?: string }} [options]
 */
export function trackGoogleAdsConversion(sendTo, { value = 1.0, currency = 'BRL', transactionId } = {}) {
    if (!sendTo || !googleAdsConfigured || typeof window === 'undefined' || typeof window.gtag !== 'function') return
    const prefs = getConsentPreferences()
    if (!prefs?.ads) return

    const payload = {
        send_to: sendTo,
        value: Number.isFinite(Number(value)) ? Number(value) : 1.0,
        currency,
    }
    if (transactionId) {
        payload.transaction_id = String(transactionId)
    }
    window.gtag('event', 'conversion', payload)
}
