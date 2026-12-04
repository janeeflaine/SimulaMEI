/**
 * Colunas novas que as rotas usam. Ficam aqui (e não só no init do db.js) porque
 * na Vercel o init roda sem ninguém esperar: o servidor responde e congela, e a
 * preparação pode não terminar. Em 14/11/2026 a coluna "transferId" não foi
 * criada e salvar, excluir e transferir davam erro 500.
 *
 * ensureSchema (db.js) confere estas colunas uma vez por servidor, antes do primeiro
 * pedido, e roda só o que falta. Tudo idempotente: o init também chama as mesmas funções.
 */

const alertSentKey = async (q) => {
    await q('ALTER TABLE user_alerts ADD COLUMN IF NOT EXISTS "lastSentKey" TEXT')
}

// Transferência: os dois lados ligados por "transferId"; as antigas pelo par gravado
// em seguida (saída id N, entrada id N+1, mesma pessoa, data e valor); cada lado com
// o tipo da sua carteira
const transferLinks = async (q) => {
    await q('ALTER TABLE finance_transactions ADD COLUMN IF NOT EXISTS "transferId" TEXT')
    await q('CREATE INDEX IF NOT EXISTS idx_finance_transactions_transfer ON finance_transactions ("transferId") WHERE "transferId" IS NOT NULL')
    await q(`
        WITH pairs AS (
          SELECT d.id AS out_id, r.id AS in_id
          FROM finance_transactions d
          JOIN finance_transactions r
            ON r.id = d.id + 1 AND r."userId" = d."userId" AND r.amount = d.amount AND r.date = d.date
           AND r.type = 'RECEITA' AND r."paymentMethod" = 'Transferência' AND r."transferId" IS NULL
          WHERE d.type = 'DESPESA' AND d."paymentMethod" = 'Transferência' AND d."transferId" IS NULL
        )
        UPDATE finance_transactions t SET "transferId" = 'old-' || p.out_id
        FROM pairs p WHERE t.id IN (p.out_id, p.in_id)
    `)
    await q(`
        UPDATE finance_transactions t
        SET target = CASE b."account_type" WHEN 'PJ' THEN 'BUSINESS' ELSE 'PERSONAL' END
        FROM business_units b
        WHERE b.id = t."business_unit_id" AND b."ownerId" = t."userId"
          AND t."paymentMethod" = 'Transferência'
          AND t.target IS DISTINCT FROM (CASE b."account_type" WHEN 'PJ' THEN 'BUSINESS' ELSE 'PERSONAL' END)
    `)
}

// Limite do MEI por ano (LC 238/2026); linhas antigas ficam com o ano em que foram gravadas
const meiLimitYear = async (q) => {
    await q('ALTER TABLE mei_limits ADD COLUMN IF NOT EXISTS year INTEGER')
    await q(`UPDATE mei_limits SET year = EXTRACT(YEAR FROM COALESCE("updatedAt", NOW()) AT TIME ZONE 'America/Sao_Paulo')::int WHERE year IS NULL`)
}

// Salário mínimo gravado pelo admin em Regras de Cálculo (vazio: vale o da lei, logic/meiTax.js)
const rulesMinimumWage = async (q) => {
    await q('ALTER TABLE calculation_rules ADD COLUMN IF NOT EXISTS "minimumWage" REAL')
}

// Acesso: tentativas de senha e de "Esqueci a senha" contadas no banco (valem para
// todos os servidores da Vercel), colunas do link de nova senha (antes criadas a cada
// pedido de "Esqueci a senha") e busca do e-mail sem diferença de maiúsculas
const authAttempts = async (q) => {
    await q(`CREATE TABLE IF NOT EXISTS auth_attempts (
        id BIGSERIAL PRIMARY KEY,
        kind TEXT NOT NULL,
        key TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await q('CREATE INDEX IF NOT EXISTS idx_auth_attempts_lookup ON auth_attempts (kind, key, created_at)')
    await q('ALTER TABLE users ADD COLUMN IF NOT EXISTS "resetPasswordToken" TEXT')
    await q('ALTER TABLE users ADD COLUMN IF NOT EXISTS "resetPasswordExpires" TIMESTAMP')
    await q('CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email))')
    // Supabase: tabela só para o servidor, como as outras (sem efeito fora do Supabase)
    try { await q('ALTER TABLE auth_attempts ENABLE ROW LEVEL SECURITY') } catch (_) { /* sem permissão: segue */ }
}

// Teste grátis: e-mails (só o SHA-256) que já usaram o teste, para não repetir
// depois de excluir a conta e criar de novo (utils/trial.js)
const trialClaims = async (q) => {
    await q(`CREATE TABLE IF NOT EXISTS trial_claims (
        email_hash TEXT PRIMARY KEY,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
}

// Teste grátis com e-mail confirmado e um teste por aparelho (utils/trial.js): link de
// confirmação (só o SHA-256), aparelho do cadastro (só o SHA-256) e aparelhos que já usaram
const trialVerification = async (q) => {
    await q('ALTER TABLE users ADD COLUMN IF NOT EXISTS "emailVerifiedAt" TIMESTAMPTZ')
    await q('ALTER TABLE users ADD COLUMN IF NOT EXISTS "emailVerifyTokenHash" TEXT')
    await q('ALTER TABLE users ADD COLUMN IF NOT EXISTS "emailVerifyExpiresAt" TIMESTAMPTZ')
    await q('ALTER TABLE users ADD COLUMN IF NOT EXISTS "trialDeviceHash" TEXT')
    await q('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_verify_token ON users ("emailVerifyTokenHash") WHERE "emailVerifyTokenHash" IS NOT NULL')
    await q(`CREATE TABLE IF NOT EXISTS trial_device_claims (
        device_hash TEXT PRIMARY KEY,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    // Supabase: tabela só para o servidor, como as outras (sem efeito fora do Supabase)
    try { await q('ALTER TABLE trial_device_claims ENABLE ROW LEVEL SECURITY') } catch (_) { /* sem permissão: segue */ }
}

// WhatsApp: memória curta da conversa (últimas mensagens, apagada em 10 minutos ou após
// a ação). Sem as colunas o VINCULAR de um número dava erro (utils/whatsappBot.js).
const whatsappChatContext = async (q) => {
    await q('ALTER TABLE whatsapp_links ADD COLUMN IF NOT EXISTS "chatContext" TEXT')
    await q('ALTER TABLE whatsapp_links ADD COLUMN IF NOT EXISTS "chatContextExpiresAt" TIMESTAMP')
}

// Compras no cartão lançadas pelo Extrato entram na fatura do cartão (utils/cardInvoiceLink.js):
// "origin" diz de onde veio o item (INVOICE = fatura importada, STATEMENT = Extrato) e as
// compras já lançadas antes desta correção são colocadas nas suas faturas
const statementCardItems = async (q) => {
    await q(`ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS origin TEXT DEFAULT 'INVOICE'`)
    await q('CREATE INDEX IF NOT EXISTS idx_finance_transactions_invoice_item ON finance_transactions (invoice_item_id) WHERE invoice_item_id IS NOT NULL')
    await require('./cardInvoiceLink').linkMissingStatementPurchases(q)
}

// Blog (/blog): artigos, imagens enviadas pelo admin e leituras por dia (sem dado pessoal:
// só o artigo, o dia e quantas leituras). As configurações dos anúncios e do "Mais lidos"
// ficam em system_settings (blog_ads e blog_popular_period).
const blogTables = async (q) => {
    await q(`CREATE TABLE IF NOT EXISTS blog_posts (
        id SERIAL PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        old_slugs TEXT[] NOT NULL DEFAULT '{}',
        title TEXT NOT NULL,
        seo_title TEXT,
        seo_description TEXT,
        lead TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL,
        cover_url TEXT,
        cover_alt TEXT,
        content_html TEXT NOT NULL DEFAULT '',
        toc JSONB NOT NULL DEFAULT '[]',
        sources JSONB NOT NULL DEFAULT '[]',
        author TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
        featured BOOLEAN NOT NULL DEFAULT FALSE,
        read_minutes INTEGER NOT NULL DEFAULT 1,
        published_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    )`)
    await q('CREATE INDEX IF NOT EXISTS idx_blog_posts_public ON blog_posts (status, published_at DESC)')
    await q('CREATE INDEX IF NOT EXISTS idx_blog_posts_old_slugs ON blog_posts USING GIN (old_slugs)')
    await q(`CREATE TABLE IF NOT EXISTS blog_images (
        id TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        data BYTEA NOT NULL,
        bytes INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    )`)
    await q(`CREATE TABLE IF NOT EXISTS blog_post_views (
        post_id INTEGER NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        views INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (post_id, day)
    )`)
    // Supabase: tabelas só para o servidor, como as outras (sem efeito fora do Supabase)
    for (const t of ['blog_posts', 'blog_images', 'blog_post_views']) {
        try { await q(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`) } catch (_) { /* sem permissão: segue */ }
    }
}

const UPGRADES = [
    { table: 'user_alerts', column: 'lastSentKey', run: alertSentKey },
    { table: 'finance_transactions', column: 'transferId', run: transferLinks },
    { table: 'mei_limits', column: 'year', run: meiLimitYear },
    { table: 'calculation_rules', column: 'minimumWage', run: rulesMinimumWage },
    { table: 'auth_attempts', column: 'key', run: authAttempts },
    { table: 'trial_claims', column: 'email_hash', run: trialClaims },
    { table: 'whatsapp_links', column: 'chatContextExpiresAt', run: whatsappChatContext },
    { table: 'invoice_items', column: 'origin', run: statementCardItems },
    // A tabela das leituras é criada por último: é a marca de que as três do blog existem
    { table: 'blog_post_views', column: 'views', run: blogTables },
    // Por último: a tabela é a marca de que as colunas de users também foram criadas
    { table: 'trial_device_claims', column: 'device_hash', run: trialVerification }
]

// Roda só as que faltam (uma consulta rápida quando já está tudo certo)
async function applyMissing(q) {
    const { rows } = await q(
        `SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = ANY($1::text[]) AND column_name = ANY($2::text[])`,
        [UPGRADES.map(u => u.table), UPGRADES.map(u => u.column)]
    )
    const have = new Set(rows.map(r => `${r.table_name}.${r.column_name}`))
    const ran = []
    for (const u of UPGRADES) {
        if (have.has(`${u.table}.${u.column}`)) continue
        await u.run(q)
        ran.push(`${u.table}.${u.column}`)
    }
    return ran
}

module.exports = { alertSentKey, transferLinks, meiLimitYear, rulesMinimumWage, authAttempts, trialClaims, trialVerification, whatsappChatContext, statementCardItems, blogTables, applyMissing, UPGRADES }
