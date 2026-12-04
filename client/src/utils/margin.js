/**
 * Calculadora de margem de lucro (/calculadora-de-margem): as contas, sem tela.
 *
 * Custo total = produto + frete + outros custos (por unidade)
 * Preço de venda = custo total × (1 + marcação)
 * Taxas = preço × % de taxas (maquininha, marketplace)
 * Lucro = preço − custo total − taxas
 * Margem = lucro ÷ preço
 *
 * Testes: `node --test client/src/utils/margin.test.js`
 */

export const SLIDER_MAX = 300 // a barra vai até 300% de marcação; o campo aceita mais
export const MAX_MONEY = 10000000 // R$ 10 milhões por unidade
export const MAX_MARKUP = 10000 // 10.000%
export const MIN_MARKUP = -100 // preço zero
export const MAX_FEE = 99

// Limite do MEI pela LC 238/2026 (usado enquanto o servidor não responde)
const LAW = { 2026: 81000, 2027: 110000, 2028: 140000 }
export const lawLimit = (year) => (year >= 2028 ? LAW[2028] : year === 2027 ? LAW[2027] : LAW[2026])

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** "1.234,56", "1234,5", "1234.50", "R$ 20" → número. Vazio ou texto ruim → NaN. Sem negativos. */
export function parseMoney(text) {
    let s = String(text ?? '').replace(/R\$|\s/g, '')
    if (!s) return NaN
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
    if (!/^\d+(\.\d+)?$/.test(s)) return NaN
    return Number(s)
}

/** "54", "54,5", "-10", "33.3%" → número. Vazio ou texto ruim → NaN. */
export function parsePercent(text) {
    let s = String(text ?? '').replace(/%|\s/g, '')
    if (!s) return NaN
    s = s.replace(',', '.')
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN
    return Number(s)
}

export const brl = (n) => num(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** 33,3% / 50% / -12,5% (uma casa; sem ",0") */
export function pct(n, digits = 1) {
    const v = Number(num(n).toFixed(digits))
    return `${(Object.is(v, -0) ? 0 : v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: digits })}%`
}

/** Valor para mostrar num campo de dinheiro: "1.234,56" */
export const moneyText = (n) => num(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Valor para mostrar num campo de porcentagem: "66,67" / "50" */
export function percentText(n) {
    const v = Number(num(n).toFixed(2))
    return (Object.is(v, -0) ? 0 : v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2, useGrouping: false })
}

/** Todas as contas a partir do custo e da marcação. */
export function compute({ cost, shipping = 0, other = 0, feePct = 0, markupPct }) {
    const product = num(cost)
    const ship = num(shipping)
    const extra = num(other)
    const fee = num(feePct)
    const totalCost = product + ship + extra
    const price = totalCost * (1 + num(markupPct) / 100)
    const fees = price * fee / 100
    const profit = price - totalCost - fees
    const marginPct = price > 0 ? (profit / price) * 100 : null
    // Para onde vai cada real do preço (em % do preço). No prejuízo os custos passam de 100%.
    const share = price > 0
        ? { product: product / price * 100, shipping: ship / price * 100, other: extra / price * 100, fees: fee, margin: marginPct }
        : null
    return { totalCost, price, fees, profit, marginPct, share, loss: profit < -0.005 }
}

/**
 * Marcação para chegar a uma margem (já contando as taxas sobre a venda).
 * Preço = custo ÷ (1 − margem − taxas). null quando margem + taxas chega a 100% (impossível)
 * ou quando a marcação passaria de 10.000%.
 */
export function markupForMargin(marginPct, feePct = 0) {
    const d = 1 - num(marginPct) / 100 - num(feePct) / 100
    if (!(d > 1e-6)) return null
    const markup = (1 / d - 1) * 100
    return markup > MAX_MARKUP ? null : markup
}

/** Marcação para um preço de venda. null sem custo. */
export function markupForPrice(price, totalCost) {
    if (!(totalCost > 0) || !(price >= 0)) return null
    return (price / totalCost - 1) * 100
}

/** Vendas por mês para chegar a um lucro. null se não há lucro por venda. */
export function salesForGoal(goal, profit) {
    if (!(goal > 0) || !(profit > 0)) return null
    return Math.max(1, Math.ceil(goal / profit - 1e-9))
}

/** Meta do mês: vendas, faturamento no mês e no ano, e quanto do limite do MEI isso usa. */
export function goalPlan({ goal, profit, price, annualLimit }) {
    const sales = salesForGoal(goal, profit)
    if (!sales) return null
    const monthlyRevenue = sales * num(price)
    const annualRevenue = monthlyRevenue * 12
    const limit = num(annualLimit)
    const limitPct = limit > 0 ? annualRevenue / limit * 100 : null
    return { sales, monthlyRevenue, annualRevenue, limitPct, overLimit: limit > 0 && annualRevenue > limit }
}

/** Erros de cada campo (texto para a tela, ou ''). */
export function moneyError(text, { required = false, label = 'o valor' } = {}) {
    const raw = String(text ?? '').trim()
    if (!raw) return required ? `Digite ${label}.` : ''
    const v = parseMoney(raw)
    if (Number.isNaN(v)) return 'Use só números, como 1.234,56.'
    if (v > MAX_MONEY) return 'Valor alto demais (até R$ 10 milhões).'
    return ''
}

export function feeError(text) {
    const raw = String(text ?? '').trim()
    if (!raw) return ''
    const v = parsePercent(raw)
    if (Number.isNaN(v) || v < 0) return 'Use um número, como 3,5.'
    if (v > MAX_FEE) return 'As taxas precisam ser menores que 100%.'
    return ''
}
