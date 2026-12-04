#!/usr/bin/env bash
# Ciclo de verificação do EuSempreMEI: roda todas as checagens e diz OK, AVISO ou FALHOU.
# Uso (na pasta do repositório):
#   bash .claude/skills/verificar-sistema/scripts/verificar.sh            # tudo
#   bash .claude/skills/verificar-sistema/scripts/verificar.sh --rapido   # sem a suíte inteira do Jest
#   bash .claude/skills/verificar-sistema/scripts/verificar.sh --build    # também o build do site
# Sai com código 1 se algo FALHOU. Nunca usa o banco de verdade.
set -u
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
SKILL=".claude/skills/verificar-sistema"
RAPIDO=0; BUILD=0
for a in "$@"; do [ "$a" = "--rapido" ] && RAPIDO=1; [ "$a" = "--build" ] && BUILD=1; done
FALHAS=0
ok()     { printf 'OK      %s\n' "$1"; }
aviso()  { printf 'AVISO   %s\n' "$1"; }
falhou() { printf 'FALHOU  %s\n' "$1"; FALHAS=$((FALHAS + 1)); }
# Ambiente sem segredos para subir o servidor: banco que não existe, JWT de teste
ENV_FALSO="DATABASE_URL=postgres://ninguem@127.0.0.1:1/nada JWT_SECRET=so-para-verificar NODE_ENV=production VERCEL=1 PWNED_CHECK=off"

echo "== 1. Segredos no repositório"
TRACKED_ENV=$(git ls-files | grep -iE '(^|/)\.env($|\.)' || true)
[ -n "$TRACKED_ENV" ] && falhou ".env no git: $TRACKED_ENV" || ok "nenhum .env no git"
SECRETS=$(git ls-files -z | xargs -0 grep -nIE 'sk_live_[0-9A-Za-z]{10,}|sk_test_[0-9A-Za-z]{20,}|rk_live_|whsec_[0-9A-Za-z]{20,}|AIza[0-9A-Za-z_-]{35}|re_[A-Za-z0-9]{20,}_[A-Za-z0-9]{10,}|-----BEGIN (RSA |EC )?PRIVATE KEY|postgres(ql)?://[^:@/ ]+:[^@/ ]{6,}@|xox[bp]-[0-9A-Za-z-]{20,}' 2>/dev/null | grep -v '/tests/' || true)
[ -n "$SECRETS" ] && falhou "possível segredo no código:"$'\n'"$SECRETS" || ok "nenhuma chave ou senha no código"

echo "== 2. Rotas sem login"
if ROTAS=$(env $ENV_FALSO node server/scripts/rotas.js --json 2>/dev/null); then
    NOVAS=$(printf '%s' "$ROTAS" | node -e '
        const fs = require("fs")
        const ok = new Set(fs.readFileSync(process.argv[1], "utf8").split("\n").filter(l => l && !l.startsWith("#")))
        const rotas = JSON.parse(fs.readFileSync(0, "utf8"))
        const novas = rotas.filter(r => !r.guards.length).map(r => r.method + " " + r.path).filter(r => !ok.has(r))
        console.log(novas.join("\n"))' "$SKILL/rotas-publicas.txt")
    TOTAL=$(printf '%s' "$ROTAS" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).length)')
    [ -n "$NOVAS" ] && falhou "rota pública nova (confira a trava e, se for de propósito, acrescente em rotas-publicas.txt):"$'\n'"$NOVAS" || ok "$TOTAL rotas; nenhuma pública fora da lista"
else
    falhou "não deu para listar as rotas (server/scripts/rotas.js)"
fi

echo "== 3. Servidor sobe como na Vercel (sem require de módulo ES)"
OUT=$(env $ENV_FALSO timeout 60 node --no-experimental-require-module -e '
    const app = require("./api/index.js")
    require("./server/utils/blogContent").cleanArticleHtml("<p onclick=x>oi<script>1</script></p>")
        .then(r => { console.log("LIMPEZA:" + r.html); process.exit(typeof app === "function" ? 0 : 3) })
        .catch(e => { console.log("ERRO:" + e.message); process.exit(4) })' 2>&1)
if echo "$OUT" | grep -q 'ERR_REQUIRE_ESM\|desligado'; then falhou "pacote em módulo ES carregado com require (cai na Vercel):"$'\n'"$(echo "$OUT" | grep -m3 'ERR_REQUIRE_ESM\|desligado')"
elif echo "$OUT" | grep -q 'LIMPEZA:<p>oi</p>'; then ok "api/index.js carrega e o blog limpa o texto"
else falhou "o servidor não subiu:"$'\n'"$(echo "$OUT" | tail -5)"; fi

echo "== 4. Pontos perigosos no código"
BAD=$(grep -rnE --include=*.js --include=*.jsx '\beval\(|new Function\(|child_process|\.exec\(`|dangerouslySetInnerHTML' api server/routes server/utils server/middleware server/logic client/src 2>/dev/null \
    | grep -vE 'client/src/pages/blog/BlogPost.jsx|client/src/pages/admin/AdminBlogPosts.jsx|regex|RegExp' || true)
[ -n "$BAD" ] && falhou "eval/Function/exec/HTML cru fora dos lugares conferidos:"$'\n'"$BAD" || ok "sem eval, exec nem HTML cru fora do blog (que passa pelo DOMPurify)"
SQL=$(grep -rnE --include=*.js 'query\([^)]*`[^`]*\$\{[^}]*req\.' server/routes server/utils 2>/dev/null || true)
[ -n "$SQL" ] && falhou "SQL montado com dado do pedido:"$'\n'"$SQL" || ok "SQL sem dado do pedido dentro do texto"
LEAK=$(grep -rnE --include=*.js 'json\(\{[^}]*(err|error)\.(stack|message)' server/routes api 2>/dev/null | grep -vE 'instanceof|\(error\.status\)|upload do arquivo' || true)
# (erros criados pelo próprio site, com status e texto pensado para a pessoa, podem ir para a tela)
[ -n "$LEAK" ] && falhou "resposta com detalhe interno do erro:"$'\n'"$LEAK" || ok "erros sem detalhe interno na resposta"
JWT=$(grep -rn --include=*.js 'jwt.verify(' server/middleware server/routes | grep -v "algorithms" || true)
[ -n "$JWT" ] && falhou "jwt.verify sem algorithms: ['HS256']:"$'\n'"$JWT" || ok "token de login só com HS256"
RND=$(grep -rnE --include=*.js 'Math\.random\(\).*(token|code|codigo|secret|senha|password)' server/routes server/utils 2>/dev/null || true)
[ -n "$RND" ] && falhou "Math.random para segredo (use crypto):"$'\n'"$RND" || ok "segredos gerados com crypto"

echo "== 5. Dependências (npm audit, só produção)"
for d in . server; do
    R=$(cd "$d" && npm audit --omit=dev --audit-level=high 2>&1 | tail -3)
    if echo "$R" | grep -q 'found 0 vulnerabilities'; then ok "$d: 0 falhas"
    elif echo "$R" | grep -qiE 'high|critical'; then falhou "$d: $(echo "$R" | grep -iE 'vulnerab' | head -1)"
    else aviso "$d: $(echo "$R" | grep -iE 'vulnerab|ERR' | head -1)"; fi
done
R=$(cd client && npm audit --omit=dev 2>&1 | grep -E 'vulnerabilities|^[a-z@][^ ]*  ' | tr '\n' ' ')
aviso "client: ${R:-sem resposta} (vite e react-router 6 já conhecidos: atualização à parte)"

echo "== 6. Testes do servidor"
if [ $RAPIDO = 1 ]; then
    (cd server && npx jest --silent --forceExit tests/security.dezembro.test.js tests/vercel.esm.test.js tests/blog.routes.test.js tests/security.trailofbits.test.js tests/security.ownership.test.js tests/security.billing.test.js tests/api.errors.test.js > /tmp/verificar-jest.txt 2>&1)
else
    (cd server && npx jest --silent --forceExit > /tmp/verificar-jest.txt 2>&1)
fi
grep -qE '^Tests:.*failed|Test suite failed' /tmp/verificar-jest.txt && falhou "Jest: $(grep '^Tests:' /tmp/verificar-jest.txt)" || ok "Jest: $(grep '^Tests:' /tmp/verificar-jest.txt)"

if [ $BUILD = 1 ]; then
    echo "== 7. Build do site"
    if (cd client && timeout 300 npx vite build --outDir /tmp/verificar-dist >/tmp/verificar-build.txt 2>&1); then ok "build do client"; else falhou "build do client: $(tail -3 /tmp/verificar-build.txt)"; fi
fi

echo
[ $FALHAS -eq 0 ] && { echo "RESULTADO: tudo certo"; exit 0; } || { echo "RESULTADO: $FALHAS falha(s)"; exit 1; }
