/**
 * Lista todas as rotas da API (como montadas no api/index.js) e diz qual trava cada uma tem.
 * Uso: node server/scripts/rotas.js [--json]
 * Serve para o ciclo de verificação: rota nova sem trava aparece como "PÚBLICA".
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'so-para-listar'
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://ninguem@127.0.0.1:1/nada'
const path = require('path')
const Module = require('module')
// O api/index.js chama init() do banco: aqui ele não pode conectar em nada
const realLoad = Module._load
Module._load = function (request, parent, isMain) {
    const mod = realLoad.apply(this, arguments)
    if (/[\\/]server[\\/]db(\.js)?$/.test(request) || request === '../server/db' || request === './db' || request === '../db') {
        return { ...mod, init: async () => {}, ensureSchema: async () => {} }
    }
    return mod
}
const silence = console.log
console.log = () => {}
console.error = () => {}
const app = require(path.join(__dirname, '../../api/index.js'))
console.log = silence

const GUARDS = {
    authMiddleware: 'login', adminMiddleware: 'admin', optionalAuth: 'login-opcional',
    featureGuard: 'recurso-do-plano', ouroGuard: 'plano-ouro', planGuard: 'plano',
    validateWalletOwnership: 'dono-da-carteira', validateReferenceOwnership: 'dono-dos-ids',
    rateLimit: 'limite-de-pedidos', limiter: 'limite-de-pedidos', viewLimiter: 'limite-de-pedidos', authLimiter: 'limite-de-pedidos',
}
const guardOf = (fn) => {
    const n = fn.name || ''
    if (GUARDS[n]) return GUARDS[n]
    if (/rateLimit|limiter/i.test(n)) return 'limite-de-pedidos'
    if (/guard|auth|admin|cron|secret|signature|verify/i.test(n)) return n
    return null
}
const rows = []
function walk(stack, prefix, inherited) {
    let guards = [...inherited]
    for (const layer of stack) {
        if (layer.route) {
            const methods = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]).map((m) => m.toUpperCase())
            const own = layer.route.stack.map((l) => guardOf(l.handle)).filter(Boolean)
            for (const m of methods) rows.push({ method: m, path: prefix + layer.route.path, guards: [...new Set([...guards, ...own])] })
        } else if (layer.handle && layer.handle.stack) {
            const mp = layer.__mount || ''
            walk(layer.handle.stack, prefix + mp, guards)
        } else {
            const g = guardOf(layer.handle)
            if (g) guards.push(g)
        }
    }
}
const top = (app.router || app._router).stack
// Descobre o caminho de montagem pelo teste do matcher
const CANDIDATES = ['/api/blog', '/api/admin/blog', '/api/settings', '/api/auth', '/api/simulate', '/api/simulations', '/api/admin', '/api/plans', '/api/alerts', '/api/finance/invoices', '/api/finance', '/api/stripe', '/api/whatsapp', '/api/email', '/api']
for (const layer of top) {
    if (layer.handle && layer.handle.stack) {
        // O caminho de montagem é o mais curto da lista que a camada aceita
        const ok = CANDIDATES.filter((c) => { try { return layer.match(c) } catch (_) { return false } })
        ok.sort((x, y) => x.length - y.length)
        if (ok[0]) layer.__mount = ok[0]
    }
}
walk(top, '', [])
const uniq = new Map()
for (const r of rows) uniq.set(r.method + ' ' + r.path, r)
const list = [...uniq.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
if (process.argv.includes('--json')) { process.stdout.write(JSON.stringify(list, null, 2)); process.exit(0) }
for (const r of list) console.log(`${r.method.padEnd(6)} ${r.path.padEnd(60)} ${r.guards.length ? r.guards.join(', ') : 'PÚBLICA'}`)
console.log(`\n${list.length} rotas; ${list.filter((r) => !r.guards.length).length} públicas`)
process.exit(0)
