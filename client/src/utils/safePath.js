// Endereço com muitas barras seguidas deixa o react-router 6 lento a ponto de travar a aba
// (GHSA-x8j4-g9rr-8j87; corrigido só na versão 7.18.3, troca grande deixada para 2027).
// Antes de montar as rotas, as barras repetidas viram uma só. O que vem depois do ? e do # não muda.
// Importado logo no início do main.jsx. Testes: `node --test client/src/utils/safePath.test.js`

export const collapseSlashes = (path) => String(path || '/').replace(/\/{2,}/g, '/')

export function cleanCurrentPath(win = typeof window !== 'undefined' ? window : null) {
    if (!win || !/\/\//.test(win.location.pathname)) return false
    const { pathname, search, hash } = win.location
    try {
        win.history.replaceState(win.history.state, '', collapseSlashes(pathname) + search + hash)
        return true
    } catch {
        return false
    }
}

cleanCurrentPath()
