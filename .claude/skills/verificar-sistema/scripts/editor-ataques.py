"""Ataques ao editor do blog, parte 2 (Chrome, com Playwright): abre cada combinação de
/tmp/editor-ataques.json de 4 jeitos (saída do servidor sem e com DOMPurify, saída do editor na
prévia e na aba Visual), passa o mouse, clica, foca e abre/fecha cada elemento. Nenhum ataque pode
executar. Controle: os mesmos ataques sem limpeza precisam disparar (prova que o teste enxerga).
Também mede HTML aninhado demais e markdown malicioso nas conversões do editor (sem travar).
Uso (na raiz do repositório): python3 .claude/skills/verificar-sistema/scripts/editor-ataques.py
Sai com código 1 se algo falhar."""
import json, os, shutil, sys
from playwright.sync_api import sync_playwright

data = json.load(open('/tmp/editor-ataques.json'))
purify = open('client/node_modules/dompurify/dist/purify.min.js').read()
pb = open('client/src/pages/admin/pasteToBlog.js').read().replace('export function', 'function').replace('export const', 'const')
vh = open('client/src/pages/admin/visualHtml.js').read().replace('export function', 'function').replace('export const', 'const')
PAGE = "<!doctype html><html><head><meta charset=utf-8></head><body><div id=box class=blg-prose></div><div id=ed contenteditable></div></body></html>"
RUN = r"""async ([html, mode]) => {
  window.__xss = 0; window.alert = window.confirm = window.prompt = () => { window.__xss++ };
  const box = document.getElementById('box'); box.innerHTML = ''; box.removeAttribute('contenteditable');
  let h = html;
  if (mode !== 'raw') h = DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
  if (mode === 'visual') box.contentEditable = 'true';
  box.innerHTML = h;
  for (const el of box.querySelectorAll('*')) {
    for (const e of ['mouseover', 'mouseenter', 'click', 'focus', 'toggle', 'load', 'error', 'animationstart']) el.dispatchEvent(new Event(e, { bubbles: true }));
    if (el.tagName === 'DETAILS') { el.open = !el.open; el.open = !el.open }
    if (el.tagName === 'A' && el.href && /^(javascript|vbscript|data):/.test(el.href.toLowerCase().replace(/\s/g, ''))) window.__xss += 100;
  }
  await new Promise(r => setTimeout(r, 60));
  return window.__xss;
}"""
DEEP = {
  'negrito aninhado 3000': "'<b>'.repeat(3000) + 'x'",
  'listas aninhadas 3000': "'<ul><li>'.repeat(3000) + 'x'",
  'divs aninhadas 5000': "'<div>'.repeat(5000) + 'x'",
  'perguntas aninhadas 2000': "'<details><summary>q</summary>'.repeat(2000) + 'x'",
  'markdown com 400 mil [': "'['.repeat(400000) + '](x'",
}
falhas = 0
chrome = shutil.which('google-chrome') or shutil.which('chromium')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=chrome, args=['--no-sandbox']) if chrome else p.chromium.launch()
    pg = b.new_page()
    pg.route('**/*', lambda r: r.fulfill(status=200, content_type='text/html', body=PAGE) if r.request.url.startswith('https://t.test/') else r.abort())
    pg.goto('https://t.test/')
    pg.add_script_tag(content=purify)
    pg.add_script_tag(content='(() => {' + pb + '\nwindow.__pb = { htmlToBlog, markdownToBlog };})()')
    pg.add_script_tag(content='(() => {' + vh + '\nwindow.__vh = { tidyBlogHtml, serializeBlog, normalizeVisual };})()')
    hits = []
    for r in data['rows']:
        for label, html, mode in [('servidor sem DOMPurify', r['server'], 'raw'), ('servidor + DOMPurify', r['server'], 'purify'),
                                  ('prévia do admin', r['client'], 'purify'), ('aba Visual', r['client'], 'visual')]:
            n = pg.evaluate(RUN, [html, mode])
            if n: hits.append((r['i'], r['via'], label, html[:120]))
    total = len(data['rows']) * 4
    if hits:
        falhas += 1; print(f'FALHOU  ataques que executaram: {len(hits)} de {total}')
        for h in hits[:10]: print('        ', h)
    else: print(f'OK      {total} renderizações, nenhum ataque executou')
    fired = sum(1 for x in data['payloads'] if pg.evaluate(RUN, [x, 'raw']))
    if fired < len(data['payloads']) // 3: falhas += 1; print(f'FALHOU  controle: só {fired} ataques dispararam sem limpeza (o teste não está enxergando)')
    else: print(f'OK      controle: sem limpeza, {fired} de {len(data["payloads"])} ataques dispararam no mesmo teste')
    for name, expr in DEEP.items():
        r = pg.evaluate(f"""() => {{ const s = {expr}; const t0 = performance.now();
          try {{ if (s.startsWith('[')) __pb.markdownToBlog(s); else {{ __pb.htmlToBlog(s); __vh.tidyBlogHtml(s);
            const ed = document.getElementById('ed'); ed.innerHTML = s; __vh.normalizeVisual(ed); __vh.serializeBlog(ed); ed.innerHTML = '' }}
            return {{ ok: true, ms: Math.round(performance.now() - t0) }} }} catch (e) {{ return {{ ok: false, err: String(e) }} }} }}""")
        if not r['ok'] or r['ms'] > 3000: falhas += 1; print(f'FALHOU  {name}: {r}')
        else: print(f'OK      {name}: {r["ms"]} ms')
    b.close()
sys.exit(1 if falhas else 0)
