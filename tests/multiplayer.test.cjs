// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// Savanna Launch: host creates a match, guest joins with the code, both play a full
// match (3 launches each, with boosts), then a rematch. Both screens must agree on
// every distance and on the winner.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? +process.argv[i + 1] : d; };
const logs = [];
let failed = false;
function check(ok, msg) { console.log((ok ? 'OK   ' : 'FAIL ') + msg); if (!ok) failed = true; }

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--mute-audio'] } : {});
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => { delete window.RTCPeerConnection; });
  await ctx.addInitScript(o => { window.__FAKE_FB__ = o; }, { delay: arg('delay', 0), jitter: arg('jitter', 0), duplicate: arg('duplicate', 0), seed: arg('seed', 12345) });
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');

  const info = p => p.evaluate(() => window.SavannaLaunch.info());
  async function playMatch(label) {
    const t0 = Date.now(); let launches = 0;
    while (Date.now() - t0 < 240000) {
      const [h, g] = [await info(host), await info(guest)];
      if (h.over && g.over) break;
      for (const [p, i] of [[host, h], [guest, g]]) {
        if (i.phase === 'aim' && i.turn === i.mySlot) {
          const angle = 30 + Math.random() * 30, power = 0.6 + Math.random() * 0.4;
          if (await p.evaluate(([a, w]) => window.SavannaLaunch.launch(a, w), [angle, power])) {
            launches++;
            await sleep(700 + Math.random() * 600);
            await p.evaluate(() => window.SavannaLaunch.boost());
          }
        }
      }
      await sleep(250);
      if (process.env.DEBUG && Date.now() % 5000 < 260) console.log('  t', Math.round((Date.now() - t0) / 1000), 'H', h.phase, h.shotIndex, 'G', g.phase, g.shotIndex);
    }
    const [h, g] = [await info(host), await info(guest)];
    console.log(label, 'HOST', JSON.stringify(h.totals), 'GUEST', JSON.stringify(g.totals), 'launches', launches);
    check(h.over && g.over, label + ': match over on both screens');
    check(launches === 6, label + ': 6 launches played (got ' + launches + ')');
    check(JSON.stringify(h.totals) === JSON.stringify(g.totals), label + ': same totals on both screens');
    const [ph, pg] = [await host.$eval('#ov-text', e => e.textContent), await guest.$eval('#ov-text', e => e.textContent)];
    console.log('  host panel:', ph); console.log('  guest panel:', pg);
    const winH = /You win/.test(ph), winG = /You win/.test(pg), tie = /tie/.test(ph) && /tie/.test(pg);
    check(tie || winH !== winG, label + ': exactly one winner (or a tie on both)');
  }

  await playMatch('MATCH 1');
  // rematch: both press Rematch
  await host.click('#ov-primary'); await sleep(400); await guest.click('#ov-primary');
  await sleep(2500);
  const [h2, g2] = [await info(host), await info(guest)];
  check(!h2.over && !g2.over && h2.shotIndex === 0 && g2.shotIndex === 0, 'rematch started on both screens');
  await playMatch('MATCH 2');

  // the guest leaves: the host is told
  await guest.click('#ov-secondary'); await sleep(2500);
  const left = await host.$eval('#ov-text', e => e.textContent);
  check(/left|closed/i.test(left), 'host is told that the rival left (' + left + ')');
  const dupBtns = await host.$$eval('#actions button', bs => bs.filter(b => b.style.display !== 'none').map(b => b.textContent));
  check(new Set(dupBtns).size === dupBtns.length, 'no two identical buttons in the panel (' + dupBtns.join(', ') + ')');

  const errs = logs.filter(l => !/Failed to load resource/.test(l));
  check(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
