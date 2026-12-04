import { useCallback, useEffect, useState } from 'react'
import { Megaphone, TrendingUp, CheckCircle2, AlertTriangle, Save, ExternalLink, Info, Newspaper } from 'lucide-react'
import Select from '../../components/ui/Select'
import { showToast } from '../../utils/toast'
import { auth, getJson, coverOf } from '../../components/blog/blogShared'
import './AdminPages.css'
import { PostsList, PostEditor } from './AdminBlogPosts'
import './AdminBlog.css'

// Espaços de anúncio do blog: onde ficam (desenho), tamanho recomendado pelo Google
// e se aceita responsivo. As chaves são as mesmas do componente AdSlot.
const SLOTS = [
    { key: 'blog-topo', name: 'Topo', where: 'Abaixo do cabeçalho da lista de artigos (no artigo, o texto vem primeiro).', page: 'list', area: 'top',
      sizes: ['728 × 90 (computador)', '320 × 100 (celular)'], responsive: 'Recomendado', format: 'horizontal' },
    { key: 'lista-entre', name: 'Entre os artigos', where: 'Na lista, depois do 4º artigo, na largura da coluna.', page: 'list', area: 'feed',
      sizes: ['In-feed (fluido)', '336 × 280'], responsive: 'Recomendado', format: 'fluid' },
    { key: 'artigo-meio', name: 'Dentro do artigo', where: 'Depois do 2º parágrafo do texto.', page: 'post', area: 'inarticle',
      sizes: ['In-article (fluido)'], responsive: 'Recomendado', format: 'fluid' },
    { key: 'artigo-fim', name: 'Fim do artigo', where: 'Depois do texto e do compartilhar, antes de "Leia também".', page: 'post', area: 'end',
      sizes: ['336 × 280', '300 × 250 (celular)'], responsive: 'Opcional', format: 'rectangle' },
    { key: 'lateral-1', name: 'Lateral', where: 'Abaixo de "Mais lidos". Só no computador.', page: 'both', area: 'side1',
      sizes: ['300 × 250'], responsive: 'Não (tamanho fixo)', format: null },
    { key: 'lateral-2', name: 'Lateral fixa', where: 'Fim da lateral, fica parado ao rolar. Só no computador.', page: 'both', area: 'side2',
      sizes: ['300 × 600'], responsive: 'Não (tamanho fixo)', format: null },
]
const TYPE_OPTIONS = [
    { value: 'off', label: 'Desligado (o espaço some)' },
    { value: 'adsense', label: 'Google AdSense' },
    { value: 'house', label: 'Banner próprio (imagem e link)' },
]
const PERIOD_OPTIONS = [
    { value: '7d', label: 'Últimos 7 dias' },
    { value: '30d', label: 'Últimos 30 dias' },
    { value: '12m', label: 'Últimos 12 meses' },
    { value: 'all', label: 'Desde o início' },
]

// Lê o código colado do AdSense e guarda só os dados do bloco (nunca o código em si)
export function parseAdsense(code) {
    const get = (attr) => (String(code).match(new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`)) || [])[1]
    const client = get('data-ad-client') || (String(code).match(/client=(ca-pub-\d+)/) || [])[1]
    const slot = get('data-ad-slot')
    const format = get('data-ad-format') || null
    const layout = get('data-ad-layout') || get('data-ad-layout-key') || null
    const responsive = get('data-full-width-responsive') === 'true'
    if (!slot || !/^\d{8,12}$/.test(slot)) return { error: 'Não achei o número do bloco (data-ad-slot) no código.' }
    if (client && !/^ca-pub-\d{16}$/.test(client)) return { error: 'O ID do editor (ca-pub-…) não parece certo.' }
    if (format && !/^(auto|fluid|rectangle|horizontal|vertical)$/.test(format)) return { error: `Formato "${format}" não reconhecido.` }
    if (layout && !/^[-+a-z0-9,]{1,60}$/i.test(layout)) return { error: 'Layout do bloco não reconhecido.' }
    return { client, slot, format, layout, responsive }
}

function PageMap({ page, area }) {
    // Desenho simples da página com o espaço em destaque
    const on = (a) => (a === area ? 'is-on' : '')
    const post = page === 'post'
    return (
        <svg className="abg-map" viewBox="0 0 200 150" role="img" aria-label={`Posição na página ${post ? 'do artigo' : 'da lista'}`}>
            <rect x="0" y="0" width="200" height="150" rx="10" className="abg-map__bg" />
            <rect x="10" y="8" width="180" height="10" rx="3" className="abg-map__bar" />
            {!post && <rect x="34" y="24" width="96" height="9" rx="2" className={`abg-map__slot ${on('top')}`} />}
            {post ? (
                <>
                    <rect x="10" y="38" width="120" height="26" rx="3" className="abg-map__img" />
                    <rect x="10" y="68" width="120" height="4" rx="2" className="abg-map__line" />
                    <rect x="10" y="75" width="104" height="4" rx="2" className="abg-map__line" />
                    <rect x="10" y="83" width="120" height="12" rx="3" className={`abg-map__slot ${on('inarticle')}`} />
                    <rect x="10" y="99" width="120" height="4" rx="2" className="abg-map__line" />
                    <rect x="10" y="106" width="96" height="4" rx="2" className="abg-map__line" />
                    <rect x="36" y="115" width="68" height="16" rx="3" className={`abg-map__slot ${on('end')}`} />
                    <rect x="10" y="135" width="120" height="8" rx="2" className="abg-map__img" />
                </>
            ) : (
                <>
                    <rect x="10" y="38" width="120" height="28" rx="3" className="abg-map__img" />
                    <rect x="10" y="70" width="58" height="24" rx="3" className="abg-map__img" />
                    <rect x="72" y="70" width="58" height="24" rx="3" className="abg-map__img" />
                    <rect x="10" y="98" width="120" height="12" rx="3" className={`abg-map__slot ${on('feed')}`} />
                    <rect x="10" y="114" width="58" height="24" rx="3" className="abg-map__img" />
                    <rect x="72" y="114" width="58" height="24" rx="3" className="abg-map__img" />
                </>
            )}
            <rect x="138" y="38" width="52" height="34" rx="3" className="abg-map__box" />
            <rect x="138" y="76" width="52" height="22" rx="3" className={`abg-map__slot ${on('side1')}`} />
            <rect x="138" y="102" width="52" height="40" rx="3" className={`abg-map__slot ${on('side2')}`} />
        </svg>
    )
}

function SlotCard({ slot, value, onSaved, sampleSlug }) {
    const [type, setType] = useState(value?.type || 'off')
    const [code, setCode] = useState('')
    const [house, setHouse] = useState({ image: value?.image || '', href: value?.href || '', alt: value?.alt || '' })
    const [saving, setSaving] = useState(false)
    const parsed = type === 'adsense' && code.trim() ? parseAdsense(code) : null
    const dirty = type !== (value?.type || 'off') || (type === 'adsense' && code.trim() !== '') ||
        (type === 'house' && (house.image !== (value?.image || '') || house.href !== (value?.href || '') || house.alt !== (value?.alt || '')))

    const save = async () => {
        let parsedKeep = false
        if (type === 'adsense' && !parsed && value?.type === 'adsense') parsedKeep = true
        if (type === 'adsense' && !parsedKeep && (!parsed || parsed.error)) return showToast(parsed?.error || 'Cole o código do bloco do AdSense.', 'error')
        if (type === 'house' && (!house.image || !house.href || !house.alt)) return showToast('Preencha imagem, link e texto do banner.', 'error')
        setSaving(true)
        try {
            // Só os dados do bloco vão para o servidor (que confere de novo); o código colado não é guardado
            const body = type === 'adsense' ? { type, ...(parsedKeep ? value : parsed), error: undefined } : type === 'house' ? { type, ...house } : { type }
            const res = await fetch(`/api/admin/blog/ads/${slot.key}`, { method: 'PUT', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            const out = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(out.message || 'Não deu para salvar.')
            showToast(type === 'off' ? `"${slot.name}" desligado.` : `"${slot.name}" salvo.`, 'success')
            onSaved(slot.key, out.slot || body)
            setCode('')
        } catch (e) {
            showToast(e.message, 'error')
        } finally {
            setSaving(false)
        }
    }

    const id = `abg-${slot.key}`
    return (
        <article className={`abg-slot${type === 'off' ? ' is-off' : ''}`}>
            <div className="abg-slot__map">
                <PageMap page={slot.page === 'post' ? 'post' : 'list'} area={slot.area} />
                <span className="abg-slot__pages">{slot.page === 'both' ? 'Lista e artigo' : slot.page === 'post' ? 'Artigo' : 'Lista de artigos'}</span>
            </div>
            <div className="abg-slot__body">
                <div className="abg-slot__top">
                    <h3>{slot.name}</h3>
                    <span className={`abg-tag abg-tag--${type}`}>{type === 'off' ? 'Desligado' : type === 'adsense' ? 'AdSense' : 'Banner próprio'}</span>
                </div>
                <p className="abg-slot__where">{slot.where}</p>
                <dl className="abg-specs">
                    <div><dt>Tamanho</dt><dd>{slot.sizes.map((s) => <span key={s} className="abg-size">{s}</span>)}</dd></div>
                    <div><dt>Responsivo</dt><dd>{slot.responsive}</dd></div>
                </dl>
                <label className="abg-field" htmlFor={`${id}-type`}><span>O que mostrar</span></label>
                <Select id={`${id}-type`} variant="field" value={type} onChange={setType} options={TYPE_OPTIONS} />
                {type === 'adsense' && (
                    <div className="abg-field">
                        <label htmlFor={`${id}-code`}>Código do bloco (copiado do AdSense)</label>
                        {value?.type === 'adsense' && value.slot && !code && <p className="abg-ok"><CheckCircle2 size={16} aria-hidden="true" />Salvo: bloco {value.slot}{value.format ? `, formato ${value.format}` : ', tamanho fixo'}. Cole um código novo para trocar.</p>}
                        <textarea id={`${id}-code`} rows={5} spellCheck="false" value={code} onChange={(e) => setCode(e.target.value)}
                            placeholder={'<ins class="adsbygoogle" data-ad-client="ca-pub-…" data-ad-slot="…" …></ins>'} />
                        {parsed && !parsed.error && (
                            <p className="abg-ok"><CheckCircle2 size={16} aria-hidden="true" />Bloco {parsed.slot}{parsed.format ? `, formato ${parsed.format}` : ', tamanho fixo'}{parsed.responsive ? ', responsivo' : ''}. Só esses dados são guardados.</p>
                        )}
                        {parsed?.error && <p className="abg-err" role="alert"><AlertTriangle size={16} aria-hidden="true" />{parsed.error}</p>}
                        {slot.format && <small>No AdSense, crie um bloco de display{slot.format === 'fluid' ? (slot.area === 'feed' ? ' "In-feed"' : ' "In-article"') : ''} {slot.responsive === 'Recomendado' ? 'responsivo' : ''} com {slot.sizes[0]}.</small>}
                    </div>
                )}
                {type === 'house' && (
                    <div className="abg-house">
                        <label className="abg-field">Imagem (endereço https ou do site)<input value={house.image} onChange={(e) => setHouse({ ...house, image: e.target.value })} placeholder="/banners/planos-300x250.webp" /></label>
                        <label className="abg-field">Link ao clicar<input value={house.href} onChange={(e) => setHouse({ ...house, href: e.target.value })} placeholder="/planos" /></label>
                        <label className="abg-field">Texto da imagem (para leitores de tela)<input value={house.alt} maxLength={120} onChange={(e) => setHouse({ ...house, alt: e.target.value })} placeholder="Conheça os planos do EuSempreMEI" /></label>
                        <small>Use uma imagem com {slot.sizes[0].split(' (')[0]} (ou o dobro, para telas nítidas).</small>
                    </div>
                )}
                <div className="abg-actions">
                    {slot.page === 'post' && !sampleSlug ? (
                        <span className="abg-slot__hint">Publique um artigo para ver este espaço.</span>
                    ) : (
                        <a className="abg-link" href={`/blog${slot.page === 'post' ? `/${sampleSlug}` : ''}?anuncios=previa`} target="_blank" rel="noopener noreferrer">Ver na página<ExternalLink size={14} aria-hidden="true" /></a>
                    )}
                    <button type="button" className="abg-btn abg-btn--primary" onClick={save} disabled={saving || !dirty}><Save size={16} aria-hidden="true" />{saving ? 'Salvando…' : 'Salvar'}</button>
                </div>
            </div>
        </article>
    )
}

export default function AdminBlog() {
    const [tab, setTab] = useState('posts')
    const [editing, setEditing] = useState(null) // null = lista; 'new' = artigo novo; número = id
    const [sampleSlug, setSampleSlug] = useState('')
    const onPosts = useCallback((posts) => {
        const live = posts.find((p) => p.status === 'published' && !p.scheduled)
        setSampleSlug(live ? live.slug : '')
    }, [])
    const [ads, setAds] = useState(null)
    const [pop, setPop] = useState(null)
    const [period, setPeriod] = useState('7d')
    const [failed, setFailed] = useState(false)

    const load = useCallback(() => {
        setFailed(false)
        getJson('/api/admin/blog/ads', { admin: true }).then(setAds).catch(() => setFailed(true))
        getJson('/api/admin/blog/popular', { admin: true }).then((b) => { setPop(b); setPeriod(b.period || '7d') }).catch(() => setFailed(true))
    }, [])
    useEffect(() => { load() }, [load])

    const savePeriod = async (p) => {
        setPeriod(p)
        try {
            const res = await fetch('/api/admin/blog/popular', { method: 'PUT', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ period: p }) })
            if (!res.ok) throw new Error()
            setPop(await getJson(`/api/admin/blog/popular`, { admin: true }))
            showToast('Período dos "Mais lidos" salvo.', 'success')
        } catch (_) { showToast('Não deu para salvar o período.', 'error') }
    }

    const on = ads ? SLOTS.filter((s) => ads.slots?.[s.key] && ads.slots[s.key].type !== 'off').length : 0
    return (
        <div className="abg adm-light">
            <header className="abg-head">
                <h1>Blog e anúncios</h1>
                <p>Artigos, espaços de anúncio e a lista dos mais lidos.</p>
            </header>

            <div className="abg-tabs" role="tablist" aria-label="Blog">
                <button type="button" role="tab" aria-selected={tab === 'posts'} className={tab === 'posts' ? 'is-active' : ''} onClick={() => setTab('posts')}><Newspaper size={16} aria-hidden="true" />Artigos</button>
                <button type="button" role="tab" aria-selected={tab === 'ads'} className={tab === 'ads' ? 'is-active' : ''} onClick={() => setTab('ads')}><Megaphone size={16} aria-hidden="true" />Anúncios</button>
                <button type="button" role="tab" aria-selected={tab === 'pop'} className={tab === 'pop' ? 'is-active' : ''} onClick={() => setTab('pop')}><TrendingUp size={16} aria-hidden="true" />Mais lidos</button>
            </div>

            {tab === 'posts' && (editing === null
                ? <PostsList onEdit={(id) => setEditing(id)} onNew={() => setEditing('new')} onChanged={onPosts} />
                : <PostEditor key={editing} id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />)}

            {failed && tab !== 'posts' && <p className="abg-err" role="alert"><AlertTriangle size={16} aria-hidden="true" />Não deu para carregar. <button type="button" className="abg-inline" onClick={load}>Tentar de novo</button></p>}

            {tab === 'ads' && ads && (
                <>
                    <section className="abg-pub">
                        <div>
                            <h2>Conta do AdSense</h2>
                            {ads.client ? (
                                <p>ID do editor <code>{ads.client}</code>. O arquivo <code>ads.txt</code> é gerado sozinho com ele. {on} de {SLOTS.length} espaços ligados.</p>
                            ) : (
                                <p>Nenhum bloco do AdSense salvo ainda. O ID do editor (ca-pub-…) é lido do primeiro código colado, e o <code>ads.txt</code> é gerado sozinho.</p>
                            )}
                        </div>
                        <a className="abg-btn" href="https://www.google.com/adsense/" target="_blank" rel="noopener noreferrer">Abrir o AdSense<ExternalLink size={14} aria-hidden="true" /></a>
                    </section>
                    <p className="abg-note"><Info size={18} aria-hidden="true" />
                        Os anúncios aparecem só no blog, nunca na área logada. Espaço desligado não ocupa lugar na página. O código colado não é executado: o site guarda só o número do bloco e monta o anúncio sozinho.
                    </p>
                    <div className="abg-slots">
                        {SLOTS.map((s) => <SlotCard key={s.key} slot={s} sampleSlug={sampleSlug} value={ads.slots?.[s.key]} onSaved={(k, v) => setAds((a) => ({ ...a, slots: { ...a.slots, [k]: v } }))} />)}
                    </div>
                </>
            )}

            {tab === 'pop' && pop && (
                <section className="abg-card">
                    <div className="abg-pop-head">
                        <div>
                            <h2>Mais lidos na lateral do blog</h2>
                            <p>Os 5 artigos com mais leituras no período. Uma leitura conta uma vez por visita, sem cookie.</p>
                        </div>
                        <div className="abg-field abg-field--inline">
                            <label htmlFor="abg-period">Período</label>
                            <Select id="abg-period" variant="field" value={period} onChange={savePeriod} options={PERIOD_OPTIONS} />
                        </div>
                    </div>
                    {pop.posts.length === 0 && <p className="abg-help">Ainda não há artigos publicados. Quando houver, os 5 mais lidos aparecem aqui.</p>}
                    <ol className="abg-pop">
                        {pop.posts.slice(0, 5).map((p, i) => (
                            <li key={p.slug}>
                                <span className="abg-pop__n">{i + 1}</span>
                                <img src={coverOf(p)} alt="" width="96" height="54" />
                                <span className="abg-pop__t">{p.title}</span>
                                <span className="abg-pop__v">{new Intl.NumberFormat('pt-BR').format(p.views)} leituras</span>
                            </li>
                        ))}
                    </ol>
                </section>
            )}
        </div>
    )
}
