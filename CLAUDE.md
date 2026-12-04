# EuSempreMEI (SimulaMEI)

Atualizado em 04/12/2026 (horário de Brasília).

## Regras do dono (valem sempre)
- **Commit só quando o dono pedir. O push é sempre do dono** (a Vercel publica a partir do GitHub).
- Nunca consultar o banco de produção.
- Nunca pedir nem aceitar no chat tokens ou chaves (`sk_`, `whsec_`, App Secret da Meta, token do WhatsApp).
- Não commitar `.env`.
- `git add` só dos arquivos mexidos. Há arquivos que só mudaram o fim de linha (CRLF na pasta, LF no repositório): nunca entram. Antes de gravar, conferir o fim de linha no HEAD (`git show HEAD:<arquivo> | file -`) e gravar igual.
- Mensagem de commit em português, no formato `feat(...)`, `fix(...)`, `chore(...)`, com as linhas de coautoria.
- Sempre testar no celular antes de entregar: 320, 360, 390, 412 e 430px, Galaxy Tab S4, iPad Mini, iPad Pro 11 deitado e computador. Conferir rolagem lateral, texto vazando da caixa, botões com pelo menos 44px no toque, e olhar o print do 320px.
- Antes de mexer em tela, ler `claude/design-do-site.md` (documento do Projeto no Claude). O que ficou para depois está em `claude/pendencias-redesenho.md`.

## Testes e build
- Servidor: `cd server && npx jest` (roda no shell do computador do dono).
- Calculadora de margem: `node --test client/src/utils/margin.test.js` (sem dependências).
- Client: o `node_modules` da pasta é do Windows. O build (`npx vite build`) roda numa cópia do `client` com `npm install`.
- **CSS novo:** `client/src/utils/cssOrder.js` põe cada CSS no lugar da lista `ORDER`. Arquivo fora da lista entra junto com o CSS das páginas, antes do `UserLayout`, `AdminLayout` e `main.css`. A calculadora (`pages/ProfitMargin.css`) está fora da lista e foi testada assim.

## Calculadora de margem de lucro (04/12/2026, commit ea73d8b)
- Página pública `/calculadora-de-margem`: `client/src/pages/ProfitMargin.jsx` e `ProfitMargin.css`, com prefixo `.mrg-` dentro de `.margem`. As contas ficam em `client/src/utils/margin.js`, com testes em `margin.test.js`.
- **Contas:**
  - custo total = produto + frete + outros custos;
  - preço = custo total × (1 + marcação);
  - taxas = preço × % (maquininha, marketplace);
  - lucro = preço − custo total − taxas;
  - margem = lucro ÷ preço;
  - margem → marcação = 1 ÷ (1 − margem − taxas) − 1.
- Marcação, margem e preço de venda são ligados: mudar um recalcula os outros. Preço abaixo do custo mostra prejuízo.
- A barra vai de 0 a 300%. O campo aceita até 10.000%.
- Ao mexer na barra sobem moedinhas 💰. Foi pedido do dono, uma exceção à regra de não usar emoji. Ficam no máximo 14 na tela e nenhuma aparece com "reduzir movimento" ligado.
- **Meta do mês:** mostra as vendas por mês, o faturamento e o uso do limite do MEI do ano (`GET /api/simulate/limits`, com o limite da lei enquanto não responde).
- **Onde aparece:**
  - menu do topo sem login ("Margem");
  - menu Finanças com login ("Calculadora de margem");
  - rodapé;
  - `client/public/sitemap.xml`.

## Blog do EuSempreMEI (no ar desde 04/12/2026)

### Decisões do dono
- Blog dentro do site: `/blog` (lista) e `/blog/:slug` (artigo), no padrão visual do site (Inter, azul-marinho #12284A, fundo #F6F8FA, linhas #E3E8EF, verde #10B981/#047857).
- Os artigos são escritos pelo Claude (rascunho em doc), e o dono posta pelo editor do Admin.
- Espaços de anúncio com tamanhos padrão do Google; código trocado no Admin > Blog e anúncios.
- "Mais lidos" (top 5) na lateral; o admin escolhe o período (7 dias, 30 dias, 12 meses ou desde o início).

### Onde está
- **Site:** `client/src/pages/blog/BlogHome.jsx`, `BlogPost.jsx`, `Blog.css` (`.blg-`).
- **Componentes:** `client/src/components/blog/` (`AdSlot`, `AdsContext`, `PostCard`, `PopularPosts`, `BlogCta`, `blogShared.js`).
  - `blogShared.js` traz categorias, datas e a capa desenhada quando falta imagem.
  - `setPageMeta` põe `max-image-preview:large` também na navegação dentro do site.
- **Admin:** `client/src/pages/admin/AdminBlog.jsx` + `AdminBlog.css` (`.abg-`), em `/admin/blog` (menu "Conteúdo > Blog e anúncios").
- **Servidor:** `server/routes/blog.routes.js` e `server/utils/blogContent.js`.
  - O `api/index.js` serve `/blog` e `/blog/:slug` como página HTML pronta: title, description, canonical, og:image 1200 × 675, `max-image-preview:large` e JSON-LD.
  - Também serve `/blog/feed.xml`, `/blog-sitemap.xml` e `/ads.txt`.
  - Se o blog falhar ao carregar, só o blog fica desligado (816ef8f).
- **Rotas públicas** (`/api/blog`):
  - `GET /posts`
  - `GET /posts/:slug`
  - `POST /posts/:slug/view` (com limite por IP)
  - `GET /popular`
  - `GET /ads`
  - `GET /images/:id`
- **Rotas do admin** (`/api/admin/blog`):
  - `GET/POST /posts`, `GET/PUT/DELETE /posts/:id`
  - `POST /images` (o navegador reduz a imagem para WebP; a capa sai recortada em 1200 × 675)
  - `GET /ads`, `PUT /ads/:slot`
  - `GET/PUT /popular`
- **Testes:** `server/tests/blog.routes.test.js`.
- **Categorias:** `impostos` (DAS e impostos), `limite` (Limite e faturamento), `dinheiro` (Dinheiro do MEI), `novidades` (Novidades).

### Limpeza do texto do artigo (`cleanArticleHtml` em `blogContent.js`)
- O HTML é reescrito do zero, só com as marcas permitidas:
  - texto: `p`, `h2`–`h4`, `strong`, `em`, `u`, `s`, `mark`, `sup`, `sub`, `small`, `a`, `br`, `hr`, `code`, `pre`;
  - listas e citação: `ul`, `ol`, `li`, `blockquote`;
  - tabelas: `table`, `thead`, `tbody`, `tfoot`, `tr`, `th`, `td`, `caption`;
  - imagens: `figure`, `figcaption`, `img`;
  - blocos: `div` (só com a classe `blg-callout`), **`details` e `summary`** (pergunta que abre e fecha, sem atributos).
- Todo o resto sai, com o texto escapado.
- Cada `<h2>` ganha um id e vira um item de "Neste artigo".
- No site, o DOMPurify é a segunda trava.
- O anúncio `artigo-meio` entra depois do 2º parágrafo solto. Parágrafo dentro de quadro, lista, tabela, citação ou pergunta não conta.
- Estilos que o artigo usa (`Blog.css`): quadro "Na prática" (`.blg-callout`, verde), citação (`blockquote`, borda verde e fundo claro), pergunta que abre e fecha (`details`, setinha verde) e tabelas.

### Editor de artigos (`client/src/pages/admin/AdminBlogPosts.jsx`)
- **Três abas:**
  - **Visual**, a que abre primeiro: edita como num documento. A caixa editável vira HTML do blog por `client/src/pages/admin/visualHtml.js`, que também arruma a estrutura que o Chrome monta.
  - **HTML**: a caixa de código.
  - **Ver como fica**: a prévia.
- As abas Visual e HTML mexem no mesmo texto.
- **Botões:** título, subtítulo, parágrafo, negrito, itálico, lista, lista numerada, link, quadro "Na prática", citação, pergunta que abre e fecha, tabela e imagem.
  - No Visual, a imagem pede descrição (obrigatória) e legenda.
  - A citação junta os parágrafos selecionados numa só, e um novo clique tira a citação.
  - A barra de botões e as caixas de link e imagem ficam presas no topo ao rolar.
- **Colar:** texto de um documento (Claude Docs, Google Docs, Word, página) ou em markdown vira HTML do blog (`client/src/pages/admin/pasteToBlog.js`).
  - O H1 colado fica de fora, porque vai no campo Título.
  - HTML colado como texto entra como HTML.
- **Limitação:** no Visual, o Ctrl+Z não desfaz a inserção de quadro, tabela, pergunta, imagem nem citação.
- **Campos do admin:** Título, Resumo (aparece embaixo do título e na lista), Fontes oficiais (quadro no fim do artigo), Capa (16:9, sem texto e sem logo), Categoria, Endereço, Autor, Título e Descrição para o Google, Situação, Data e Destaque.

### Espaços de anúncio (chaves do `AdSlot`)
| Chave | Onde | Tamanho |
|---|---|---|
| `blog-topo` | Abaixo do cabeçalho da lista (no artigo não tem: o texto vem primeiro) | 728 × 90 no computador, 320 × 100 no celular (responsivo) |
| `lista-entre` | Lista, depois do 4º artigo | In-feed (fluido) ou 336 × 280 |
| `artigo-meio` | Depois do 2º parágrafo solto do artigo | In-article (fluido) |
| `artigo-fim` | Depois do compartilhar, antes de "Leia também" | 336 × 280; 300 × 250 no celular |
| `lateral-1` | Lateral, abaixo de "Mais lidos" (só computador) | 300 × 250 |
| `lateral-2` | Lateral fixa ao rolar (só computador) | 300 × 600 |

Regras:
- Rótulo "Anúncios" (o AdSense só aceita "Anúncios" ou "Links patrocinados").
- Altura reservada, para a página não pular.
- Espaço desligado some da página. `?anuncios=previa` mostra os espaços vazios com o tamanho.
- Anúncio só no blog, nunca na área logada. A CSP do `vercel.json` libera o AdSense só no blog, e o script é carregado só lá.
- **Segurança:** o código colado do AdSense não é guardado nem executado. O site extrai e confere `data-ad-client` (`ca-pub-` + 16 dígitos), `data-ad-slot` (8 a 12 dígitos), `data-ad-format`, `data-ad-layout` e `data-full-width-responsive`, e monta o `<ins class="adsbygoogle">` sozinho. O servidor confere de novo.
- **Banner próprio:** imagem (https ou do site), link e texto alternativo.
- O `ads.txt` é gerado sozinho a partir do ID do editor.
- **LGPD:** aviso de cookies no blog; sem consentimento, anúncio não personalizado.

### Guia editorial (todo artigo)
1. **Pesquisa em camadas:**
   - Primeiro as fontes primárias: Planalto, Receita, PGFN, INSS, IBGE, Sebrae, ministérios.
   - Depois os estudos: SciELO, repositórios de universidades, Google Scholar.
   - Por último as notícias recentes.
   - Abrir as páginas de onde sai cada número; snippet de busca não é fonte.
2. **Ângulo único:** o artigo precisa trazer o que os 5 primeiros do Google não dizem (ganho de informação).
3. **SEO:**
   - H1 com a palavra-chave e H2/H3 respondendo às perguntas da busca.
   - Usar o termo que as pessoas buscam (Google Trends): "dívida MEI" tem busca, "perdão INSS MEI" quase nenhuma.
   - Perguntas frequentes no fim, em perguntas que abrem e fecham (`<details>`).
   - Título até 60 caracteres, descrição até 155, endereço curto.
   - Capa 1200 × 675, sem texto e sem logo. Imagem feita por IA pode ser usada; o rótulo de IA vale só para anúncio.
4. **Redação:**
   - Texto completo, citando as fontes no corpo e no quadro "Fontes oficiais".
   - O nome da fonte no texto precisa bater com a fonte da lista.
   - Autor, data de atualização e o aviso "não substitui contador/advogado" (assunto de imposto é sensível para o Google).
5. **Estilo:**
   - Ritmo variado (frases curtas e longas), tomar posição, voz ativa e analogias do dia a dia.
   - Listas irregulares misturadas com parágrafos.
   - Proibido: "no mundo atual", "em suma", "vale ressaltar", "vale lembrar", "mergulhar fundo", "desvendar", "cenário em constante evolução", "crucial", e introdução que repete o título.
6. **Experiência real:**
   - Nunca inventar caso, depoimento ou vivência.
   - Deixar `[Inserir aqui ...]` para o dono preencher com algo verdadeiro.
   - Terminar com a lista "Para completar antes de publicar".
7. **Entrega para o dono:** corpo do artigo em HTML do blog (`h2` nas seções, quadros `blg-callout`, tabelas, perguntas em `details`), sem o título, o resumo e as fontes, que têm campo próprio.
8. **Detectores de IA:** o objetivo é texto bom e útil, que é o que o Google avalia. Não há garantia sobre o resultado de nenhum detector.

### Pauta
| # | Tema | Situação |
|---|---|---|
| 1 | Dívida do MEI vai ser cancelada: pagar o atrasado agora compensa? (LC 238/2026) | **Publicado em 04/12/2026** em `/blog/divida-do-mei-vai-ser-cancelada-pagar-o-atrasado-agora-compensa` (doc "Artigo 1", https://claude.ai/artifact/VHx1gWm5hnoqNKNwKh7NzP). Falta: refazer a citação da seção "Por que tanto MEI atrasa" numa só; trocar as perguntas frequentes pelo formato que abre e fecha, se ainda estiverem em `<h3>`; conferir se o INSS decidiu sobre o tempo de contribuição. Endereço mais curto sugerido: `divida-mei-perdao-pagar-ou-esperar`. |
| 2 | Limite do MEI: R$ 110 mil em 2027 e R$ 140 mil em 2028 (as 3 faixas do art. 144-G da Res. CGSN 198 e a regra da comissão do funcionário) | Rascunho pronto (doc "Artigo 2", https://claude.ai/artifact/WpqFgZXA5EQgofzSeoz13t). Publicar em dezembro. |
| 3 | MEI com funcionário depois da LC 238 | Parte já coberta no Artigo 2; virar guia completo (eSocial, custos, substituto) |
| 4 | DAS de setembro de 2026 em diante (fora do perdão) | A pesquisar |
| 5 | Declaração anual (DASN-SIMEI) 2027 | A pesquisar |
| 6 | Golpe do DAS falso no WhatsApp | A pesquisar |
| 7 | Separar o dinheiro da empresa do pessoal | A pesquisar |
| 8 | Vender pelo WhatsApp sendo MEI (82% usam, Sebrae 2026) | A pesquisar |
| 9 | Aposentadoria do MEI: quanto recebe de verdade | A pesquisar |
| 10 | Reforma tributária (IBS/CBS) e o MEI | A pesquisar |
| 11 | Nota fiscal de serviço nacional para MEI | A pesquisar |
| 12 | MEI e Imposto de Renda da pessoa física | A pesquisar |
| 13 | Débito automático do DAS (como cadastrar, prazo até o dia 10) | A pesquisar |
| 14 | Como formar o preço de venda (margem x marcação), com link para a calculadora | A pesquisar |

Meta para pedir o AdSense: 20 a 30 artigos desse nível (cerca de 15 mil palavras originais) e tráfego começando.

### Fatos verificados para o Artigo 1 (03/12/2026)
- **LC 238, de 21/10/2026:** perdoa o INSS do DAS-MEI vencido até 13/10/2026, com multa e juros.
  - ICMS/ISS continuam devidos; valor pago não volta.
  - Baixa automática a partir de 01/01/2027.
  - Para manter o perdão, quem continua MEI paga em dia o DAS de janeiro a junho de 2027 (Receita e PGFN não detalham a competência).
  - Quem discute a dívida na Justiça precisa desistir da ação.
- **Tempo de contribuição:** decisão do INSS, ainda sem resposta.
- **Limite do MEI:** R$ 110 mil em 2027 e R$ 140 mil em 2028.
- **DAS 2026:** INSS de R$ 81,05; R$ 82,05 no comércio, R$ 86,05 nos serviços e R$ 87,05 na atividade mista.
- **Res. CGSN 198/2026 (DOU 25/11/2026), art. 144-G**, para quem passou do limite em 2026:
  - excesso de até 20% (até R$ 97.200): continua MEI automaticamente em 2027 e paga a diferença sem multa no vencimento da guia de janeiro;
  - acima de 20% e até R$ 110 mil: precisa pedir nova opção pelo SIMEI em janeiro de 2027 (31/01/2027 é domingo);
  - acima de R$ 110 mil: não pode optar em 2027.
- **Funcionários (art. 105):** até 2 a partir de 2027, só salário mínimo ou piso; comissão, gorjeta, gratificação e abono descumprem a regra.
- **Proporcional 2027:** R$ 9.166,67 por mês de atividade (art. 2º, parágrafo único, da LC 238).
- **R$ 140 mil em 2028:** condicionado à previsão da renúncia no Orçamento (art. 3º da LC 238).
- **Salário mínimo 2027:** previsão de R$ 1.741, ainda sem decreto.
- **Vencimento:** dia 20 ou o dia útil seguinte.
  - Em 2027 caem no fim de semana as guias de janeiro (vence 22/02), fevereiro (22/03) e maio (21/06).
  - A guia de novembro/2026 vence em 21/12/2026.
- **Débito automático do DAS:** pedido até o dia 10 vale para o mesmo mês; depois disso, começa no mês seguinte.
