const express = require('express')
const router = express.Router()
const { db } = require('../db')
const { authMiddleware } = require('../middleware/auth')
const { getStripe, resolvePriceId, planIdForPrice, periodEnd, toDate, getLiveSubscription } = require('../utils/billing')
const auditLogger = require('../utils/auditLogger')

const userSubscriptionId = async (userId) => {
    const { rows: [row] } = await db.query('SELECT "stripeSubscriptionId", "planId" FROM users WHERE id = $1', [userId])
    return row || {}
}

// 1. Create Checkout Session (Protected Route)
router.post('/create-checkout-session', authMiddleware, async (req, res) => {
    try {
        const stripe = getStripe()
        if (!stripe) {
            return res.status(500).json({ message: 'Stripe não está configurado neste servidor.' })
        }

        const { planId } = req.body // ID do plano que o usuário quer assinar
        if (!planId) {
            return res.status(400).json({ message: 'O ID do plano é obrigatório.' })
        }

        const planResult = await db.query('SELECT id, name, price, "stripePriceId" FROM plans WHERE id = $1', [planId])
        if (planResult.rowCount === 0) return res.status(404).json({ message: 'Plano não encontrado' })

        const plan = planResult.rows[0]
        if (Number(plan.price) <= 0) {
            return res.status(400).json({ message: 'Plano gratuito não requer pagamento.' })
        }

        const priceId = resolvePriceId(plan)
        if (!priceId) {
            return res.status(400).json({ message: 'Este plano não possui um Price ID configurado na Stripe.' })
        }

        // Quem já tem assinatura valendo troca de plano nela; um novo checkout criaria uma segunda cobrança
        const { stripeSubscriptionId } = await userSubscriptionId(req.user.id)
        if (await getLiveSubscription(stripe, stripeSubscriptionId)) {
            return res.status(409).json({
                code: 'HAS_SUBSCRIPTION',
                message: 'Você já tem uma assinatura ativa. Use a troca de plano para mudar para este plano.'
            })
        }

        // Dynamically resolve domain
        const origin = req.headers.origin || req.headers.referer
        let domain = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://www.eusempremei.com.br' : 'http://localhost:5173')
        if (origin) {
            try {
                const parsed = new URL(origin)
                domain = `${parsed.protocol}//${parsed.host}`
            } catch (_) {}
        }

        // Sem payment_method_types: o Stripe oferece só as formas ativas no painel que
        // aceitam assinatura (cartão; boleto se estiver ligado). Pix não aceita assinatura
        // e, pedido aqui, fazia o Stripe recusar o checkout inteiro.
        const sessionParams = (customerId) => ({
            line_items: [
                {
                    price: priceId,
                    quantity: 1,
                },
            ],
            mode: 'subscription',
            ...(customerId ? { customer: customerId } : { customer_email: req.user.email }),
            client_reference_id: String(req.user.id),
            success_url: `${domain}/planos?success=true&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${domain}/planos?canceled=true`,
            metadata: {
                userId: String(req.user.id),
                planId: String(plan.id)
            }
        })

        let session
        try {
            session = await stripe.checkout.sessions.create(sessionParams(req.user.stripeCustomerId))
        } catch (err) {
            // Cliente que não existe nesta conta do Stripe (ex.: criado no modo de teste e o
            // site passou para o modo real): esquece o código antigo e abre o checkout pelo e-mail.
            if (!(req.user.stripeCustomerId && err && err.code === 'resource_missing')) throw err
            await db.query('UPDATE users SET "stripeCustomerId" = NULL WHERE id = $1', [req.user.id])
            session = await stripe.checkout.sessions.create(sessionParams(null))
        }

        res.json({ id: session.id, url: session.url })

    } catch (err) {
        console.error('Stripe Checkout Error:', err)
        res.status(500).json({ message: 'Erro ao gerar checkout' })
    }
})

// 1b. Trocar de plano na assinatura que já existe (Prata ↔ Ouro)
// Mais caro: libera na hora e cobra a diferença proporcional agora.
// Mais barato: troca na hora e a diferença vira crédito na próxima fatura.

const PRORATION_MAX_AGE_SECONDS = 600 // a prévia vale por 10 minutos

/**
 * Valida a troca e devolve o que a prévia e a troca precisam, ou responde o erro
 * (e devolve null). As duas rotas usam esta mesma regra.
 */
async function loadPlanChange(req, res) {
    const stripe = getStripe()
    if (!stripe) {
        res.status(500).json({ message: 'Stripe não está configurado neste servidor.' })
        return null
    }

    const { planId } = req.body || {}
    if (!planId) {
        res.status(400).json({ message: 'O ID do plano é obrigatório.' })
        return null
    }

    const { rows: [plan] } = await db.query('SELECT id, name, price, "stripePriceId" FROM plans WHERE id = $1', [planId])
    if (!plan) {
        res.status(404).json({ message: 'Plano não encontrado' })
        return null
    }
    if (Number(plan.price) <= 0) {
        res.status(400).json({ message: 'Para voltar ao plano gratuito, cancele a assinatura.' })
        return null
    }

    const priceId = resolvePriceId(plan)
    if (!priceId) {
        res.status(400).json({ message: 'Este plano não possui um Price ID configurado na Stripe.' })
        return null
    }

    const current = await userSubscriptionId(req.user.id)
    const subscription = await getLiveSubscription(stripe, current.stripeSubscriptionId)
    const item = subscription?.items?.data?.[0]
    if (!subscription || !item) {
        res.status(409).json({ code: 'NO_SUBSCRIPTION', message: 'Você não tem uma assinatura ativa para trocar. Assine o plano pelo pagamento.' })
        return null
    }

    const { rows: [currentPlan] } = await db.query('SELECT price FROM plans WHERE id = $1', [current.planId])
    const isUpgrade = Number(plan.price) > Number(currentPlan?.price ?? 0)
    return { stripe, plan, priceId, subscription, item, isUpgrade }
}

const prorationBehavior = (isUpgrade) => (isUpgrade ? 'always_invoice' : 'create_prorations')

/** É linha de ajuste proporcional? (o campo mudou de lugar nas versões novas da API) */
const isProrationLine = (line) => !!(line?.proration || line?.parent?.subscription_item_details?.proration)

// 1b-1. Prévia: quanto a troca custa (ou quanto vira de crédito). Não muda nada.
router.post('/preview-change', authMiddleware, async (req, res) => {
    try {
        const ctx = await loadPlanChange(req, res)
        if (!ctx) return
        const { stripe, plan, priceId, subscription, item, isUpgrade } = ctx
        const prorationDate = Math.floor(Date.now() / 1000)

        const preview = await stripe.invoices.createPreview({
            customer: subscription.customer,
            subscription: subscription.id,
            subscription_details: {
                items: [{ id: item.id, price: priceId }],
                proration_behavior: prorationBehavior(isUpgrade),
                proration_date: prorationDate
            }
        })

        // Soma dos ajustes proporcionais: positivo = a pagar agora; negativo = crédito
        const prorationNet = (preview.lines?.data || [])
            .filter(isProrationLine)
            .reduce((sum, line) => sum + Number(line.amount || 0), 0)

        res.json({
            upgrade: isUpgrade,
            planId: plan.id,
            planName: plan.name,
            currency: preview.currency || 'brl',
            // valores em centavos
            chargeNow: isUpgrade ? Math.max(0, Number(preview.amount_due ?? prorationNet)) : 0,
            credit: isUpgrade ? 0 : Math.max(0, -prorationNet),
            monthlyPrice: Math.round(Number(plan.price) * 100),
            nextBillingDate: toDate(periodEnd(subscription)),
            prorationDate
        })
    } catch (err) {
        console.error('Stripe preview-change error:', err)
        res.status(500).json({ message: 'Não foi possível calcular o valor da troca agora. Nada foi alterado.' })
    }
})

// 1b-2. Troca de fato, com o mesmo instante de cálculo da prévia (mesmo valor)
router.post('/change-plan', authMiddleware, async (req, res) => {
    try {
        const ctx = await loadPlanChange(req, res)
        if (!ctx) return
        const { stripe, plan, priceId, subscription, item, isUpgrade } = ctx

        // Usa o instante da prévia, se ainda for recente; senão calcula agora
        const now = Math.floor(Date.now() / 1000)
        const requested = parseInt(req.body?.prorationDate, 10)
        const prorationDate = Number.isInteger(requested) && requested <= now + 60 && now - requested <= PRORATION_MAX_AGE_SECONDS
            ? requested
            : null

        if (item.price?.id !== priceId || subscription.cancel_at_period_end) {
            try {
                await stripe.subscriptions.update(subscription.id, {
                    items: [{ id: item.id, price: priceId }],
                    proration_behavior: prorationBehavior(isUpgrade),
                    ...(prorationDate ? { proration_date: prorationDate } : {}),
                    // Upgrade só vale se a diferença for cobrada; se não der, nada muda
                    ...(isUpgrade ? { payment_behavior: 'error_if_incomplete' } : {}),
                    cancel_at_period_end: false,
                    metadata: { ...(subscription.metadata || {}), userId: String(req.user.id), planId: String(plan.id) }
                })
            } catch (err) {
                if (err && (err.type === 'StripeCardError' || err.code === 'card_declined' || err.code === 'subscription_payment_intent_requires_action')) {
                    return res.status(402).json({
                        code: 'PAYMENT_FAILED',
                        message: 'Não foi possível cobrar a diferença do plano. Nada foi alterado. Confira o cartão da assinatura e tente de novo.'
                    })
                }
                throw err
            }
        }

        await db.query(`
            UPDATE users
            SET "planId" = $1, "stripePriceId" = $2, "subscriptionStatus" = 'active',
                "planExpiresAt" = NULL, "updatedAt" = CURRENT_TIMESTAMP
            WHERE id = $3
        `, [plan.id, priceId, req.user.id])

        await auditLogger.log({
            level: 'INFO',
            event_type: 'SUBSCRIPTION_PLAN_CHANGED',
            actor: { user_id: req.user.id, role: req.user.role },
            context: req.context,
            target: { resource_type: 'user', resource_id: req.user.id },
            changes: { old_value: { planId: req.user.planId }, new_value: { planId: plan.id, planName: plan.name } },
            metadata: { upgrade: isUpgrade, subscriptionId: subscription.id }
        })

        res.json({
            changed: true,
            upgrade: isUpgrade,
            planId: plan.id,
            planName: plan.name,
            message: isUpgrade
                ? `Pronto! Você agora está no ${plan.name}. A diferença proporcional foi cobrada na assinatura.`
                : `Pronto! Você agora está no ${plan.name}. A diferença vira crédito na sua próxima fatura.`
        })
    } catch (err) {
        console.error('Stripe change-plan error:', err)
        res.status(500).json({ message: 'Erro ao trocar de plano. Nada foi alterado.' })
    }
})

// 2. Verify Session directly (Guarantees immediate activation after checkout return)
router.get('/verify-session', authMiddleware, async (req, res) => {
    try {
        const stripe = getStripe()
        if (!stripe) {
            return res.status(500).json({ message: 'Stripe não está configurado neste servidor.' })
        }

        const { session_id } = req.query
        if (!session_id) {
            return res.status(400).json({ message: 'session_id é obrigatório' })
        }

        const session = await stripe.checkout.sessions.retrieve(session_id)
        if (!session) {
            return res.status(404).json({ message: 'Sessão Stripe não encontrada' })
        }

        // Só vale a sessão de pagamento da própria pessoa
        const sessionUserId = session.client_reference_id || session.metadata?.userId
        if (!sessionUserId || String(sessionUserId) !== String(req.user.id)) {
            return res.status(404).json({ message: 'Sessão Stripe não encontrada' })
        }

        const userId = req.user.id
        const planId = session.metadata?.planId

        // Active if payment status is paid OR session status is complete
        const isPaid = session.payment_status === 'paid' || session.status === 'complete'

        // A assinatura criada pela sessão precisa estar valendo agora. Sem isso, o link
        // de um pagamento antigo (de uma assinatura já cancelada) reativava o plano de graça.
        const subscription = isPaid && planId && session.mode === 'subscription'
            ? await getLiveSubscription(stripe, typeof session.subscription === 'string' ? session.subscription : session.subscription?.id)
            : null

        if (subscription) {
            const alreadyActive = req.user.stripeSubscriptionId === subscription.id && req.user.subscriptionStatus === 'active'
            await db.query(`
                UPDATE users 
                SET "stripeCustomerId" = $1, 
                    "stripeSubscriptionId" = $2, 
                    "planId" = $3,
                    "subscriptionStatus" = 'active',
                    "planExpiresAt" = NULL,
                    "updatedAt" = CURRENT_TIMESTAMP
                WHERE id = $4
            `, [session.customer, subscription.id, planId, userId])

            const planRes = await db.query('SELECT name FROM plans WHERE id = $1', [planId])
            const planName = planRes.rows[0]?.name || 'Premium'

            if (!alreadyActive) {
                await auditLogger.log({
                    level: 'INFO',
                    event_type: 'SUBSCRIPTION_ACTIVATED',
                    actor: { user_id: userId, role: req.user.role },
                    context: req.context,
                    target: { resource_type: 'user', resource_id: userId },
                    changes: { old_value: { planId: req.user.planId }, new_value: { planId, planName } },
                    metadata: { subscriptionId: subscription.id, source: 'verify-session' }
                })
            }

            return res.json({
                verified: true,
                status: 'active',
                planId,
                planName,
                amountTotal: session.amount_total != null ? Number((session.amount_total / 100).toFixed(2)) : null,
                paymentStatus: session.payment_status,
                message: 'Pagamento confirmado e plano ativado com sucesso!'
            })
        }

        return res.json({
            verified: false,
            status: session.payment_status || 'pending',
            message: 'Pagamento pendente de processamento pelo Stripe.'
        })
    } catch (err) {
        console.error('Stripe verify-session error:', err)
        res.status(500).json({ message: 'Erro ao verificar sessão' })
    }
})

// 3. Webhook Handler

// Situações da assinatura em que o acesso pago acaba. Em 'past_due' o Stripe ainda
// está tentando cobrar de novo: o plano continua até ele desistir (vira 'unpaid'
// ou 'canceled'), como já valia para trocar e cancelar (LIVE_STATUSES).
const DOWNGRADE_STATUSES = ['unpaid', 'canceled', 'incomplete_expired', 'paused']

const idOf = (value) => (typeof value === 'string' ? value : value?.id) || null

/** Id da assinatura (sub_...) de um evento de assinatura, fatura ou checkout */
const subscriptionIdOf = (event) => {
    const obj = event.data.object || {}
    if (event.type.startsWith('customer.subscription.')) return obj.id || null
    // Fatura: campo antigo `subscription` ou, nas versões novas da API, em parent.subscription_details
    return idOf(obj.subscription) || idOf(obj.parent?.subscription_details?.subscription)
}

const downgradeSubscription = async (subscriptionId, { context = {}, eventType = null, level = 'INFO' } = {}) => {
    const freePlanResult = await db.query('SELECT id FROM plans WHERE price = 0 LIMIT 1')
    const freePlanId = freePlanResult.rows[0]?.id || 1
    const result = await db.query(`
        UPDATE users 
        SET "subscriptionStatus" = 'expired', 
            "planId" = $1,
            "planExpiresAt" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "stripeSubscriptionId" = $2
        RETURNING id
    `, [freePlanId, subscriptionId])
    const affectedUserId = result?.rows?.[0]?.id
    if (affectedUserId) {
        await auditLogger.log({
            level,
            event_type: 'SUBSCRIPTION_CANCELED',
            actor: { user_id: affectedUserId },
            context,
            target: { resource_type: 'user', resource_id: affectedUserId },
            changes: { new_value: { planId: freePlanId, subscriptionStatus: 'expired' } },
            metadata: { subscriptionId, eventType }
        })
    }
}

const webhookHandler = async (req, res) => {
    const stripe = getStripe()
    if (!stripe) return res.status(200).send('Stripe disabled.')

    const sig = req.headers['stripe-signature']
    const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET

    console.log('--- STRIPE WEBHOOK RECEBIDO ---')
    console.log('Signature presente:', !!sig)
    console.log('Secret presente:', !!endpointSecret)
    console.log('Tipo do req.body:', Buffer.isBuffer(req.body) ? 'Buffer' : typeof req.body)

    let event

    try {
        event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret)
        // Reenvio antigo é barrado pelo próprio constructEvent: a assinatura traz o horário
        // do envio e só vale por 5 minutos. A idade do evento (event.created) não serve para
        // isso: quando o site falha, o Stripe reenvia o mesmo evento por até 3 dias, e
        // recusar por idade fazia esses reenvios (ativação, cancelamento) se perderem.
        console.log('Assinatura Stripe verificada com sucesso! Evento:', event.type)
    } catch (err) {
        console.error('🚨 FALHA NA VERIFICAÇÃO DO WEBHOOK STRIPE 🚨', err.message)
        return res.status(400).send(`Webhook Error: ${err.message}`)
    }

    try {
        switch (event.type) {
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded':
                {
                    const session = event.data.object
                    const userId = session.client_reference_id || session.metadata?.userId
                    const customerId = session.customer
                    const subscriptionId = session.subscription
                    const planId = session.metadata?.planId

                    // Only activate if paid (for instant card or async pix that succeeded)
                    if (userId && planId && (session.payment_status === 'paid' || event.type === 'checkout.session.async_payment_succeeded')) {
                        await db.query(`
                            UPDATE users 
                            SET "stripeCustomerId" = $1, 
                                "stripeSubscriptionId" = $2, 
                                "planId" = $3,
                                "subscriptionStatus" = 'active',
                                "planExpiresAt" = NULL,
                                "updatedAt" = CURRENT_TIMESTAMP
                            WHERE id = $4
                        `, [customerId, subscriptionId, planId, userId])
                        await auditLogger.log({
                            level: 'INFO',
                            event_type: 'SUBSCRIPTION_ACTIVATED',
                            actor: { user_id: Number(userId) || userId },
                            context: req.context,
                            target: { resource_type: 'user', resource_id: userId },
                            changes: { new_value: { planId: Number(planId) || planId, subscriptionStatus: 'active' } },
                            metadata: { subscriptionId, eventType: event.type }
                        })
                        console.log(`User ${userId} successfully subscribed via Stripe (${event.type})!`)
                    }
                }
                break;

            case 'checkout.session.async_payment_failed':
            case 'invoice.payment_failed':
            case 'customer.subscription.deleted':
            case 'customer.subscription.paused':
                {
                    // Cada evento traz um objeto diferente: assinatura (id = sub_...),
                    // fatura ou sessão de checkout (a assinatura vem em outro campo)
                    const subId = subscriptionIdOf(event)
                    // Fatura recusada não encerra a assinatura sozinha: o Stripe tenta de novo,
                    // e numa troca de plano recusada nada muda. Só rebaixa se ela não vale mais.
                    const stillLive = subId && !event.type.startsWith('customer.subscription.')
                        ? await getLiveSubscription(stripe, subId)
                        : null
                    if (subId && !stillLive) {
                        const isFailure = event.type.includes('failed')
                        await downgradeSubscription(subId, {
                            context: req.context,
                            eventType: event.type,
                            level: isFailure ? 'WARN' : 'INFO'
                        })
                        console.log(`Subscription ${subId} canceled/failed (${event.type}). User downgraded.`)
                    }
                }
                break;

            case 'customer.subscription.updated':
                {
                    const subscription = event.data.object
                    // Cobrança falhou de vez, assinatura cancelada ou vencida: volta ao Gratuito
                    if (DOWNGRADE_STATUSES.includes(subscription.status)) {
                        await downgradeSubscription(subscription.id, {
                            context: req.context,
                            eventType: event.type,
                            level: subscription.status === 'unpaid' ? 'WARN' : 'INFO'
                        })
                        console.log(`Subscription ${subscription.id} is ${subscription.status}. User downgraded.`)
                    } else if (subscription.status === 'active' || subscription.status === 'trialing') {
                        // Plano segue o preço da assinatura (troca feita no site ou no painel do Stripe)
                        const priceId = subscription.items?.data?.[0]?.price?.id || null
                        const planId = await planIdForPrice(priceId)
                        // Cancelada para o fim do período: continua no plano até essa data
                        const canceling = !!subscription.cancel_at_period_end
                        const updated = await db.query(`
                            UPDATE users
                            SET "subscriptionStatus" = $2,
                                "planExpiresAt" = $3,
                                "planId" = COALESCE($4, "planId"),
                                "stripePriceId" = COALESCE($5, "stripePriceId"),
                                "updatedAt" = CURRENT_TIMESTAMP
                            WHERE "stripeSubscriptionId" = $1
                            RETURNING id
                        `, [subscription.id, canceling ? 'canceling' : 'active', canceling ? toDate(periodEnd(subscription)) : null, planId, planId ? priceId : null])
                        const affectedUserId = updated?.rows?.[0]?.id
                        if (affectedUserId && canceling) {
                            await auditLogger.log({
                                level: 'INFO',
                                event_type: 'SUBSCRIPTION_CANCEL_SCHEDULED',
                                actor: { user_id: affectedUserId },
                                context: req.context,
                                target: { resource_type: 'user', resource_id: affectedUserId },
                                metadata: { subscriptionId: subscription.id, expiresAt: toDate(periodEnd(subscription)) }
                            })
                        }
                    }
                }
                break;

            default:
                console.log(`Unhandled Stripe event type: ${event.type}`)
        }

        res.status(200).json({ received: true })
    } catch (err) {
        console.error('Error processing webhook:', err)
        res.status(500).json({ error: 'Webhook handler failed' })
    }
}

module.exports = {
    router,
    webhookHandler
}
