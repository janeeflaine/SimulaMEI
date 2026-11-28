/**
 * Compras no cartão lançadas pelo Extrato entram na fatura do cartão.
 *
 * Antes só existia o caminho contrário (compra da fatura importada → Extrato).
 * Uma compra lançada no Extrato com "Cartão de crédito" aparecia lá como
 * "Fatura de 10/12", mas a página do cartão dizia "Nenhuma fatura" e o Painel
 * "Fatura atual R$ 0,00". Ao importar a fatura depois, a mesma compra entrava
 * de novo (duplicada).
 *
 * Agora cada compra do Extrato vira um item confirmado (origin = 'STATEMENT') da
 * fatura do mês do vencimento (o mesmo mês que a importação usa). A importação
 * reconhece esses itens e marca a compra lida como "já lançada".
 *
 * As funções recebem query(sql, params) para servir tanto ao pool quanto a um
 * client dentro de transação.
 */

const CARD_METHOD = 'Cartão de Crédito'

const isoDate = (v) => {
    if (!v) return null
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
    const s = String(v).slice(0, 10)
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })

// Fechamento da fatura que vence em dueISO: mesmo mês se vence depois do fechamento, senão mês anterior
function closingDateFor(dueISO, closingDay, dueDay) {
    const c = parseInt(closingDay, 10)
    const d = parseInt(dueDay, 10)
    if (!dueISO || !c || !d) return null
    let [y, m] = dueISO.split('-').map(Number)
    if (d < c) { m -= 1; if (m < 1) { m = 12; y -= 1 } }
    const maxDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(c, maxDay)).padStart(2, '0')}`
}

/** Compra que deve estar numa fatura: despesa paga no cartão de crédito com cartão escolhido. */
function isCardPurchase(tx) {
    return !!tx && tx.type === 'DESPESA' && tx.paymentMethod === CARD_METHOD &&
        !!tx.cardId && tx.status !== 'PENDING' && !tx.transferId
}

async function recalcInvoiceTotal(query, invoiceId) {
    await query(
        `UPDATE card_invoices
         SET "totalAmount" = (SELECT COALESCE(SUM(amount), 0) FROM invoice_items WHERE "invoiceId" = $1),
             "updatedAt" = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [invoiceId]
    )
}

// Fatura que ficou sem compra e não veio de arquivo importado sai (foi criada só pelo Extrato)
async function dropInvoiceIfEmpty(query, invoiceId) {
    await query(
        `DELETE FROM card_invoices ci
         WHERE ci.id = $1
           AND NOT EXISTS (SELECT 1 FROM invoice_items WHERE "invoiceId" = ci.id)
           AND NOT EXISTS (SELECT 1 FROM invoice_uploads WHERE "invoiceId" = ci.id)`,
        [invoiceId]
    )
}

async function refreshInvoice(query, invoiceId) {
    await recalcInvoiceTotal(query, invoiceId)
    await dropInvoiceIfEmpty(query, invoiceId)
}

/** Fatura do cartão no mês do vencimento (cria se ainda não existe). */
async function findOrCreateInvoice(query, userId, card, billingISO) {
    const [year, month] = billingISO.split('-').map(Number)
    const hasCycle = parseInt(card.closingDay, 10) > 0 && parseInt(card.dueDate, 10) > 0
    const dueDate = hasCycle ? billingISO : null
    const closingDate = hasCycle ? closingDateFor(billingISO, card.closingDay, card.dueDate) : null
    // Fatura que já venceu quando a compra é lançada (ex: compra antiga) entra como paga
    const status = dueDate && dueDate < todayISO() ? 'PAID' : 'PENDING'
    await query(
        `INSERT INTO card_invoices ("userId", "cardId", "referenceMonth", "referenceYear", "totalAmount", "dueDate", "closingDate", status)
         VALUES ($1, $2, $3, $4, 0, $5, $6, $7)
         ON CONFLICT ("cardId", "referenceMonth", "referenceYear") DO NOTHING`,
        [userId, card.id, month, year, dueDate, closingDate, status]
    )
    const { rows: [invoice] } = await query(
        'SELECT id FROM card_invoices WHERE "cardId" = $1 AND "referenceMonth" = $2 AND "referenceYear" = $3 AND "userId" = $4',
        [card.id, month, year, userId]
    )
    return invoice ? invoice.id : null
}

/**
 * Deixa a compra do Extrato (linha atual de finance_transactions) na fatura certa:
 * cria o item, move de fatura quando a data ou o cartão mudam, e tira da fatura
 * quando deixa de ser compra no cartão. Compras que vieram de fatura importada
 * não são mexidas aqui (a fatura é quem manda nelas).
 */
async function syncStatementPurchase(query, tx) {
    if (!tx || !tx.id || !tx.userId) return

    let linked = null
    if (tx.invoice_item_id) {
        const { rows: [item] } = await query(
            'SELECT id, "invoiceId", origin FROM invoice_items WHERE id = $1 AND "userId" = $2',
            [tx.invoice_item_id, tx.userId]
        )
        linked = item || null
        if (linked && linked.origin !== 'STATEMENT') return
    }

    const card = isCardPurchase(tx)
        ? (await query('SELECT id, "closingDay", "dueDate" FROM credit_cards WHERE id = $1 AND "userId" = $2', [tx.cardId, tx.userId])).rows[0]
        : null
    const billingISO = isoDate(tx.billing_date) || isoDate(tx.date)

    if (!card || !billingISO) {
        // Deixou de ser compra no cartão (mudou a forma de pagamento, por exemplo)
        if (linked) {
            await query('UPDATE finance_transactions SET invoice_item_id = NULL WHERE id = $1 AND "userId" = $2', [tx.id, tx.userId])
            await query('DELETE FROM invoice_items WHERE id = $1 AND "userId" = $2', [linked.id, tx.userId])
            await refreshInvoice(query, linked.invoiceId)
        }
        return
    }

    const invoiceId = await findOrCreateInvoice(query, tx.userId, card, billingISO)
    if (!invoiceId) return
    const fields = [tx.description || 'Compra no cartão', Number(tx.amount), isoDate(tx.date), tx.categoryId || null]

    if (linked) {
        await query(
            `UPDATE invoice_items SET "invoiceId" = $1, description = $2, amount = $3, "transactionDate" = $4, "categoryId" = $5
             WHERE id = $6 AND "userId" = $7`,
            [invoiceId, ...fields, linked.id, tx.userId]
        )
        if (linked.invoiceId !== invoiceId) await refreshInvoice(query, linked.invoiceId)
    } else {
        const { rows: [item] } = await query(
            `INSERT INTO invoice_items ("invoiceId", "userId", description, amount, "transactionDate", "categoryId", "isConfirmed", origin)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'STATEMENT') RETURNING id`,
            [invoiceId, tx.userId, ...fields]
        )
        await query('UPDATE finance_transactions SET invoice_item_id = $1 WHERE id = $2 AND "userId" = $3', [item.id, tx.id, tx.userId])
    }
    await recalcInvoiceTotal(query, invoiceId)
}

/** Depois de excluir compras do Extrato: tira das faturas os itens que nasceram delas. */
async function removeStatementItems(query, userId, itemIds) {
    const ids = [...new Set((itemIds || []).filter(Boolean))]
    if (!ids.length) return
    const { rows } = await query(
        `DELETE FROM invoice_items WHERE id = ANY($1::int[]) AND "userId" = $2 AND origin = 'STATEMENT'
         RETURNING "invoiceId"`,
        [ids, userId]
    )
    for (const invoiceId of new Set(rows.map(r => r.invoiceId))) await refreshInvoice(query, invoiceId)
}

/**
 * Compras no cartão lançadas pelo Extrato antes desta correção (ou que falharam ao
 * entrar na fatura): coloca cada uma na sua fatura. Idempotente.
 */
async function linkMissingStatementPurchases(query) {
    const { rows } = await query(
        `SELECT * FROM finance_transactions
         WHERE type = 'DESPESA' AND "paymentMethod" = $1 AND "cardId" IS NOT NULL
           AND invoice_item_id IS NULL AND COALESCE(status, 'PAID') <> 'PENDING'
         ORDER BY id
         LIMIT 5000`,
        [CARD_METHOD]
    )
    let linked = 0
    for (const tx of rows) {
        try {
            await syncStatementPurchase(query, tx)
            linked++
        } catch (err) {
            console.warn(`[cardInvoiceLink] compra ${tx.id} não entrou na fatura: ${err.message}`)
        }
    }
    return linked
}

module.exports = {
    CARD_METHOD,
    isCardPurchase,
    closingDateFor,
    syncStatementPurchase,
    removeStatementItems,
    linkMissingStatementPurchases
}
