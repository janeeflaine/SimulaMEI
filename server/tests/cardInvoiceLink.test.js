/**
 * Compras no cartão lançadas pelo Extrato entram na fatura do cartão (utils/cardInvoiceLink.js)
 *
 * Banco simulado: responde conforme o SQL recebido. O fluxo completo (rotas do
 * Extrato, página do cartão, Painel e importação da fatura) foi conferido também
 * num PostgreSQL de verdade.
 */
const link = require('../utils/cardInvoiceLink')

let state
let calls

function reset() {
    calls = []
    state = {
        card: { id: 5, closingDay: 3, dueDate: 10 },
        invoices: [], // { id, cardId, referenceMonth, referenceYear, dueDate, closingDate, status }
        items: [], // { id, invoiceId, origin }
        nextInvoice: 100,
        nextItem: 500,
        txLinks: {}
    }
}

async function query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim()
    calls.push({ q, params })
    if (q.startsWith('SELECT id, "invoiceId", origin FROM invoice_items')) {
        return { rows: state.items.filter(i => i.id === params[0]).map(i => ({ ...i })) }
    }
    if (q.startsWith('SELECT id, "closingDay", "dueDate" FROM credit_cards')) {
        return { rows: state.card && params[0] === state.card.id ? [state.card] : [] }
    }
    if (q.startsWith('INSERT INTO card_invoices')) {
        const [userId, cardId, referenceMonth, referenceYear, dueDate, closingDate, status] = params
        if (!state.invoices.some(i => i.cardId === cardId && i.referenceMonth === referenceMonth && i.referenceYear === referenceYear)) {
            state.invoices.push({ id: state.nextInvoice++, userId, cardId, referenceMonth, referenceYear, dueDate, closingDate, status })
        }
        return { rows: [] }
    }
    if (q.startsWith('SELECT id FROM card_invoices WHERE "cardId" = $1')) {
        return { rows: state.invoices.filter(i => i.cardId === params[0] && i.referenceMonth === params[1] && i.referenceYear === params[2]) }
    }
    if (q.startsWith('INSERT INTO invoice_items')) {
        const item = { id: state.nextItem++, invoiceId: params[0], origin: 'STATEMENT', amount: params[3] }
        state.items.push(item)
        return { rows: [{ id: item.id }] }
    }
    if (q.startsWith('UPDATE finance_transactions SET invoice_item_id = $1')) {
        state.txLinks[params[1]] = params[0]
        return { rows: [] }
    }
    if (q.startsWith('UPDATE finance_transactions SET invoice_item_id = NULL')) {
        state.txLinks[params[0]] = null
        return { rows: [] }
    }
    if (q.startsWith('UPDATE invoice_items SET "invoiceId"')) {
        const item = state.items.find(i => i.id === params[5])
        if (item) { item.invoiceId = params[0]; item.amount = params[2] }
        return { rows: [] }
    }
    if (q.startsWith('DELETE FROM invoice_items WHERE id = ANY')) {
        const removed = state.items.filter(i => params[0].includes(i.id) && i.origin === 'STATEMENT')
        state.items = state.items.filter(i => !removed.includes(i))
        return { rows: removed.map(i => ({ invoiceId: i.invoiceId })) }
    }
    if (q.startsWith('DELETE FROM invoice_items WHERE id = $1')) {
        state.items = state.items.filter(i => i.id !== params[0])
        return { rows: [] }
    }
    if (q.startsWith('DELETE FROM card_invoices ci')) {
        state.invoices = state.invoices.filter(inv => inv.id !== params[0] || state.items.some(i => i.invoiceId === inv.id))
        return { rows: [] }
    }
    return { rows: [] }
}

const purchase = (extra = {}) => ({
    id: 1, userId: 42, type: 'DESPESA', paymentMethod: 'Cartão de Crédito', cardId: 5, status: 'PAID',
    amount: 290, date: '2026-11-20', billing_date: '2026-12-10', description: 'Tênis', categoryId: null, invoice_item_id: null,
    ...extra
})

beforeEach(reset)

describe('Compra do Extrato entra na fatura do cartão', () => {
    test('cria a fatura do mês do vencimento e um item confirmado ligado à compra', async () => {
        await link.syncStatementPurchase(query, purchase())
        expect(state.invoices).toHaveLength(1)
        expect(state.invoices[0]).toMatchObject({ cardId: 5, referenceMonth: 12, referenceYear: 2026, dueDate: '2026-12-10', closingDate: '2026-12-03' })
        expect(state.items).toHaveLength(1)
        expect(state.txLinks[1]).toBe(state.items[0].id)
        const insert = calls.find(c => c.q.startsWith('INSERT INTO invoice_items'))
        expect(insert.q).toContain("TRUE, 'STATEMENT'")
        expect(calls.some(c => c.q.startsWith('UPDATE card_invoices SET "totalAmount"'))).toBe(true)
    })

    test('segunda compra do mesmo mês usa a mesma fatura', async () => {
        await link.syncStatementPurchase(query, purchase())
        await link.syncStatementPurchase(query, purchase({ id: 2, amount: 145.9 }))
        expect(state.invoices).toHaveLength(1)
        expect(state.items.map(i => i.invoiceId)).toEqual([100, 100])
    })

    test('fatura que já venceu entra como paga', async () => {
        await link.syncStatementPurchase(query, purchase({ date: '2020-01-02', billing_date: '2020-01-10' }))
        expect(state.invoices[0].status).toBe('PAID')
    })

    test('mudar a data para depois do fechamento move a compra para a fatura seguinte', async () => {
        await link.syncStatementPurchase(query, purchase())
        const itemId = state.items[0].id
        await link.syncStatementPurchase(query, purchase({ invoice_item_id: itemId, date: '2026-12-05', billing_date: '2027-01-10' }))
        expect(state.items).toHaveLength(1)
        const jan = state.invoices.find(i => i.referenceMonth === 1 && i.referenceYear === 2027)
        expect(state.items[0].invoiceId).toBe(jan.id)
        // a fatura de dezembro ficou vazia e não veio de arquivo: sai
        expect(state.invoices.map(i => i.referenceMonth)).toEqual([1])
    })

    test('trocar para Pix tira a compra da fatura', async () => {
        await link.syncStatementPurchase(query, purchase())
        const itemId = state.items[0].id
        await link.syncStatementPurchase(query, purchase({ invoice_item_id: itemId, paymentMethod: 'PIX' }))
        expect(state.items).toHaveLength(0)
        expect(state.txLinks[1]).toBeNull()
        expect(state.invoices).toHaveLength(0)
    })

    test('receita no crédito (maquininha), conta pendente e transferência não entram em fatura', async () => {
        await link.syncStatementPurchase(query, purchase({ type: 'RECEITA' }))
        await link.syncStatementPurchase(query, purchase({ status: 'PENDING' }))
        await link.syncStatementPurchase(query, purchase({ transferId: 'abc' }))
        await link.syncStatementPurchase(query, purchase({ cardId: null }))
        expect(state.invoices).toHaveLength(0)
        expect(state.items).toHaveLength(0)
    })

    test('compra que veio de fatura importada não é mexida pelo Extrato', async () => {
        state.items.push({ id: 7, invoiceId: 50, origin: 'INVOICE' })
        await link.syncStatementPurchase(query, purchase({ invoice_item_id: 7, paymentMethod: 'PIX' }))
        expect(state.items).toEqual([{ id: 7, invoiceId: 50, origin: 'INVOICE' }])
        expect(calls.filter(c => /^(INSERT|UPDATE|DELETE)/.test(c.q))).toHaveLength(0)
    })

    test('cartão de outra pessoa (ou excluído): nada é criado', async () => {
        state.card = null
        await link.syncStatementPurchase(query, purchase())
        expect(state.invoices).toHaveLength(0)
    })

    test('excluir no Extrato tira da fatura só os itens que nasceram no Extrato', async () => {
        await link.syncStatementPurchase(query, purchase())
        state.items.push({ id: 9, invoiceId: 100, origin: 'INVOICE' })
        await link.removeStatementItems(query, 42, [state.items[0].id, 9, null])
        expect(state.items.map(i => i.id)).toEqual([9])
    })

    test('fechamento da fatura', () => {
        expect(link.closingDateFor('2026-12-10', 3, 10)).toBe('2026-12-03')
        expect(link.closingDateFor('2027-01-05', 25, 5)).toBe('2026-12-25') // vence antes do fechamento: fecha no mês anterior
        expect(link.closingDateFor('2026-03-05', 31, 5)).toBe('2026-02-28')
        expect(link.closingDateFor('2026-12-10', null, 10)).toBeNull()
    })

    test('compras antigas: liga as que faltam e segue mesmo se uma falhar', async () => {
        const rows = [purchase({ id: 1 }), purchase({ id: 2, amount: 145.9 })]
        let failOnce = true
        const q = async (sql, params) => {
            if (sql.includes('FROM finance_transactions') && sql.includes('invoice_item_id IS NULL')) return { rows }
            if (failOnce && sql.includes('INSERT INTO invoice_items')) { failOnce = false; throw new Error('falha') }
            return query(sql, params)
        }
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const linked = await link.linkMissingStatementPurchases(q)
        warn.mockRestore()
        expect(linked).toBe(1)
        expect(state.items).toHaveLength(1)
    })
})
