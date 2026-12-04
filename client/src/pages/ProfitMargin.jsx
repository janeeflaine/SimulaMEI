import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Package, Truck, Megaphone, CreditCard, Target, RotateCcw, Calculator, ArrowRight, Info, TrendingUp, TrendingDown } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import {
    SLIDER_MAX, MAX_MARKUP, MIN_MARKUP, MAX_MONEY, parseMoney, parsePercent, brl, pct, moneyText, percentText,
    compute, markupForMargin, markupForPrice, goalPlan, moneyError, feeError, lawLimit,
} from '../utils/margin'
import './ProfitMargin.css'

/**
 * Calculadora de margem de lucro (/calculadora-de-margem), pública.
 * Custo do produto + marcação → preço, lucro e margem. Marcação, margem e preço de venda
 * são ligados: mudar um recalcula os outros. Contas em utils/margin.js (com testes).
 */

const START = { cost: '20,00', markup: 50, ship: '', other: '', fee: '', goal: '3.000,00' }
const EQUIVALENTS = [25, 50, 100, 150, 200, 300]
const COLORS = { product: '#12284a', shipping: '#5b7ba6', other: '#a9b8cc', fees: '#f59e0b', margin: '#10b981' }
const thisYear = () => Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 4))
const thousand = (v) => `R$ ${(Number(v) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Campo de número ligado a um valor calculado. Enquanto a pessoa digita, vale o texto dela;
 * ao sair do campo, mostra de novo o valor calculado (formatado).
 */
function LinkedField({ id, label, value, format, onType, error, prefix, suffix, hint, disabled }) {
    const [draft, setDraft] = useState(null)
    const shown = draft ?? (value == null ? '' : format(value))
    return (
        <div className={`mrg-field${error ? ' has-error' : ''}`}>
            <label htmlFor={id}>{label}</label>
            <div className={`mrg-input${disabled ? ' is-disabled' : ''}`}>
                {prefix && <span className="mrg-input__unit" aria-hidden="true">{prefix}</span>}
                <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    enterKeyHint="done"
                    value={shown}
                    disabled={disabled}
                    placeholder={disabled ? '—' : ''}
                    aria-invalid={error ? 'true' : undefined}
                    aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
                    onFocus={(e) => { setDraft(shown); requestAnimationFrame(() => e.target.select()) }}
                    onChange={(e) => { setDraft(e.target.value); onType(e.target.value) }}
                    onBlur={() => { setDraft(null); onType(null) }}
                />
                {suffix && <span className="mrg-input__unit" aria-hidden="true">{suffix}</span>}
            </div>
            {error ? <p id={`${id}-err`} className="mrg-err" role="alert">{error}</p> : hint ? <p id={`${id}-hint`} className="mrg-hint">{hint}</p> : null}
        </div>
    )
}

/** Campo de texto comum (custo, frete, outros, taxas, meta) */
function TextField({ id, label, value, onChange, error, prefix, suffix, hint, icon: Icon, placeholder }) {
    return (
        <div className={`mrg-field${error ? ' has-error' : ''}`}>
            <label htmlFor={id}>{Icon && <Icon size={15} aria-hidden="true" />}{label}</label>
            <div className="mrg-input">
                {prefix && <span className="mrg-input__unit" aria-hidden="true">{prefix}</span>}
                <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    enterKeyHint="done"
                    value={value}
                    placeholder={placeholder}
                    aria-invalid={error ? 'true' : undefined}
                    aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
                    onFocus={(e) => requestAnimationFrame(() => e.target.select())}
                    onChange={(e) => onChange(e.target.value)}
                />
                {suffix && <span className="mrg-input__unit" aria-hidden="true">{suffix}</span>}
            </div>
            {error ? <p id={`${id}-err`} className="mrg-err" role="alert">{error}</p> : hint ? <p id={`${id}-hint`} className="mrg-hint">{hint}</p> : null}
        </div>
    )
}

/** Rosca "para onde vai cada real do preço" */
function Donut({ parts, center, sub, loss }) {
    const R = 42
    const C = 2 * Math.PI * R
    let offset = 0
    return (
        <svg className="mrg-donut" viewBox="0 0 100 100" role="img" aria-label={`${center} ${sub}`}>
            <circle cx="50" cy="50" r={R} fill="none" stroke="#e3e8ef" strokeWidth="12" />
            {parts.filter(p => p.value > 0).map((p) => {
                const len = (p.value / 100) * C
                const el = (
                    <circle key={p.key} cx="50" cy="50" r={R} fill="none" stroke={p.color} strokeWidth="12"
                        strokeDasharray={`${Math.max(0, len - 0.6)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 50 50)" />
                )
                offset += len
                return el
            })}
            <text x="50" y="49" textAnchor="middle" className={`mrg-donut__value${loss ? ' is-loss' : ''}`}>{center}</text>
            <text x="50" y="62" textAnchor="middle" className="mrg-donut__sub">{sub}</text>
        </svg>
    )
}

export default function ProfitMargin() {
    const { user } = useAuth()
    const [cost, setCost] = useState(START.cost)
    const [markup, setMarkup] = useState(START.markup)
    const [more, setMore] = useState(false)
    const [ship, setShip] = useState(START.ship)
    const [other, setOther] = useState(START.other)
    const [fee, setFee] = useState(START.fee)
    const [goal, setGoal] = useState(START.goal)
    const [linkErr, setLinkErr] = useState({ markup: '', margin: '', price: '' })
    const [limit, setLimit] = useState(() => ({ year: thisYear(), value: lawLimit(thisYear()) }))
    const [announce, setAnnounce] = useState('')
    const [dock, setDock] = useState(false)
    const coinsRef = useRef(null)
    const sliderRef = useRef(null)
    const lastCoin = useRef(0)
    const resultRef = useRef(null)
    const inputsRef = useRef(null)

    // Título e descrição da página (Google e compartilhamento)
    useEffect(() => {
        const title = document.title
        document.title = 'Calculadora de margem de lucro para MEI | EuSempreMEI'
        const desc = document.head.querySelector('meta[name="description"]')
        const oldDesc = desc?.getAttribute('content')
        desc?.setAttribute('content', 'Calcule grátis o preço de venda, o lucro por venda e a margem do seu produto, com frete e taxas da maquininha. Veja quantas vendas precisa por mês e se cabe no limite do MEI.')
        return () => { document.title = title; if (desc && oldDesc != null) desc.setAttribute('content', oldDesc) }
    }, [])

    // Limite do MEI do ano (o admin pode mudar); enquanto não responde, o da lei
    useEffect(() => {
        let alive = true
        fetch('/api/simulate/limits')
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                const v = Number(d?.current?.annualLimit)
                if (alive && v > 0) setLimit({ year: Number(d.current.year) || thisYear(), value: v })
            })
            .catch(() => {})
        return () => { alive = false }
    }, [])

    // ─── Números ───
    const costErr = moneyError(cost, { required: true, label: 'o custo do produto' })
    const shipErr = more ? moneyError(ship) : ''
    const otherErr = more ? moneyError(other) : ''
    const feeErr = more ? feeError(fee) : ''
    const val = (t, err) => (err || !String(t).trim() ? 0 : parseMoney(t))
    const costN = costErr ? null : parseMoney(cost)
    const shipN = more ? val(ship, shipErr) : 0
    const otherN = more ? val(other, otherErr) : 0
    const feeN = more && !feeErr && String(fee).trim() ? parsePercent(fee) : 0
    const ready = costN != null && costN + shipN + otherN > 0
    const r = useMemo(
        () => (ready ? compute({ cost: costN, shipping: shipN, other: otherN, feePct: feeN, markupPct: markup }) : null),
        [ready, costN, shipN, otherN, feeN, markup],
    )
    const goalErr = moneyError(goal)
    const goalN = goalErr || !String(goal).trim() ? 0 : parseMoney(goal)
    const plan = r && goalN > 0 ? goalPlan({ goal: goalN, profit: r.profit, price: r.price, annualLimit: limit.value }) : null

    // Leitor de tela: avisa o resultado depois que a pessoa para de mexer
    useEffect(() => {
        if (!r) { setAnnounce(''); return undefined }
        const t = setTimeout(() => setAnnounce(r.loss
            ? `Preço de venda ${brl(r.price)}. Prejuízo de ${brl(-r.profit)} por venda.`
            : `Preço de venda ${brl(r.price)}. Lucro de ${brl(r.profit)} por venda, margem de ${pct(r.marginPct)}.`), 700)
        return () => clearTimeout(t)
    }, [r])

    // ─── Moedinhas que sobem ao arrastar a barra ───
    const burst = useCallback((value) => {
        const box = coinsRef.current
        const slider = sliderRef.current
        if (!box || !slider || reducedMotion()) return
        const now = performance.now()
        if (now - lastCoin.current < 70 || box.childElementCount >= 14) return
        lastCoin.current = now
        const w = slider.getBoundingClientRect().width
        const thumb = 26
        const x = thumb / 2 + (w - thumb) * (Math.min(Math.max(value, 0), SLIDER_MAX) / SLIDER_MAX)
        const coin = document.createElement('span')
        coin.className = 'mrg-coin'
        coin.textContent = '💰'
        coin.setAttribute('aria-hidden', 'true')
        coin.style.left = `${x}px`
        coin.style.setProperty('--dx', `${Math.round(Math.random() * 56 - 28)}px`)
        coin.style.setProperty('--rot', `${Math.round(Math.random() * 50 - 25)}deg`)
        coin.style.setProperty('--dur', `${900 + Math.round(Math.random() * 500)}ms`)
        coin.style.setProperty('--size', `${18 + Math.round(Math.random() * 10)}px`)
        coin.addEventListener('animationend', () => coin.remove())
        box.appendChild(coin)
    }, [])

    // ─── Campos ligados ───
    const setErr = (k, msg) => setLinkErr(e => (e[k] === msg ? e : { ...e, [k]: msg }))
    const clearLinked = () => setLinkErr({ markup: '', margin: '', price: '' })

    const typeMarkup = (text) => {
        if (text === null) { setErr('markup', ''); return }
        const v = parsePercent(text)
        if (Number.isNaN(v)) { setErr('markup', String(text).trim() ? 'Use um número, como 50.' : 'Digite a marcação.'); return }
        if (v < 0) { setErr('markup', 'Use 0 ou mais. Para vender abaixo do custo, use o preço de venda.'); return }
        if (v > MAX_MARKUP) { setErr('markup', 'Use até 10.000%.'); return }
        setErr('markup', '')
        setMarkup(v)
    }
    const typeMargin = (text) => {
        if (text === null) { setErr('margin', ''); return }
        const v = parsePercent(text)
        if (Number.isNaN(v)) { setErr('margin', String(text).trim() ? 'Use um número, como 30.' : 'Digite a margem.'); return }
        const mk = markupForMargin(v, feeN)
        const top = 100 - feeN
        if (mk == null) { setErr('margin', feeN ? `Com ${pct(feeN)} de taxas, a margem precisa ser menor que ${pct(top)}.` : 'A margem precisa ser menor que 100%.'); return }
        if (mk < MIN_MARKUP) { setErr('margin', 'Margem baixa demais.'); return }
        setErr('margin', '')
        setMarkup(mk)
    }
    const typePrice = (text) => {
        if (text === null) { setErr('price', ''); return }
        if (!ready) { setErr('price', 'Digite o custo do produto primeiro.'); return }
        const raw = String(text).trim()
        const p = parseMoney(raw)
        if (!raw) { setErr('price', 'Digite o preço de venda.'); return }
        if (Number.isNaN(p)) { setErr('price', 'Use só números, como 1.234,56.'); return }
        if (p > MAX_MONEY) { setErr('price', 'Valor alto demais (até R$ 10 milhões).'); return }
        const mk = markupForPrice(p, r.totalCost)
        if (mk == null || mk > MAX_MARKUP) { setErr('price', 'Preço alto demais para esse custo.'); return }
        setErr('price', '')
        setMarkup(mk)
    }

    const restart = () => {
        setCost(START.cost); setMarkup(START.markup); setShip(START.ship); setOther(START.other)
        setFee(START.fee); setGoal(START.goal); setMore(false); clearLinked()
    }

    // ─── Celular: resumo preso embaixo enquanto o resultado está fora da tela ───
    useEffect(() => {
        const res = resultRef.current
        const inputs = inputsRef.current
        if (!res || !inputs || typeof IntersectionObserver === 'undefined') return undefined
        let resVisible = true
        let inputsVisible = false
        const update = () => setDock(!resVisible && inputsVisible)
        const a = new IntersectionObserver(([e]) => { resVisible = e.isIntersecting; update() }, { threshold: 0.15 })
        const b = new IntersectionObserver(([e]) => { inputsVisible = e.isIntersecting; update() })
        a.observe(res); b.observe(inputs)
        return () => { a.disconnect(); b.disconnect() }
    }, [])

    const sliderValue = Math.min(Math.max(Math.round(markup), 0), SLIDER_MAX)
    // Número grande do resultado: diminui a letra quando o valor é comprido (não quebra no meio)
    const bigValue = r ? brl(Math.abs(r.profit)) : 'R$ —'
    const bigClass = bigValue.length > 15 ? ' is-xlong' : bigValue.length > 11 ? ' is-long' : ''
    // Ritmo das vendas: por dia a partir de 30 no mês; por semana a partir de 5
    const pace = (n) => (n >= 30 ? `cerca de ${Math.round(n / 30).toLocaleString('pt-BR')} por dia` : n >= 5 ? `cerca de ${Math.round(n / 4.345).toLocaleString('pt-BR')} por semana` : 'no mês')
    const parts = r?.share ? [
        { key: 'margin', label: 'Lucro (margem)', color: COLORS.margin, value: Math.max(0, r.share.margin), money: Math.max(0, r.profit) },
        { key: 'product', label: 'Custo do produto', color: COLORS.product, value: r.share.product, money: costN },
        ...(more ? [
            { key: 'shipping', label: 'Frete ou entrega', color: COLORS.shipping, value: r.share.shipping, money: shipN },
            { key: 'other', label: 'Outros custos', color: COLORS.other, value: r.share.other, money: otherN },
            { key: 'fees', label: 'Taxas sobre a venda', color: COLORS.fees, value: r.share.fees, money: r.fees },
        ] : []),
    ] : []
    // No prejuízo os custos passam do preço: a rosca mostra só a divisão dos custos
    const costSum = parts.filter(p => p.key !== 'margin').reduce((s, p) => s + p.value, 0)
    const donutParts = r?.loss ? parts.filter(p => p.key !== 'margin').map(p => ({ ...p, value: (p.value / costSum) * 100 })) : parts

    return (
        <div className="margem">
            <div className="mrg-wrap">
                <header className="mrg-head">
                    <h1 className="mrg-title">Calculadora de margem de lucro</h1>
                    <p className="mrg-sub">Coloque quanto o produto custa, escolha a marcação e veja o preço de venda e quanto sobra de cada venda. Dá para incluir frete e a taxa da maquininha.</p>
                </header>

                <div className="mrg-grid">
                    <section ref={inputsRef} className="mrg-card mrg-inputs" aria-labelledby="mrg-in-t">
                        <div className="mrg-card__head">
                            <h2 id="mrg-in-t">Seus números</h2>
                            <button type="button" className="mrg-link" onClick={restart}><RotateCcw size={15} aria-hidden="true" />Recomeçar</button>
                        </div>

                        <TextField id="mrg-cost" label="Custo do produto (por unidade)" icon={Package} prefix="R$" value={cost} onChange={(v) => { setCost(v); clearLinked() }} error={costErr} placeholder="0,00" hint="Quanto você paga para comprar ou fazer uma unidade." />

                        <div className={`mrg-markup${linkErr.markup ? ' has-error' : ''}`}>
                            <div className="mrg-markup__top">
                                <span className="mrg-markup__label" id="mrg-markup-l">Marcação</span>
                                <span className="mrg-markup__tip">quanto você soma em cima do custo</span>
                            </div>
                            <div className="mrg-markup__row">
                                <div className="mrg-slider">
                                    <div ref={coinsRef} className="mrg-coins" aria-hidden="true" />
                                    <input
                                        ref={sliderRef}
                                        type="range"
                                        min="0"
                                        max={SLIDER_MAX}
                                        step="1"
                                        value={sliderValue}
                                        style={{ '--fill': `${(sliderValue / SLIDER_MAX) * 100}%` }}
                                        aria-labelledby="mrg-markup-l"
                                        aria-valuetext={pct(markup)}
                                        onChange={(e) => { const v = Number(e.target.value); setMarkup(v); setErr('markup', ''); burst(v) }}
                                    />
                                    <div className="mrg-slider__scale" aria-hidden="true"><span>0%</span><span>100%</span><span>200%</span><span>300%</span></div>
                                </div>
                                <LinkedField id="mrg-markup" label="Marcação em %" value={markup} format={percentText} onType={typeMarkup} error={linkErr.markup} suffix="%" />
                            </div>
                        </div>

                        <div className="mrg-pair">
                            <LinkedField id="mrg-margin" label="Margem que você quer" value={r?.marginPct ?? null} format={percentText} onType={typeMargin} error={linkErr.margin} suffix="%" disabled={!ready} />
                            <LinkedField id="mrg-price" label="Preço de venda" value={r ? r.price : null} format={moneyText} onType={typePrice} error={linkErr.price} prefix="R$" disabled={!ready} />
                        </div>
                        <p className="mrg-hint mrg-hint--block">Mude a marcação, a margem ou o preço: os outros dois acompanham.</p>

                        <button type="button" role="switch" aria-checked={more} className={`mrg-switch${more ? ' is-on' : ''}`} onClick={() => { setMore(!more); clearLinked() }}>
                            <span className="mrg-switch__track" aria-hidden="true"><span className="mrg-switch__dot" /></span>
                            <span><b>Incluir frete, outros custos e taxas</b><small>Entrega, embalagem, anúncios e a taxa da maquininha ou do marketplace.</small></span>
                        </button>

                        {more && (
                            <div className="mrg-more">
                                <TextField id="mrg-ship" label="Frete ou entrega" icon={Truck} prefix="R$" value={ship} onChange={(v) => { setShip(v); clearLinked() }} error={shipErr} placeholder="0,00" hint="Por unidade, se você paga." />
                                <TextField id="mrg-other" label="Outros custos" icon={Megaphone} prefix="R$" value={other} onChange={(v) => { setOther(v); clearLinked() }} error={otherErr} placeholder="0,00" hint="Embalagem, anúncios, comissão fixa." />
                                <TextField id="mrg-fee" label="Taxas sobre a venda" icon={CreditCard} suffix="%" value={fee} onChange={(v) => { setFee(v); clearLinked() }} error={feeErr} placeholder="0" hint="Maquininha (ex.: 3,5) ou marketplace." />
                            </div>
                        )}
                    </section>

                    <section ref={resultRef} className={`mrg-result${r?.loss ? ' is-loss' : ''}`} aria-labelledby="mrg-res-t">
                        <h2 id="mrg-res-t" className="mrg-result__label">{r?.loss ? 'Você perde por venda' : 'Você ganha por venda'}</h2>
                        <p className={`mrg-result__value${bigClass}`}>{bigValue}</p>
                        {r && (
                            <span className={`mrg-result__tag${r.loss ? ' is-loss' : ''}`}>
                                {r.loss ? <TrendingDown size={15} aria-hidden="true" /> : <TrendingUp size={15} aria-hidden="true" />}
                                {r.loss ? 'Prejuízo' : 'Lucro'}{r.marginPct != null ? ` de ${pct(r.marginPct)} do preço` : ''}
                            </span>
                        )}
                        <dl className="mrg-result__rows">
                            <div><dt>Preço de venda</dt><dd>{r ? brl(r.price) : '—'}</dd></div>
                            <div><dt>Custo total</dt><dd>{r ? brl(r.totalCost) : '—'}</dd></div>
                            {more && feeN > 0 && <div><dt>Taxas ({pct(feeN)})</dt><dd>{r ? brl(r.fees) : '—'}</dd></div>}
                            <div><dt>Marcação</dt><dd>{pct(markup)}</dd></div>
                            <div><dt>Margem</dt><dd>{r?.marginPct != null ? pct(r.marginPct) : '—'}</dd></div>
                        </dl>
                        <p className="mrg-result__sentence">
                            {!r ? 'Digite o custo do produto para ver o resultado.'
                                : r.loss ? `Vendendo por ${brl(r.price)}, cada venda tira ${brl(-r.profit)} do seu bolso. Aumente a marcação ou reduza os custos.`
                                    : `Com marcação de ${pct(markup)}, você vende por ${brl(r.price)} e fica com ${brl(r.profit)} de cada venda.`}
                        </p>
                    </section>
                </div>

                <div className="mrg-grid mrg-grid--two">
                    <section className="mrg-card" aria-labelledby="mrg-split-t">
                        <div className="mrg-card__head"><h2 id="mrg-split-t">Para onde vai o dinheiro de cada venda</h2></div>
                        {r?.share ? (
                            <div className="mrg-split">
                                <Donut parts={donutParts} center={pct(r.marginPct)} sub={r.loss ? 'prejuízo' : 'de margem'} loss={r.loss} />
                                <ul className="mrg-legend">
                                    {parts.map(p => (
                                        <li key={p.key} className={p.key === 'margin' && r.loss ? 'is-zero' : ''}>
                                            <span className="mrg-legend__dot" style={{ background: p.color }} aria-hidden="true" />
                                            <span className="mrg-legend__name">{p.label}</span>
                                            <span className="mrg-legend__money">{brl(p.money)}</span>
                                            <span className="mrg-legend__pct">{p.key === 'margin' && r.loss ? '0%' : pct(p.value)}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : <p className="mrg-empty">{ready ? 'Com preço zero não há o que dividir. Aumente a marcação.' : 'Digite o custo do produto para ver a divisão.'}</p>}
                        {r?.loss && <p className="mrg-note mrg-note--loss">Os custos passam do preço de venda em {brl(-r.profit)}.</p>}
                    </section>

                    <section className="mrg-card" aria-labelledby="mrg-goal-t">
                        <div className="mrg-card__head"><h2 id="mrg-goal-t">Meta do mês</h2></div>
                        <TextField id="mrg-goal" label="Quanto você quer lucrar por mês" icon={Target} prefix="R$" value={goal} onChange={setGoal} error={goalErr} placeholder="0,00" />
                        {plan ? (
                            <>
                                <dl className="mrg-facts">
                                    <div><dt>Vendas por mês</dt><dd>{plan.sales.toLocaleString('pt-BR')}</dd><small>{pace(plan.sales)}</small></div>
                                    <div><dt>Faturamento por mês</dt><dd>{brl(plan.monthlyRevenue)}</dd><small>{brl(plan.annualRevenue)} no ano</small></div>
                                </dl>
                                <div className="mrg-limit">
                                    <div className="mrg-limit__top">
                                        <span>Limite do MEI em {limit.year}: {thousand(limit.value)}</span>
                                        <b>{pct(plan.limitPct, plan.limitPct < 10 ? 1 : 0)}</b>
                                    </div>
                                    <div className="mrg-limit__bar" aria-hidden="true">
                                        <span className={plan.overLimit ? 'is-over' : plan.limitPct >= 80 ? 'is-near' : ''} style={{ width: `${Math.min(100, plan.limitPct)}%` }} />
                                    </div>
                                    <p className={`mrg-note${plan.overLimit ? ' mrg-note--loss' : plan.limitPct >= 80 ? ' mrg-note--warn' : ' mrg-note--ok'}`}>
                                        {plan.overLimit
                                            ? <>Esse ritmo passa do limite do MEI em {thousand(plan.annualRevenue - limit.value)} no ano. <Link to="/simular">Veja no Simulador o que acontece</Link>.</>
                                            : plan.limitPct >= 80
                                                ? <>Cabe no limite do MEI, mas perto do fim: sobram {thousand(limit.value - plan.annualRevenue)} no ano.</>
                                                : <>Cabe no limite do MEI, com folga de {thousand(limit.value - plan.annualRevenue)} no ano.</>}
                                    </p>
                                </div>
                            </>
                        ) : (
                            <p className="mrg-empty">{!r ? 'Digite o custo do produto para calcular a meta.' : r.profit <= 0.005 ? 'Com esse preço não sobra lucro por venda: aumente a marcação para ver a meta.' : 'Digite quanto quer lucrar por mês.'}</p>
                        )}
                    </section>
                </div>

                <section className="mrg-learn" aria-labelledby="mrg-learn-t">
                    <h2 id="mrg-learn-t">Margem e marcação não são a mesma coisa</h2>
                    <div className="mrg-learn__grid">
                        <div className="mrg-learn__text">
                            <p><b>Marcação</b> é quanto você soma em cima do custo. Produto de R$ 20 com marcação de 50% vai para R$ 30.</p>
                            <p className="mrg-formula">Preço = custo × (1 + marcação)</p>
                            <p><b>Margem</b> é quanto do preço fica com você. Nos mesmos R$ 30, sobram R$ 10: margem de 33,3%.</p>
                            <p className="mrg-formula">Margem = (preço − custos) ÷ preço</p>
                            <p>Por isso a margem é sempre menor que a marcação. Quem confunde as duas acha que ganha mais do que ganha.</p>
                            <p className="mrg-tip"><Info size={16} aria-hidden="true" /><span>O DAS é um valor fixo por mês. Para incluir nas contas, divida o DAS pelas vendas do mês e some em “Outros custos”. <Link to="/simular">Veja quanto é o seu DAS</Link>.</span></p>
                        </div>
                        <div className="mrg-equiv">
                        <p className="mrg-equiv__title" aria-hidden="true">Marcação e a margem que ela dá (sem taxas)</p>
                        <table className="mrg-table">
                            <caption className="mrg-sr">Marcação e a margem que ela dá (sem taxas)</caption>
                            <thead><tr><th scope="col">Marcação</th><th scope="col">Margem</th><th scope="col"><span className="mrg-sr">Testar</span></th></tr></thead>
                            <tbody>
                                {EQUIVALENTS.map(m => (
                                    <tr key={m} className={Math.abs(markup - m) < 0.005 && !feeN ? 'is-current' : ''}>
                                        <td>{m}%</td>
                                        <td>{pct((m / (100 + m)) * 100)}</td>
                                        <td><button type="button" className="mrg-use" onClick={() => { setMarkup(m); clearLinked(); inputsRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }) }} aria-label={`Usar marcação de ${m}%`}>Usar</button></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        </div>
                    </div>
                </section>

                <section className="mrg-cta" aria-labelledby="mrg-cta-t">
                    <div>
                        <h2 id="mrg-cta-t">{user ? 'Lance suas vendas e veja o lucro do mês' : 'Saiba o lucro de verdade, mês a mês'}</h2>
                        <p>{user ? 'No Extrato, cada venda e cada gasto entram no resultado do mês e no faturamento do MEI.' : 'No EuSempreMEI você anota vendas e gastos, acompanha o limite do MEI e recebe o aviso do DAS. O plano gratuito já faz isso.'}</p>
                    </div>
                    <Link to={user ? '/financas/extrato' : '/cadastro'} className="mrg-cta__btn">
                        {user ? <><Calculator size={17} aria-hidden="true" />Abrir o Extrato</> : <>Criar conta grátis<ArrowRight size={17} aria-hidden="true" /></>}
                    </Link>
                </section>
            </div>

            <div className={`mrg-dock${dock && r ? ' is-on' : ''}`} aria-hidden="true">
                <span>{r?.loss ? 'Prejuízo' : 'Lucro'} por venda <b>{r ? brl(Math.abs(r.profit)) : ''}</b></span>
                <span>Margem <b>{r?.marginPct != null ? pct(r.marginPct) : '—'}</b></span>
            </div>
            <p className="mrg-sr" aria-live="polite">{announce}</p>
        </div>
    )
}
