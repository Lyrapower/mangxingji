// The built game keeps working with no network after one visit (service worker), and still runs from file:// without one.
//   python3 build.py . && node test/offline.cjs
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const DIST = path.resolve(process.env.DIST || path.join(__dirname, '../dist'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let fail = 0; const ok = (c, m, x) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c ? '' : '  ' + JSON.stringify(x ?? ''))); if (!c) fail++; };
const srv = http.createServer((q, r) => {
  if (q.url === '/index.html?preview=1') return r.end('uncacheable preview');
  let f = path.join(DIST, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  if (!f.startsWith(DIST) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}/`;
  const m = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.webmanifest'), 'utf8'));
  ok(m.icons.every(i => fs.existsSync(path.join(DIST, i.src))) && m.start_url && m.display === 'standalone', 'manifest is complete and its icons exist');
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}); const ctx = await b.newContext(); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // Seed caches before a worker controls the origin.
  await p.goto(base + 'manifest.webmanifest');
  await p.evaluate(async () => {
    await caches.open('eog-audio-v1 /earth-online-guide/');
    await caches.open('mxj:/other/:old');
    await caches.open('mxj:/:old');
    const legacy = await caches.open('mxj-111111111111');
    await legacy.put('./index.html',new Response('unscoped sentinel'));
  });
  await p.goto(base); await p.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 4000))])); await p.waitForTimeout(500);
  ok(await p.evaluate(() => !!navigator.serviceWorker.controller) || (await p.reload(), await p.evaluate(() => !!navigator.serviceWorker.controller)), 'service worker controls the page');
  const names = await p.evaluate(() => caches.keys());
  ok(names.includes('eog-audio-v1 /earth-online-guide/') && names.includes('mxj:/other/:old'),
    'activation keeps unrelated and sibling-scope caches', names);
  ok(!names.includes('mxj:/:old'), 'activation removes obsolete builds of this scope');
  ok(names.includes('mxj-111111111111'), 'legacy caches cannot safely be attributed to this scope');
  await p.evaluate(() => fetch('./index.html?preview=1').then(r=>r.text()));
  await ctx.setOffline(true);
  ok(await p.evaluate(() => fetch('./missing.png').then(r => !r.ok, () => true)),
    'offline asset miss does not return a successful HTML document');
  const r = await p.reload().catch(e => e);
  ok(!(r instanceof Error) && await p.$('#hud') !== null && await p.evaluate(() => typeof __mxj !== 'undefined'), 'reload with no network still opens the game', r && r.message);
  await p.evaluate(() => document.querySelector('#btnReel').click()); await p.waitForTimeout(800);
  ok(await p.evaluate(() => !document.querySelector('#reel').hidden && document.querySelector('#rStage').textContent.length > 10), 'card reel works offline');
  for (const route of ['#nogl', 'index.html?lang=en#nogl']) {
    const tab = await ctx.newPage();
    const response = await tab.goto(base + route).catch(() => null);
    ok(response?.ok() && await tab.evaluate(() => typeof __mxj !== 'undefined'),
      'offline navigation opens ' + route);
    await tab.close();
  }
  await ctx.setOffline(false);
  // the summary after twelve cards, and the menu, both lead to the source
  await p.evaluate(() => { __mxj.RS.round.n = 12; __mxj.RS.busy = false; __mxj.reelNext(); }); await p.waitForTimeout(900);
  const repo = sel => p.$$eval(sel, a => a.map(x => { const r = x.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [x.href, x.rel, t === x]; }));
  const good = l => l.length === 1 && l[0][0] === 'https://github.com/Lyrapower/mangxingji' && l[0][1] === 'noopener' && l[0][2];
  let l = await repo('#rStage a'); ok(good(l), 'the round summary links to the source', l);
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/mx_sum.png' });
  await p.evaluate(() => { __mxj.closeReel(); document.querySelector('#btnMenu').click(); }); await p.waitForTimeout(900);
  l = await repo('#sheet a'); ok(good(l), 'the menu links to the source', l);
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/mx_menu.png' });
  // without http (opened as a file) the page must not try to register and must still run
  const q = await b.newPage(); const errs2 = []; q.on('pageerror', e => errs2.push(e.message));
  await q.goto('file://' + path.join(DIST, 'index.html')); await q.waitForTimeout(800);
  ok(await q.$('#hud') !== null && errs2.length === 0, 'file:// still runs, no errors', errs2);
  ok(errs.length === 0, 'no page errors', errs);
  await b.close(); srv.close(); console.log(fail ? `${fail} check(s) failed` : 'all passed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
