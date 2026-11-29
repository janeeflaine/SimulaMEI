/**
 * Admin > Configurações: contas que "pagaram" no modo de teste do Stripe.
 * Depois da troca para o modo real, essas assinaturas não existem mais e as
 * contas ficariam num plano pago de graça. Só a chave real pode corrigir.
 */
const mockDb = { query: jest.fn() }
jest.mock('../db', () => ({ db: mockDb, pool: { query: jest.fn(), connect: jest.fn() } }))
jest.mock('../middleware/auth', () => ({
    authMiddleware: (req, res, next) => { req.user = { id: 1, role: 'ADMIN' }; next() },
    adminMiddleware: (req, res, next) => next()
}))
const mockAudit = { log: jest.fn(async () => {}) }
jest.mock('../utils/auditLogger', () => mockAudit)
jest.mock('../utils/userDeletion', () => ({ deleteUserData: jest.fn(), cancelStripeSubscriptionIfActive: jest.fn() }))
jest.mock('../utils/encryption', () => ({}))
const mockStripe = { subscriptions: { retrieve: jest.fn() } }
jest.mock('stripe', () => () => mockStripe)

const express = require('express')
const request = require('supertest')
const app = express()
app.use(express.json())
app.use('/api/admin', require('../routes/admin.routes'))

const USERS = [
    { id: 5, name: 'Ana', email: 'ana@ex.com', stripeSubscriptionId: 'sub_teste', planName: 'Prata' },
    { id: 7, name: 'Bia', email: 'bia@ex.com', stripeSubscriptionId: 'sub_real', planName: 'Ouro' },
    { id: 9, name: 'Caio', email: 'caio@ex.com', stripeSubscriptionId: 'sub_rede', planName: 'Ouro' },
]
const missing = () => Object.assign(new Error('No such subscription'), { code: 'resource_missing' })

let updates
const keyBackup = process.env.STRIPE_SECRET_KEY
beforeEach(() => {
    jest.clearAllMocks()
    updates = []
    process.env.STRIPE_SECRET_KEY = 'sk_live_dummy'
    mockDb.query.mockImplementation(async (sql, params) => {
        if (/FROM users u LEFT JOIN plans/.test(sql)) return { rows: USERS }
        if (/FROM plans WHERE price = 0/.test(sql)) return { rows: [{ id: 1 }] }
        if (/^\s*UPDATE users/.test(sql)) { updates.push({ sql, params }); return { rowCount: params[1].length } }
        return { rows: [] }
    })
    mockStripe.subscriptions.retrieve.mockImplementation(async (id) => {
        if (id === 'sub_teste') throw missing()
        if (id === 'sub_rede') throw Object.assign(new Error('timeout'), { type: 'StripeConnectionError' })
        return { id, status: 'active' }
    })
})
afterEach(() => { if (keyBackup === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = keyBackup })

test('lista só a assinatura que não existe no Stripe real (erro de rede não conta)', async () => {
    const res = await request(app).get('/api/admin/stripe/test-subscriptions')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ mode: 'live', ready: true, scanned: 3, unchecked: 1 })
    expect(res.body.users).toEqual([{ id: 5, name: 'Ana', email: 'ana@ex.com', planName: 'Prata' }])
    expect(JSON.stringify(res.body)).not.toContain('sub_teste')
})

test('corrigir volta ao Gratuito só a conta do teste e registra no log', async () => {
    const res = await request(app).post('/api/admin/stripe/test-subscriptions/fix')
    expect(res.status).toBe(200)
    expect(res.body.fixed).toBe(1)
    expect(updates).toHaveLength(1)
    expect(updates[0].params).toEqual([1, [5], ['sub_teste']])
    expect(updates[0].sql).toContain('"stripeSubscriptionId" = NULL')
    expect(mockAudit.log).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'STRIPE_TEST_SUBSCRIPTIONS_CLEARED' }))
})

test('com chave de teste não confere nem corrige nada (protege assinantes reais)', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_dummy'
    const list = await request(app).get('/api/admin/stripe/test-subscriptions')
    expect(list.body).toMatchObject({ mode: 'test', ready: false, users: [] })
    const fix = await request(app).post('/api/admin/stripe/test-subscriptions/fix')
    expect(fix.status).toBe(409)
    expect(mockStripe.subscriptions.retrieve).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
})
