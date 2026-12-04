# EuSempreMEI (SimulaMEI)

## Blog do EuSempreMEI (decidido em 03/12/2026)

### Decisões do dono
- Blog dentro do site: `/blog` (lista) e `/blog/:slug` (artigo), no padrão visual do site (Inter, azul-marinho #12284A, fundo #F6F8FA, linhas #E3E8EF, verde #10B981/#047857).
- Os artigos são escritos pelo Claude, e o dono também posta à mão por um editor no Admin.
- Espaços de anúncio com tamanhos padrão do Google, código trocado no Admin > Blog e anúncios. O painel mostra onde cada espaço aparece (desenho da página) e o tamanho, com opção responsiva.
- Página leve, com artigos relacionados e "Mais lidos" (top 5) na lateral. O admin escolhe o período: 7 dias, 30 dias, 12 meses ou desde o início.
- Situação: proposta visual feita e enviada (prints de 03/12). **Ainda não aplicada no código.** A prévia foi feita sobre a cópia de 15/11; antes de aplicar, atualizar a cópia com o repositório atual (lazyPage e cssOrder de 19/11: CSS novo entra na lista `ORDER` de `client/src/utils/cssOrder.js`; página nova importa o CSS que usa).

### Estrutura proposta (prefixos `.blg-` no site e `.abg-` no admin)
- `client/src/pages/blog/BlogHome.jsx`, `BlogPost.jsx`, `Blog.css`.
- `client/src/components/blog/`: `AdSlot.jsx`, `AdsContext.jsx`, `PostCard.jsx`, `PopularPosts.jsx`, `BlogCta.jsx`, `blogShared.js` (categorias, datas, capa desenhada quando falta imagem).
- `client/src/pages/admin/AdminBlog.jsx` + `AdminBlog.css` em `/admin/blog`, menu "Conteúdo > Blog e anúncios". Abas: Anúncios e Mais lidos (e, a fazer, Artigos com o editor).
- Link "Blog" no cabeçalho (visitante) e no rodapé.
- Categorias: `impostos` (DAS e impostos), `limite` (Limite e faturamento), `dinheiro` (Dinheiro do MEI), `novidades` (Novidades).

### Espaços de anúncio (chaves do `AdSlot`)
| Chave | Onde | Tamanho |
|---|---|---|
| `blog-topo` | Abaixo do cabeçalho da lista (no artigo não tem: o texto vem primeiro) | 728 × 90 no computador, 320 × 100 no celular (responsivo) |
| `lista-entre` | Lista, depois do 4º artigo | In-feed (fluido) ou 336 × 280 |
| `artigo-meio` | Depois do 2º parágrafo do artigo | In-article (fluido) |
| `artigo-fim` | Depois do compartilhar, antes de "Leia também" | 336 × 280; 300 × 250 no celular |
| `lateral-1` | Lateral, abaixo de "Mais lidos" (só computador) | 300 × 250 |
| `lateral-2` | Lateral fixa ao rolar (só computador) | 300 × 600 |

Regras:
- Rótulo "Anúncios" (o AdSense só aceita "Anúncios" ou "Links patrocinados").
- Altura reservada, para a página não pular.
- Espaço desligado some da página. `?anuncios=previa` mostra os espaços vazios com o tamanho.
- Anúncio só no blog, nunca na área logada.
- **Segurança:** o código colado do AdSense não é guardado nem executado. O site extrai e confere `data-ad-client` (`ca-pub-` + 16 dígitos), `data-ad-slot` (8 a 12 dígitos), `data-ad-format` (auto, fluid, rectangle, horizontal, vertical), `data-ad-layout` e `data-full-width-responsive`, e monta o `<ins class="adsbygoogle">` sozinho. Código sem bloco válido é recusado. O servidor confere de novo.
- **Banner próprio:** imagem (https ou do site), link e texto alternativo.
- O `ads.txt` é gerado sozinho a partir do ID do editor.
- CSP do `vercel.json`: liberar os domínios do AdSense só no blog.
- O script do AdSense é carregado uma vez, só nas páginas do blog.

### Servidor a fazer
- **Rotas públicas:**
  - `GET /api/blog/posts?category&q&page` → `{featured, posts, total, pages}`
  - `GET /api/blog/posts/:slug` → `{post:{html, toc, sources, ...}, related}`
  - `POST /api/blog/posts/:slug/view` (uma por visita via sessionStorage, limite por IP, sem dado pessoal; tabela por artigo e dia)
  - `GET /api/blog/popular` → `{period, posts}`
  - `GET /api/blog/ads` → `{client, slots}`
- **Admin:**
  - `GET/PUT /api/admin/blog/ads/:key`
  - `GET/PUT /api/admin/blog/popular` (período em `system_settings`)
  - Rotas do editor de artigos (HTML limpo no servidor e no cliente com DOMPurify, registro nos logs).
- **SEO e Discover:**
  - Cada artigo sai como página HTML pronta: title, description, canonical, og:image 1200 × 675, `max-image-preview:large` e JSON-LD Article com autor e data.
  - Sitemap com os artigos e feed RSS.
- **LGPD:**
  - Aviso de cookies no blog e atualização da Política de Privacidade (cookies do AdSense).
  - Sem consentimento, anúncio não personalizado.

### Guia editorial (todo artigo)
1. **Pesquisa em camadas:**
   - Primeiro as fontes primárias: Planalto, Receita, PGFN, INSS, IBGE, Sebrae, ministérios.
   - Depois os estudos: SciELO, repositórios de universidades, Google Scholar.
   - Por último as notícias recentes.
   - Abrir as páginas de onde sai cada número; snippet de busca não é fonte.
2. **Ângulo único:** o artigo precisa trazer o que os 5 primeiros do Google não dizem (ganho de informação).
3. **SEO:**
   - H1 com a palavra-chave e H2/H3 respondendo às perguntas da busca.
   - Perguntas frequentes no fim, para aparecer nos trechos em destaque.
   - Título até 60 caracteres, descrição até 155, endereço curto.
   - Capa 1200 × 675, sem texto e sem logo.
4. **Redação:**
   - Texto completo, citando as fontes no corpo e no quadro "Fontes oficiais".
   - Autor, data de atualização e o aviso "não substitui contador/advogado" (assunto de imposto é sensível para o Google).
5. **Estilo:**
   - Ritmo variado (frases curtas e longas), tomar posição, voz ativa e analogias do dia a dia.
   - Listas irregulares misturadas com parágrafos.
   - Proibido: "no mundo atual", "em suma", "vale ressaltar", "vale lembrar", "mergulhar fundo", "desvendar", "cenário em constante evolução", "crucial", e introdução que repete o título.
6. **Experiência real:**
   - Nunca inventar caso, depoimento ou vivência.
   - Deixar `[Inserir aqui ...]` para o dono preencher com algo verdadeiro.
   - Terminar com a lista "Para completar antes de publicar".
7. **Detectores de IA:** o objetivo é texto bom e útil, que é o que o Google avalia. Não há garantia sobre o resultado de nenhum detector.

### Pauta
| # | Tema | Situação |
|---|---|---|
| 1 | Perdão do INSS do MEI (LC 238/2026): pagar o atrasado ou esperar? | Rascunho pronto (doc "Artigo 1", https://claude.ai/artifact/VHx1gWm5hnoqNKNwKh7NzP). **Publicar antes de 31/12/2026.** |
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
