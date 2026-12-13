const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const WORK = path.join(os.tmpdir(), 'mangatradutor-e2e');
const REPO = path.resolve(__dirname, '..', '..');
const EXT = WORK + '/ext';
const imageLog = [];
let ok = true;
const expect = (cond, msg) => { if (!cond) { ok = false; console.log('FALHOU:', msg); } };

fs.mkdirSync(path.join(WORK, 'site'), { recursive: true });
execFileSync('python3', [path.join(__dirname, 'make_fixtures.py'), path.join(WORK, 'site')]);

// extensão como seria distribuída: só os arquivos da raiz que o manifest usa
fs.rmSync(EXT, { recursive: true, force: true }); fs.mkdirSync(EXT);
for (const f of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'popup.css', 'options.html', 'options.js', 'options.css', 'upload.html', 'upload.js', 'upload.css'])
  fs.copyFileSync(path.join(REPO, f), path.join(EXT, f));

// site de imagens em outro domínio, com proteção contra hotlink (exige o Referer do site) e sem CORS
const images = http.createServer((req, res) => {
  const referer = req.headers.referer || '';
  imageLog.push({ url: req.url, referer, dest: req.headers['sec-fetch-dest'] });
  if (!referer.startsWith('http://localhost:9000/')) { res.statusCode = 403; return res.end('hotlink'); }
  const file = path.join(WORK, 'site', path.basename(req.url));
  if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', 'image/png'); res.end(fs.readFileSync(file));
}).listen(9100, '127.0.0.1');

const pages = {
  '/manga.html': '<body style="margin:0"><div style="width:500px"><img id="a" src="http://127.0.0.1:9100/p1.png" style="width:500px;display:block"></div></body>',
  '/strip.html': '<body style="margin:0"><div style="width:400px"><img id="a" src="http://127.0.0.1:9100/strip.png" style="width:400px;display:block"></div></body>',
  '/same.html': '<body style="margin:0"><div style="width:500px"><img id="a" src="/p1.png" style="width:500px;display:block"></div></body>',
};
const site = http.createServer((req, res) => {
  if (pages[req.url]) { res.setHeader('content-type', 'text/html'); return res.end(pages[req.url]); }
  const file = path.join(WORK, 'site', path.basename(req.url));
  if (fs.existsSync(file)) { res.setHeader('content-type', 'image/png'); return res.end(fs.readFileSync(file)); }
  res.statusCode = 404; res.end();
}).listen(9000, 'localhost');

const backend = spawn('python3', [path.join(__dirname, 'mock_backend.py')]);
let backendLog = '';
backend.stdout.on('data', d => backendLog += d); backend.stderr.on('data', d => backendLog += d);

async function waitBackend() {
  for (let i = 0; i < 50; i++) { try { const r = await fetch('http://127.0.0.1:8765/health'); if (r.ok) return; } catch {} await new Promise(r => setTimeout(r, 200)); }
  throw new Error('backend de teste não subiu: ' + backendLog);
}

(async () => {
  await waitBackend();
  const context = await chromium.launchPersistentContext(WORK + '/profile', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  console.log('service worker da extensão:', worker.url().replace(/^chrome-extension:\/\/[a-z]+/, 'chrome-extension://<id>'));

  async function setSettings(s) { await worker.evaluate(v => chrome.storage.sync.set(v), s); }

  async function translate(pagePath, label, expectedBalloons) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://localhost:9000' + pagePath);
    await page.waitForFunction(() => document.getElementById('a').complete && document.getElementById('a').naturalWidth > 0);
    await page.waitForSelector('.mt-hover', { timeout: 10000 });
    await page.evaluate(() => { window.__alerts = []; window.alert = m => window.__alerts.push(m); });
    await page.click('.mt-hover');
    const outcome = await Promise.race([
      page.waitForSelector('.mt-balloon', { timeout: 60000 }).then(() => 'ok'),
      page.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 60000 }).then(() => 'alert'),
    ]);
    const alerts = await page.evaluate(() => window.__alerts);
    const info = await page.evaluate(() => {
      const img = document.getElementById('a'), ir = img.getBoundingClientRect();
      return {
        natural: [img.naturalWidth, img.naturalHeight], shown: [Math.round(ir.width), Math.round(ir.height)],
        balloons: [...document.querySelectorAll('.mt-balloon')].map(b => { const r = b.getBoundingClientRect(); return { text: b.textContent, cx: Math.round(r.x + r.width / 2 - ir.x), cy: Math.round(r.y + r.height / 2 - ir.y), fits: b.firstElementChild.offsetHeight <= b.clientHeight }; }),
      };
    });
    console.log(`[${label}]`, outcome === 'ok' ? `${info.balloons.length} balões` : 'ALERTA: ' + alerts.join(' | '), JSON.stringify(info.balloons));
    expect(outcome === 'ok', `${label}: sem balões (${alerts.join(' | ')})`);
    expect(info.balloons.length === expectedBalloons, `${label}: esperava ${expectedBalloons} balões, veio ${info.balloons.length}`);
    expect(info.balloons.every(b => b.text.startsWith('TRAD ') && b.fits), `${label}: texto ausente ou não coube`);
    expect(errors.length === 0, `${label}: erros na página: ${errors.join(' | ')}`);
    await page.screenshot({ path: `${WORK}/${label}.png`, fullPage: false });
    await page.close();
    return info;
  }

  await setSettings({ sourceLanguage: 'ja', targetLanguage: 'Português (Brasil)', context: '', overlay: true });

  // 1) imagem do mesmo domínio: caminho direto do canvas
  const before = imageLog.length;
  await translate('/same.html', 'mesmo-dominio', 2);
  expect(imageLog.length === before, 'imagem do mesmo domínio não deveria passar pelo servidor de imagens');

  // 2) imagem em outro domínio, protegida por Referer: precisa do download pelo service worker
  const m = await translate('/manga.html', 'outro-dominio', 2);
  const swFetches = imageLog.filter(e => e.dest === 'empty');
  console.log('downloads feitos pelo service worker:', JSON.stringify(swFetches));
  expect(swFetches.length >= 1 && swFetches.every(e => e.referer === 'http://localhost:9000/manga.html'), 'o service worker deveria baixar a imagem com o Referer da página');
  // posições: a página desenhada tem balões em (700,300) e (250,300) de 1000x1000, exibida a 500px
  const centers = m.balloons.map(b => [b.cx, b.cy]);
  expect(centers.some(c => Math.abs(c[0] - 350) < 8 && Math.abs(c[1] - 150) < 8) && centers.some(c => Math.abs(c[0] - 125) < 8 && Math.abs(c[1] - 150) < 8), 'balões fora da posição esperada: ' + JSON.stringify(centers));

  // 3) tira de webtoon alta (800x9000) em outro domínio
  const s = await translate('/strip.html', 'webtoon', 4);
  const ys = s.balloons.map(b => b.cy).sort((a, b) => a - b);
  const expectedYs = [600, 2100, 5000, 8700].map(y => Math.round(y * 0.5));
  expect(ys.every((y, i) => Math.abs(y - expectedYs[i]) < 10), 'posição vertical dos balões do webtoon: ' + JSON.stringify(ys) + ' esperado ' + JSON.stringify(expectedYs));

  // 4) outro idioma de origem (inglês, via EasyOCR simulado): balões lidos por região, ordem esquerda -> direita
  await setSettings({ sourceLanguage: 'en' });
  const e = await translate('/manga.html', 'ingles', 2);
  const texts = e.balloons.map(b => b.text);
  console.log('textos em inglês (ordem de criação):', JSON.stringify(texts));

  await context.close();
  images.close(); site.close(); backend.kill();
  console.log('--- log do backend de teste ---\n' + backendLog.trim());
  console.log(ok ? 'TODOS OS CENÁRIOS PASSARAM' : 'HOUVE FALHAS');
  process.exit(ok ? 0 : 1);
})().catch(err => { console.error('ERRO NO TESTE:', err); try { backend.kill(); } catch {} process.exit(2); });
