// Calculadora de margem: `node --test client/src/utils/margin.test.js` (sem dependências)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    parseMoney, parsePercent, brl, pct, moneyText, percentText, compute, markupForMargin, markupForPrice,
    salesForGoal, goalPlan, moneyError, feeError, lawLimit,
} from './margin.js'

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`)
const cents = (n) => Math.round(n * 100) / 100

test('lê dinheiro do jeito brasileiro', () => {
    assert.equal(parseMoney('10,25'), 10.25)
    assert.equal(parseMoney('1.234,56'), 1234.56)
    assert.equal(parseMoney('R$ 1.234,56'), 1234.56)
    assert.equal(parseMoney('1.234'), 1234)
    assert.equal(parseMoney('1234.5'), 1234.5)
    assert.equal(parseMoney(' 20 '), 20)
    assert.ok(Number.isNaN(parseMoney('')))
    assert.ok(Number.isNaN(parseMoney('abc')))
    assert.ok(Number.isNaN(parseMoney('-5')))
    assert.ok(Number.isNaN(parseMoney('1,2,3')))
})

test('lê porcentagem', () => {
    assert.equal(parsePercent('54'), 54)
    assert.equal(parsePercent('33,3'), 33.3)
    assert.equal(parsePercent('33.3%'), 33.3)
    assert.equal(parsePercent('-10'), -10)
    assert.ok(Number.isNaN(parsePercent('')))
    assert.ok(Number.isNaN(parsePercent('dez')))
})

test('mostra valores em reais e porcentagem', () => {
    assert.equal(brl(15.79).replace(/\s/g, ' '), 'R$ 15,79')
    assert.equal(pct(35.0633), '35,1%')
    assert.equal(pct(50), '50%')
    assert.equal(pct(-0.01), '0%')
    assert.equal(moneyText(1234.5), '1.234,50')
    assert.equal(percentText(66.6666), '66,67')
    assert.equal(percentText(1500), '1500')
})

test('mesmo exemplo da Shopify: custo 10,25 e marcação 54%', () => {
    const r = compute({ cost: 10.25, markupPct: 54 })
    assert.equal(cents(r.price), 15.79)
    assert.equal(cents(r.profit), 5.54)
    assert.equal(pct(r.marginPct), '35,1%')
    assert.equal(pct(r.share.product), '64,9%')
    assert.equal(r.loss, false)
})

test('frete, outros custos e taxas entram nas contas', () => {
    // custo 20 + frete 5 + outros 5 = 30; marcação 100% → preço 60; taxas 5% = 3; lucro 27
    const r = compute({ cost: 20, shipping: 5, other: 5, feePct: 5, markupPct: 100 })
    assert.equal(r.totalCost, 30)
    assert.equal(r.price, 60)
    near(r.fees, 3)
    near(r.profit, 27)
    near(r.marginPct, 45)
    const s = r.share
    near(s.product + s.shipping + s.other + s.fees + s.margin, 100)
})

test('marcação zero com taxa dá prejuízo; custo zero não divide por zero', () => {
    const r = compute({ cost: 10, feePct: 4, markupPct: 0 })
    assert.equal(r.loss, true)
    near(r.profit, -0.4)
    const z = compute({ cost: 0, markupPct: 50 })
    assert.equal(z.price, 0)
    assert.equal(z.marginPct, null)
    assert.equal(z.share, null)
})

test('margem desejada → marcação (com e sem taxas) e volta igual', () => {
    near(markupForMargin(50), 100)
    near(markupForMargin(33.333333333333336), 50)
    const m = markupForMargin(40, 5) // preço = custo ÷ 0,55
    const r = compute({ cost: 10, feePct: 5, markupPct: m })
    near(r.marginPct, 40, 1e-9)
    assert.equal(markupForMargin(100), null)
    assert.equal(markupForMargin(96, 4), null)
    assert.equal(markupForMargin(99.999), null) // marcação passaria de 10.000%
    near(markupForMargin(99), 9900)
    near(markupForMargin(-25), -20) // margem negativa: preço abaixo do custo
})

test('preço de venda → marcação', () => {
    near(markupForPrice(15, 10), 50)
    near(markupForPrice(8, 10), -20)
    assert.equal(markupForPrice(15, 0), null)
    assert.equal(markupForPrice(-1, 10), null)
})

test('vendas para a meta do mês e limite do MEI', () => {
    assert.equal(salesForGoal(3000, 10), 300)
    assert.equal(salesForGoal(3000, 10.0000001), 300)
    assert.equal(salesForGoal(3001, 10), 301)
    assert.equal(salesForGoal(5, 10), 1)
    assert.equal(salesForGoal(3000, 0), null)
    assert.equal(salesForGoal(3000, -2), null)
    assert.equal(salesForGoal(0, 10), null)
    const g = goalPlan({ goal: 3000, profit: 10, price: 30, annualLimit: 81000 })
    assert.equal(g.sales, 300)
    assert.equal(g.monthlyRevenue, 9000)
    assert.equal(g.annualRevenue, 108000)
    near(g.limitPct, 108000 / 81000 * 100)
    assert.equal(g.overLimit, true)
    assert.equal(goalPlan({ goal: 1000, profit: 10, price: 30, annualLimit: 81000 }).overLimit, false)
    assert.equal(goalPlan({ goal: 1000, profit: 0, price: 30, annualLimit: 81000 }), null)
})

test('limite do MEI pela lei', () => {
    assert.equal(lawLimit(2026), 81000)
    assert.equal(lawLimit(2027), 110000)
    assert.equal(lawLimit(2030), 140000)
})

test('mensagens dos campos', () => {
    assert.equal(moneyError('', { required: true, label: 'o custo do produto' }), 'Digite o custo do produto.')
    assert.equal(moneyError(''), '')
    assert.equal(moneyError('abc'), 'Use só números, como 1.234,56.')
    assert.equal(moneyError('20.000.000,00'), 'Valor alto demais (até R$ 10 milhões).')
    assert.equal(moneyError('25,90'), '')
    assert.equal(feeError('3,5'), '')
    assert.equal(feeError('100'), 'As taxas precisam ser menores que 100%.')
    assert.equal(feeError('-1'), 'Use um número, como 3,5.')
})
