import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Cookie, SlidersHorizontal, ShieldCheck } from 'lucide-react'
import {
    getConsentPreferences,
    saveConsentPreferences,
    onConsentPreferencesChange,
    startConsentServicesIfAllowed,
    trackGooglePageView,
} from '../utils/cookieConsent'
import { pixelConfigured, startPixelIfAllowed, track } from '../utils/metaPixel'
import './CookieConsent.css'

/**
 * Aviso e gerenciador de consentimento de cookies (LGPD, Meta e Google Consent Mode v2).
 *
 * - Exibe na primeira visita (exceto rotas /admin) para escolha clara sobre cookies
 *   essenciais, de análise (Google) e de publicidade/medição (Meta e Google).
 * - "Recusar" e "Aceitar todos" têm o mesmo peso visual; nada não essencial carrega antes do aceite.
 * - Pode ser reaberto a qualquer momento pelo botão "Cookies" no rodapé.
 */
export default function CookieConsent() {
    const location = useLocation()
    const [prefs, setPrefs] = useState(() => getConsentPreferences())
    const [customizing, setCustomizing] = useState(false)
    const [analyticsDraft, setAnalyticsDraft] = useState(false)
    const [adsDraft, setAdsDraft] = useState(false)
    const admin = location.pathname.startsWith('/admin')

    useEffect(() => {
        startConsentServicesIfAllowed()
        if (pixelConfigured) startPixelIfAllowed()

        return onConsentPreferencesChange(nextPrefs => {
            if (nextPrefs === null) {
                const current = getConsentPreferences()
                setAnalyticsDraft(!!current?.analytics)
                setAdsDraft(!!current?.ads)
                setCustomizing(true)
                setPrefs(null)
                return
            }
            setCustomizing(false)
            setPrefs(nextPrefs)
        })
    }, [])

    // Registra visualização de página apenas quando houver consentimento para a respectiva categoria
    useEffect(() => {
        if (admin || !prefs) return
        if (prefs.ads && pixelConfigured) {
            track('PageView')
        }
        if (prefs.analytics) {
            trackGooglePageView(location.pathname + location.search)
        }
    }, [location.pathname, location.search, prefs, admin])

    if (admin || prefs) return null

    function handleAcceptAll() {
        saveConsentPreferences({ analytics: true, ads: true })
    }

    function handleRejectNonEssential() {
        saveConsentPreferences({ analytics: false, ads: false })
    }

    function handleSaveCustom() {
        saveConsentPreferences({ analytics: analyticsDraft, ads: adsDraft })
    }

    return (
        <section
            className="ckc"
            role="region"
            aria-label="Aviso e preferências de cookies"
        >
            <div className={`ckc__box ${customizing ? 'ckc__box--expanded' : ''}`}>
                <div className="ckc__main">
                    <Cookie size={22} aria-hidden="true" className="ckc__icon" />
                    <div className="ckc__body">
                        <p className="ckc__title">Sua privacidade e uso de cookies</p>
                        <p className="ckc__text">
                            Usamos armazenamento essencial no navegador para manter sua conta segura e funcionando.
                            Com a sua permissão, também usamos cookies de análise (Google) e de publicidade (Meta e Google)
                            para melhorar o site e medir nossos anúncios. Você pode aceitar todos, recusar os não essenciais
                            ou personalizar sua escolha.{' '}
                            <Link to="/politica-de-privacidade#cookies">Política de Privacidade</Link>
                        </p>
                    </div>
                    <div className="ckc__actions">
                        <button
                            type="button"
                            className="ckc__btn ckc__btn--ghost"
                            onClick={() => setCustomizing(v => !v)}
                            aria-expanded={customizing}
                        >
                            <SlidersHorizontal size={15} aria-hidden="true" />
                            <span>{customizing ? 'Ocultar opções' : 'Personalizar'}</span>
                        </button>
                        <button
                            type="button"
                            className="ckc__btn"
                            onClick={handleRejectNonEssential}
                        >
                            Recusar
                        </button>
                        <button
                            type="button"
                            className="ckc__btn ckc__btn--primary"
                            onClick={handleAcceptAll}
                        >
                            Aceitar todos
                        </button>
                    </div>
                </div>

                {customizing && (
                    <div className="ckc__prefs" role="group" aria-label="Categorias de cookies">
                        <div className="ckc__pref-item ckc__pref-item--locked">
                            <div className="ckc__pref-info">
                                <span className="ckc__pref-name">
                                    <ShieldCheck size={16} aria-hidden="true" />
                                    Cookies e armazenamento essenciais
                                </span>
                                <span className="ckc__pref-desc">
                                    Necessários para autenticação, sessão, segurança antifraude e funcionamento do simulador e painel. Sempre ativos.
                                </span>
                            </div>
                            <span className="ckc__badge">Sempre ativo</span>
                        </div>

                        <label className="ckc__pref-item">
                            <div className="ckc__pref-info">
                                <span className="ckc__pref-name">Análise e desempenho (Google)</span>
                                <span className="ckc__pref-desc">
                                    Ajudam a entender como o site é usado para melhorarmos a experiência e os recursos.
                                </span>
                            </div>
                            <input
                                type="checkbox"
                                className="ckc__toggle"
                                checked={analyticsDraft}
                                onChange={e => setAnalyticsDraft(e.target.checked)}
                            />
                        </label>

                        <label className="ckc__pref-item">
                            <div className="ckc__pref-info">
                                <span className="ckc__pref-name">Publicidade e medição (Meta e Google)</span>
                                <span className="ckc__pref-desc">
                                    Permitem medir campanhas no Facebook, Instagram e Google sem enviar dados pessoais como nome ou e-mail, e anúncios personalizados no blog. Sem este aceite, o blog mostra só anúncios não personalizados.
                                </span>
                            </div>
                            <input
                                type="checkbox"
                                className="ckc__toggle"
                                checked={adsDraft}
                                onChange={e => setAdsDraft(e.target.checked)}
                            />
                        </label>

                        <div className="ckc__prefs-footer">
                            <button
                                type="button"
                                className="ckc__btn ckc__btn--primary"
                                onClick={handleSaveCustom}
                            >
                                Salvar preferências
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </section>
    )
}
