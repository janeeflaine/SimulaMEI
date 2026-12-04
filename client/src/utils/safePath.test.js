// Barras repetidas no endereço: `node --test client/src/utils/safePath.test.js`
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collapseSlashes, cleanCurrentPath } from './safePath.js'

test('junta barras repetidas e mantém o resto', () => {
    assert.equal(collapseSlashes('/blog///artigo//'), '/blog/artigo/')
    assert.equal(collapseSlashes('//evil.com'), '/evil.com')
    assert.equal(collapseSlashes('/'), '/')
    assert.equal(collapseSlashes(''), '/')
    assert.equal(collapseSlashes('/calculadora-de-margem'), '/calculadora-de-margem')
})

test('endereço enorme de barras é limpo rápido (sem travar)', () => {
    const t = performance.now()
    const out = collapseSlashes('/blog' + '/'.repeat(2_000_000) + 'x')
    assert.equal(out, '/blog/x')
    assert.ok(performance.now() - t < 500)
})

test('troca o endereço da aba só quando há barra repetida, mantendo ? e #', () => {
    const calls = []
    const win = (pathname) => ({ location: { pathname, search: '?a=1', hash: '#h' }, history: { state: { k: 1 }, replaceState: (s, _, url) => calls.push([s, url]) } })
    assert.equal(cleanCurrentPath(win('/blog//x///')), true)
    assert.deepEqual(calls.pop(), [{ k: 1 }, '/blog/x/?a=1#h'])
    assert.equal(cleanCurrentPath(win('/blog/x')), false)
    assert.equal(calls.length, 0)
    assert.equal(cleanCurrentPath(null), false)
})
