const express = require('express')
const cors = require('cors')
const path = require('path')
require('dotenv').config()

const { init } = require('./db')
const requestContext = require('./middleware/requestContext')

// Initialize DB
init()
const authRoutes = require('./routes/auth.routes')
const simulationRoutes = require('./routes/simulation.routes')
const adminRoutes = require('./routes/admin.routes')
const planRoutes = require('./routes/plan.routes')
const settingsRoutes = require('./routes/settings.routes')
const alertRoutes = require('./routes/alert.routes')
const financeRoutes = require('./routes/finance.routes')
const invoiceRoutes = require('./routes/invoice.routes')
const stripeRoutes = require('./routes/stripe.routes')
const whatsappRoutes = require('./routes/whatsapp.routes')
const emailRoutes = require('./routes/email.routes')
const blogRoutes = require('./routes/blog.routes')

const app = express()
const PORT = process.env.PORT || 3001

const helmet = require('helmet')
app.use(helmet())

// Stripe Webhook: must be mounted BEFORE express.json() to preserve raw body signature
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), stripeRoutes.webhookHandler)
// WhatsApp Webhook: também precisa do corpo bruto para validar a assinatura da Meta
app.post('/api/whatsapp/webhook', express.raw({ type: '*/*', limit: '1mb' }), whatsappRoutes.webhookHandler)
// Resend Receiving Webhook: corpo bruto obrigatório para verificação svix
app.post('/api/email/receive', express.raw({ type: 'application/json' }), emailRoutes.webhookHandler)

// Middleware
app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}))
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ limit: '10mb', extended: true }))
app.use(requestContext) // Extract IP, User-Agent, Device-Fingerprint for all routes

// Blog: página de cada artigo pronta para o Google e o WhatsApp, feed, sitemap e ads.txt
// (na Vercel estes endereços vêm pelo vercel.json para o api/index.js)
app.get('/ads.txt', blogRoutes.adsTxtHandler)
app.get('/blog-sitemap.xml', blogRoutes.sitemapHandler)
app.get('/blog', blogRoutes.pageHandler)
app.get('/blog/feed.xml', blogRoutes.feedHandler)
app.get('/blog/:slug', blogRoutes.pageHandler)

// Routes
app.use('/api/blog', blogRoutes.router)
app.use('/api/admin/blog', blogRoutes.admin)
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
app.use('/api/email', emailRoutes.router)



// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// API Root message moved or removed to allow frontend serving
// app.get('/', (req, res) => {
//     res.json({ message: '🚀 EuSempreMEI API is running!' })
// })

// Serve static files (Production handling)
const clientBuildPath = path.join(__dirname, '../client/dist')
console.log('Checking for static files at:', clientBuildPath)

app.use(express.static(clientBuildPath))

// Catch-all for SPA (must be last route)
// Express 5 requires Regex or specific syntax for wildcard
app.get(/.*/, (req, res) => {
    // Avoid serving index.html for API 404s
    if (req.path.startsWith('/api')) {
        return res.status(404).json({ message: 'API Route not found' })
    }
    res.sendFile(path.join(clientBuildPath, 'index.html'))
})

// Error handler
app.use((err, req, res, next) => {
    console.error(err.stack)
    res.status(500).json({ message: 'Erro interno do servidor' })
})

app.listen(PORT, () => {
    console.log(`🚀 Servidor rodando em http://localhost:${PORT}`)
})
