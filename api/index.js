const express = require('express')
const cors = require('cors')
require('dotenv').config()

const { init, ensureSchema } = require('../server/db')
const requestContext = require('../server/middleware/requestContext')

// Initialize DB
init()

const authRoutes = require('../server/routes/auth.routes')
const simulationRoutes = require('../server/routes/simulation.routes')
const adminRoutes = require('../server/routes/admin.routes')
const planRoutes = require('../server/routes/plan.routes')
const settingsRoutes = require('../server/routes/settings.routes')
const alertRoutes = require('../server/routes/alert.routes')
const financeRoutes = require('../server/routes/finance.routes')
const invoiceRoutes = require('../server/routes/invoice.routes')
const stripeRoutes = require('../server/routes/stripe.routes')
const whatsappRoutes = require('../server/routes/whatsapp.routes')
// Blog: protegido como o e-mail recebido; se não carregar, só o blog fica desligado
let blogRoutes = null
try {
    blogRoutes = require('../server/routes/blog.routes')
} catch (err) {
    console.error('Blog desligado: não foi possível carregar a rota:', err && err.stack)
}
// E-mail recebido: protegido para nunca derrubar a API ao iniciar (o svix é um módulo ES;
// o Node 24 da Vercel carrega, mas se um dia não carregar só esta rota fica desligada)
let emailRoutes = null
try {
    emailRoutes = require('../server/routes/email.routes')
} catch (err) {
    console.error('E-mail recebido desligado: não foi possível carregar a rota:', err.message)
}

const app = express()

// FIX-7: Security Headers (CSP, HSTS, X-Frame-Options, X-Content-Type-Options)
const helmet = require('helmet')
app.use(helmet())

// Middleware
app.use(cors({
    origin: process.env.FRONTEND_URL || 'https://www.eusempremei.com.br',
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}))

// STRIPE WEBHOOK: Must be placed BEFORE express.json() to preserve the raw body for signature verification!
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), stripeRoutes.webhookHandler)

// WHATSAPP WEBHOOK: também precisa do corpo bruto para validar a assinatura da Meta
app.post('/api/whatsapp/webhook', express.raw({ type: '*/*', limit: '1mb' }), whatsappRoutes.webhookHandler)

// E-MAIL RECEBIDO (Resend): corpo bruto para validar a assinatura svix.
// Antes esta rota só existia no servidor local: na Vercel o aviso do Resend dava 404
// e os e-mails de contato@, suporte@ e privacidade@ não eram encaminhados.
if (emailRoutes) app.post('/api/email/receive', express.raw({ type: 'application/json', limit: '1mb' }), emailRoutes.webhookHandler)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ limit: '10mb', extended: true }))

// IP, navegador e aparelho de cada pedido (auditoria e limites de tentativas).
// Antes só o server.js local usava: na produção o req.context ficava vazio.
app.use(requestContext)

// Antes do primeiro pedido de cada servidor: colunas novas criadas (o init acima
// roda solto e, na Vercel, pode não terminar). Depois disso não custa nada.
// No máximo 8 s de espera: se o banco travar, o pedido segue e a conferência tenta de novo.
app.use('/api', async (req, res, next) => {
    await Promise.race([ensureSchema(), new Promise(r => setTimeout(r, 8000))]).catch(() => {})
    next()
})

// Blog: página de cada artigo pronta para o Google e o WhatsApp, feed, sitemap e ads.txt.
// A Vercel manda estes endereços para cá (vercel.json); o banco é conferido antes, como na /api.
const blogSchema = async (req, res, next) => {
    await Promise.race([ensureSchema(), new Promise(r => setTimeout(r, 8000))]).catch(() => {})
    next()
}
if (blogRoutes) {
    app.get('/ads.txt', blogSchema, blogRoutes.adsTxtHandler)
    app.get('/blog-sitemap.xml', blogSchema, blogRoutes.sitemapHandler)
    app.get('/blog', blogSchema, blogRoutes.pageHandler)
    app.get('/blog/feed.xml', blogSchema, blogRoutes.feedHandler)
    app.get('/blog/:slug', blogSchema, blogRoutes.pageHandler)
}

// Routes
if (blogRoutes) {
    app.use('/api/blog', blogRoutes.router)
    app.use('/api/admin/blog', blogRoutes.admin)
}
app.use('/api/settings', settingsRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/simulate', simulationRoutes)
app.use('/api/simulations', simulationRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/plans', planRoutes)
app.use('/api/alerts', alertRoutes)
app.use('/api/finance', financeRoutes)
app.use('/api/finance/invoices', invoiceRoutes)
app.use('/api/stripe', stripeRoutes.router)
app.use('/api/whatsapp', whatsappRoutes.router)
if (emailRoutes) app.use('/api/email', emailRoutes.router)

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// Error handler
// Nada de detalhe interno na resposta (antes ia o err.message, ex.: trecho do JSON
// recebido ou mensagem do banco). JSON quebrado e corpo grande demais não são erro do servidor.
app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({ message: 'Pedido com dados inválidos.' })
    }
    if (err && err.type === 'entity.too.large') {
        return res.status(413).json({ message: 'O arquivo ou os dados enviados são grandes demais.' })
    }
    console.error('Express Error:', err && err.stack)
    res.status(500).json({ message: 'Erro interno. Tente novamente.' })
})

// Startup diagnostic log
console.log('Serverless Function Booting...')
console.log('DATABASE_URL present:', !!process.env.DATABASE_URL)
console.log('NODE_ENV:', process.env.NODE_ENV)

module.exports = app
