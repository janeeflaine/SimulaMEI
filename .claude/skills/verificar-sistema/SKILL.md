---
name: verificar-sistema
description: Ciclo de verificação do EuSempreMEI/SimulaMEI. Use antes de todo commit ou deploy, depois de qualquer página, rota ou dependência nova, e quando o dono pedir "testes", "verificação", "varredura de segurança" ou "deixe o sistema seguro". Roda testes, auditoria de dependências, rotas sem login, segredos no código, pontos perigosos e o teste de subida como na Vercel; corrige o que falhar e roda de novo até ficar limpo.
allowed-tools: Read, Edit, Grep, Bash
---

# Verificar o sistema (ciclo de verificação)

Um ciclo: **rodar as checagens → corrigir o que falhou → rodar de novo**, até o resultado ser "tudo certo". Nada é dado como pronto com uma falha aberta.

## 1. Rodar as checagens
Na pasta do repositório (`A:\SimulaMEI`, pelo shell do computador do dono, ou numa cópia na nuvem):

```
bash .claude/skills/verificar-sistema/scripts/verificar.sh            # tudo
bash .claude/skills/verificar-sistema/scripts/verificar.sh --rapido   # só os testes de segurança (o Jest inteiro passa de 2 min no computador do dono)
bash .claude/skills/verificar-sistema/scripts/verificar.sh --build    # também o build do site (só na nuvem: o node_modules do client no computador é do Windows)
```

O script nunca usa o banco de verdade nem segredos (sobe o servidor com um endereço de banco que não existe). Ele confere:
1. **Segredos:** nenhum `.env` no git, nenhuma chave (`sk_live`, `whsec_`, `AIza`, chave privada, senha em `postgres://`).
2. **Rotas sem login:** lista todas as rotas (`server/scripts/rotas.js`) e falha se aparecer rota pública fora de `rotas-publicas.txt`.
3. **Subida como na Vercel:** `node --no-experimental-require-module` carregando o `api/index.js`. Na Vercel, `require()` de pacote em módulo ES falha e derruba a `/api` inteira (svix em 28/11, sanitize-html em 03/12). Pacote assim: carregar com `import()` e, no Jest, com `process.getBuiltinModule('module').createRequire(__filename)`.
4. **Pontos perigosos:** `eval`, `new Function`, `child_process`, HTML cru fora do blog, SQL com dado do pedido dentro do texto, erro interno na resposta, `jwt.verify` sem `algorithms: ['HS256']`, `Math.random` para segredo.
5. **Dependências:** `npm audit --omit=dev` da raiz e do server (alta ou crítica = falha) e do client (aviso; vite e react-router 6 são conhecidos).
6. **Testes do servidor** (Jest).

## 2. Para cada FALHOU
1. Leia a falha e ache o caminho real: de onde vem o dado (pedido, cabeçalho, webhook, arquivo, resposta de IA) até onde ele é usado. Use a skill `owasp-security` (passos 1 a 4 e o critério "Before Reporting a Finding"): padrão parecido não é falha; só é falha o que dá para explorar.
2. Corrija da melhor forma, no estilo do código e mantendo o fim de linha de cada arquivo (conferir no HEAD).
3. Escreva um teste que **falha no código antigo** (confira com `git stash` só dos arquivos corrigidos) e passa no novo. Rota pública nova de propósito: acrescente em `rotas-publicas.txt` com o motivo no commit.
4. Rode o script de novo. Repita até "RESULTADO: tudo certo".

## 3. Conferência à mão (o script não pega)
Em toda rota ou tela nova, além do script (regras do dono, ver `claude/design-do-site.md`):
- **Dono dos dados:** id de carteira, categoria, cartão ou registro de outra pessoa na URL ou no corpo (`validateWalletOwnership`, `validateReferenceOwnership`).
- **Validação de cada campo** no servidor: tipo, tamanho, data que existe, faixa. Dado ruim nunca vira erro 500.
- **Pedidos ao mesmo tempo:** limites do plano, "só um", contadores; testar num Postgres de verdade e travar por pessoa na mesma transação.
- **Transação:** grava tudo ou nada. **Datas:** "hoje" em Brasília.
- **Limite de pedidos** em rota pública que grava ou gasta (IA, e-mail, banco).
- **Texto que vai para IA:** por `utils/promptSafe.js`; ação da IA só com confirmação.
- **Serviço externo novo no site:** entra na CSP do `vercel.json` (e só nas páginas que precisam).
- Rota nova: montar no `api/index.js` **e** no `server/server.js`.

## 4. Relatório ao dono
Em português simples: o que foi checado, o que falhou, o que foi corrigido (com o teste) e o que ficou para decidir. Achado sem caminho de ataque comprovado é dito como "reforço", não como falha. Registrar em `claude/auditoria-seguranca-owasp.md` no projeto.
