/**
 * Revisão de segurança de 03/12/2026 (OWASP). Cada teste falha no código anterior:
 * - Simulador: o login opcional só decodificava o token (conta bloqueada, excluída ou com a
 *   sessão encerrada continuava gravando simulações, e o papel vinha do token).
 * - Simulador público sem limite de pedidos por IP.
 * - Token de login assinado com outro algoritmo (HS512) era aceito.
 * - Download de mídia do WhatsApp mandava o token da Meta para qualquer endereço.
 */
process.env.JWT_SECRET = 'segredo-de-teste-dezembro'
const mockDb = { query: jest.fn() }
jest.mock('../db', () => ({ db: mockDb, pool: { query: jest.fn(), connect: jest.fn() } }))

const express = require('express')
const request = require('supertest')
const jwt = require('jsonwebtoken')

const USER = { id: 7, name: 'Ana', email: 'ana@ex.com', role: 'USER', planId: 1, planName: 'Gratuito', planFeatures: '{}', subscriptionStatus: 'active', sessionVersion: 1, isBlocked: 0, deletedAt: null }
let userRow
beforeEach(() => {
    jest.clearAllMocks()
    userRow = { ...USER }
    mockDb.query.mockImplementation(async (sql) => {
        if (/FROM users u\s+LEFT JOIN plans/.test(sql)) return { rows: userRow ? [userRow] : [] }
        return { rows: [] }
    })
})

const token = (claims = {}, opts = {}) => jwt.sign({ id: 7, email: 'ana@ex.com', role: 'USER', sv: 1, ...claims }, process.env.JWT_SECRET, { expiresIn: '1h', ...opts })
const SIM = { activityType: 'comercio', revenue: 6000, revenueType: 'mensal', hasEmployee: false }
const inserts = () => mockDb.query.mock.calls.filter(([sql]) => /INSERT INTO simulations/.test(sql))

function simApp() {
    let app
    jest.isolateModules(() => {
        app = express()
        app.use(express.json())
        app.use('/api/simulate', require('../routes/simulation.routes'))
    })
    return app
}

describe('Simulador: login opcional confere a conta no banco', () => {
    test('conta ativa: a simulação é gravada na conta', async () => {
        const res = await request(simApp()).post('/api/simulate').set('Authorization', `Bearer ${token()}`).send(SIM)
        expect(res.status).toBe(200)
        expect(inserts()).toHaveLength(1)
        expect(inserts()[0][1][0]).toBe(7)
    })

    test.each([
        ['bloqueada', () => { userRow.isBlocked = 1 }],
        ['excluída', () => { userRow.deletedAt = new Date() }],
        ['que não existe mais', () => { userRow = null }],
        ['com a sessão trocada (entrou em outro aparelho)', () => { userRow.sessionVersion = 2 }],
    ])('conta %s: calcula como visitante e não grava nada', async (_, change) => {
        change()
        const res = await request(simApp()).post('/api/simulate').set('Authorization', `Bearer ${token()}`).send(SIM)
        expect(res.status).toBe(200)
        expect(res.body.das || res.body.dasMonthly || res.body).toBeTruthy()
        expect(inserts()).toHaveLength(0)
    })

    test('token inválido ou vencido: calcula como visitante', async () => {
        for (const t of ['lixo', token({}, { expiresIn: -10 }), jwt.sign({ id: 7 }, 'outro-segredo')]) {
            const res = await request(simApp()).post('/api/simulate').set('Authorization', `Bearer ${t}`).send(SIM)
            expect(res.status).toBe(200)
        }
        expect(inserts()).toHaveLength(0)
    })
})

describe('Simulador: limite de pedidos por IP', () => {
    test('a 31ª simulação no mesmo minuto recebe 429', async () => {
        const app = simApp()
        const codes = []
        for (let i = 0; i < 31; i++) codes.push((await request(app).post('/api/simulate').send(SIM)).status)
        expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true)
        expect(codes[30]).toBe(429)
    })
})

describe('Token de login', () => {
    let authMiddleware
    beforeAll(() => { ({ authMiddleware } = require('../middleware/auth')) })
    const run = async (t) => {
        const app = express()
        app.get('/x', authMiddleware, (req, res) => res.json({ id: req.user.id }))
        return request(app).get('/x').set('Authorization', `Bearer ${t}`)
    }

    test('HS256 (o do site) entra', async () => {
        expect((await run(token())).status).toBe(200)
    })

    test('mesmo segredo com outro algoritmo (HS512) é recusado', async () => {
        expect((await run(token({}, { algorithm: 'HS512' }))).status).toBe(401)
    })

    test('"alg: none" é recusado', async () => {
        const none = jwt.sign({ id: 7, role: 'ADMIN', sv: 1 }, null, { algorithm: 'none' })
        expect((await run(none)).status).toBe(401)
    })

    test('o papel vem do banco, não do token', async () => {
        const app = express()
        app.get('/x', authMiddleware, (req, res) => res.json({ role: req.user.role }))
        const res = await request(app).get('/x').set('Authorization', `Bearer ${token({ role: 'ADMIN' })}`)
        expect(res.body.role).toBe('USER')
    })
})

describe('WhatsApp: o token da Meta só vai para a Meta', () => {
    const wa = require('../utils/whatsappClient')

    test.each([
        ['https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', true],
        ['https://scontent.whatsapp.net/v/t1/x', true],
        ['https://mal.com/x', false],
        ['https://fbsbx.com.mal.com/x', false],
        ['https://mal.com/lookaside.fbsbx.com', false],
        ['http://lookaside.fbsbx.com/x', false],
        ['https://user:senha@lookaside.fbsbx.com/x', false],
        ['https://lookaside.fbsbx.com:8443/x', false],
        ['javascript:alert(1)', false],
    ])('%s → %s', (url, ok) => {
        expect(wa.isMetaMediaUrl(url)).toBe(ok)
    })

    test('endereço de fora: não baixa e não manda o token', async () => {
        process.env.WHATSAPP_TOKEN = 'EAAtoken-de-teste'
        process.env.WHATSAPP_PHONE_NUMBER_ID = '123'
        const calls = []
        const realFetch = global.fetch
        global.fetch = jest.fn(async (url, opts) => {
            calls.push({ url: String(url), auth: opts?.headers?.Authorization })
            return { ok: true, status: 200, json: async () => ({ url: 'https://mal.com/roubar', mime_type: 'image/jpeg' }), arrayBuffer: async () => new ArrayBuffer(1), headers: new Map() }
        })
        try {
            await expect(wa.downloadMedia('123')).rejects.toThrow(/fora da Meta/)
            expect(calls).toHaveLength(1)
            expect(calls[0].url).toMatch(/^https:\/\/graph\.facebook\.com\//)
        } finally {
            global.fetch = realFetch
        }
    })
})
