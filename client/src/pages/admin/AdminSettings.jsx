import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, XCircle, AlertTriangle, MinusCircle, RotateCw, Info, ExternalLink } from 'lucide-react'
// AdminPages.css segue importado: as outras páginas do admin ainda usam as classes dele
import './AdminPages.css'
import './AdminSettings.css'

const STATES = {
    ok: { label: 'Configurado', icon: CheckCircle2 },
    missing: { label: 'Faltando', icon: XCircle },
    warn: { label: 'Atenção', icon: AlertTriangle },
    off: { label: 'Não usado', icon: MinusCircle },
}
const ENVS = {
    production: { label: 'Site no ar', note: 'Estes são os valores do site que os clientes usam.' },
    preview: { label: 'Prévia', note: 'Esta é uma prévia da Vercel, não o site no ar.' },
    development: { label: 'Computador local', note: 'Este é o site rodando no computador, não o site no ar.' },
}
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` })

/**
 * Contas que "pagaram" no modo de teste do Stripe. Depois da troca para o modo
 * real a assinatura delas não existe mais, e elas ficariam num plano pago de graça.
 */
function TestSubscriptions({ stripeMode }) {
    const [state, setState] = useState({ status: 'idle' })

    const check = useCallback(async () => {
        setState({ status: 'loading' })
        try {
            const res = await fetch('/api/admin/stripe/test-subscriptions', { headers: auth() })
            const body = await res.json().catch(() => null)
            if (!res.ok || !body || !Array.isArray(body.users)) throw new Error(body?.message || 'resposta inesperada')
            setState({ status: 'ready', ...body })
        } catch (err) {
            setState({ status: 'error', message: 'Não deu para conferir agora. Tente de novo em alguns segundos.' })
        }
    }, [])
    useEffect(() => { if (stripeMode === 'live') check() }, [stripeMode, check])

    const fix = async () => {
        const n = state.users.length
        if (!window.confirm(`Voltar ${n === 1 ? 'esta conta' : `estas ${n} contas`} para o plano Gratuito? Elas não pagaram de verdade.`)) return
        setState((s) => ({ ...s, status: 'fixing' }))
        try {
            const res = await fetch('/api/admin/stripe/test-subscriptions/fix', { method: 'POST', headers: auth() })
            const body = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(body.message)
            setState({ status: 'done', message: body.message })
        } catch (err) {
            setState((s) => ({ ...s, status: 'ready', error: err.message || 'Não deu para corrigir agora. Nada foi alterado.' }))
        }
    }

    let content
    if (stripeMode !== 'live') {
        content = <p>Quando a chave real do Stripe (<code>sk_live_</code>) estiver no site, aqui aparecem as contas que assinaram só no modo de teste, para você voltá-las ao Gratuito com um clique.</p>
    } else if (state.status === 'loading' || state.status === 'idle') {
        content = <p role="status">Conferindo as assinaturas no Stripe…</p>
    } else if (state.status === 'error') {
        content = <><p role="alert">{state.message}</p><button type="button" className="ast-btn" onClick={check}><RotateCw size={16} aria-hidden="true" />Tentar de novo</button></>
    } else if (state.status === 'done') {
        content = <p role="status"><strong>{state.message}</strong></p>
    } else if (state.users.length === 0) {
        content = <p>Nenhuma conta com assinatura do modo de teste. Tudo certo.{state.unchecked > 0 && ` (${state.unchecked} não deram para conferir agora; clique em "Conferir de novo" mais tarde.)`}</p>
    } else {
        content = (
            <>
                <p>Estas contas estão num plano pago, mas a assinatura delas não existe no Stripe real (foi feita no modo de teste). Ninguém está pagando por elas.</p>
                <ul className="ast-list">
                    {state.users.map((u) => <li key={u.id}><strong>{u.name}</strong> · {u.email} · {u.planName}</li>)}
                </ul>
                {state.error && <p role="alert" className="ast-error">{state.error}</p>}
                <button type="button" className="ast-btn ast-btn--primary" onClick={fix} disabled={state.status === 'fixing'}>
                    {state.status === 'fixing' ? 'Corrigindo…' : `Voltar ${state.users.length === 1 ? 'esta conta' : 'estas contas'} para o Gratuito`}
                </button>
            </>
        )
    }

    return (
        <section className="ast-card ast-testsubs" aria-labelledby="ast-testsubs">
            <h2 id="ast-testsubs">Assinaturas do modo de teste</h2>
            {content}
        </section>
    )
}

const isValid = (d) => d && Array.isArray(d.groups) && d.groups.every((g) => Array.isArray(g.items))

export default function AdminSettings() {
    const [data, setData] = useState(null)
    const [status, setStatus] = useState('loading')

    const load = useCallback(async () => {
        setStatus((s) => (s === 'ready' ? 'refreshing' : 'loading'))
        try {
            const res = await fetch('/api/admin/system-status', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })
            const body = await res.json().catch(() => null)
            if (!res.ok || !isValid(body)) throw new Error('resposta inesperada')
            setData(body)
            setStatus('ready')
        } catch (err) {
            console.error('Configurações:', err)
            setStatus((s) => (s === 'refreshing' ? 'ready' : 'error'))
        }
    }, [])
    useEffect(() => { load() }, [load])

    const head = (
        <header className="ast-head">
            <div>
                <h1>Configurações</h1>
                <p>Os serviços que o site usa e se cada um está pronto.</p>
            </div>
            {data && (
                <button type="button" className="ast-btn" onClick={load} disabled={status !== 'ready'}>
                    <RotateCw size={16} aria-hidden="true" className={status === 'refreshing' ? 'ast-spin' : ''} />Conferir de novo
                </button>
            )}
        </header>
    )

    if (status === 'loading' || (status === 'error' && !data)) {
        return (
            <div className="ast adm-light">
                {head}
                {status === 'loading' ? (
                    <div className="ast-state" role="status"><span className="ast-spinner" aria-hidden="true" />Conferindo os serviços…</div>
                ) : (
                    <div className="ast-state ast-state--error" role="alert">
                        <span className="ast-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
                        <h2>Não deu para conferir os serviços</h2>
                        <p>O servidor não respondeu direito. Tente de novo em alguns segundos.</p>
                        <button type="button" className="ast-btn ast-btn--primary" onClick={load}><RotateCw size={16} aria-hidden="true" />Tentar de novo</button>
                    </div>
                )}
            </div>
        )
    }

    const items = data.groups.flatMap((g) => g.items)
    const count = (st) => items.filter((i) => i.state === st).length
    const missing = count('missing')
    const warn = count('warn')
    const env = ENVS[data.environment] || ENVS.development

    return (
        <div className="ast adm-light" aria-busy={status === 'refreshing'}>
            {head}

            <section className={`ast-summary${missing ? ' is-bad' : warn ? ' is-warn' : ''}`} aria-live="polite">
                <span className="ast-env">{env.label}</span>
                <p className="ast-summary__title">
                    {missing === 0 && warn === 0 && 'Tudo configurado.'}
                    {missing > 0 && `${missing} ${missing === 1 ? 'serviço faltando' : 'serviços faltando'}`}
                    {missing > 0 && warn > 0 && ' e '}
                    {warn > 0 && `${warn} ${warn === 1 ? 'ponto' : 'pontos'} de atenção`}
                    {(missing > 0 || warn > 0) && '.'}
                </p>
                <p className="ast-summary__note">{env.note} {count('ok')} de {items.length} itens configurados.</p>
            </section>

            <div className="ast-groups">
                {data.groups.map((g) => (
                    <section key={g.key} className="ast-card" aria-labelledby={`ast-g-${g.key}`}>
                        <h2 id={`ast-g-${g.key}`}>{g.name}</h2>
                        <ul className="ast-items">
                            {g.items.map((it) => {
                                const st = STATES[it.state] || STATES.off
                                return (
                                    <li key={it.key} className={`ast-item ast-item--${it.state}`}>
                                        <span className="ast-item__icon" aria-hidden="true"><st.icon size={20} /></span>
                                        <div className="ast-item__body">
                                            <div className="ast-item__top">
                                                <h3>{it.name}</h3>
                                                <span className="ast-tag">{st.label}</span>
                                            </div>
                                            {it.note && <p>{it.note}</p>}
                                            {Array.isArray(it.vars) && it.vars.length > 0 && (
                                                <p className="ast-vars"><span className="ast-sr">Variáveis: </span>{it.vars.map((v) => <code key={v}>{v}</code>)}</p>
                                            )}
                                        </div>
                                    </li>
                                )
                            })}
                        </ul>
                    </section>
                ))}
            </div>

            <TestSubscriptions stripeMode={data.stripeMode} />

            <aside className="ast-help">
                <Info size={18} aria-hidden="true" />
                <div>
                    <p>
                        Os valores ficam nas variáveis da Vercel (Settings, Environment Variables) e nunca aparecem aqui nem nos registros.
                        Depois de mudar uma variável, faça um novo deploy para valer.
                    </p>
                    <p>
                        Limites dos planos, e-mail e lembretes do WhatsApp ficam em <Link to="/admin/funcionalidades">Funcionalidades</Link>.
                        {' '}<a href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer">Abrir a Vercel<ExternalLink size={14} aria-hidden="true" /></a>
                    </p>
                </div>
            </aside>
        </div>
    )
}
