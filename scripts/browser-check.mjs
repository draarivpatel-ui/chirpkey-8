// browser-check.mjs: real headless Chromium smoke audit for the workbench,
// design explorer and the custom link-budget channel regression. Playwright is
// resolved from the npx cache or a local install and is never a runtime dependency.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, extname, resolve, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(import.meta.url);
let chromium = null;
const candidates = ['playwright'];
try {
  const npx = join(process.env.HOME || '', '.npm/_npx');
  for (const d of readdirSync(npx)) candidates.push(join(npx, d, 'node_modules/playwright'));
} catch { /* no npx cache */ }
for (const c of candidates) {
  try { ({ chromium } = require(c)); break; } catch { /* next */ }
}
if (!chromium) {
  console.error('FAIL  playwright is not installed');
  process.exit(2);
}

const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8', '.ino': 'text/plain; charset=utf-8',
  '.kicad_pcb': 'text/plain; charset=utf-8', '.kicad_sch': 'text/plain; charset=utf-8', '.kicad_pro': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.step': 'application/octet-stream', '.stl': 'application/octet-stream', '.zip': 'application/zip'
}));
const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = normalize(join(ROOT, rel));
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': types.get(extname(file)) || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const results = [];
let consoleErrors = 0, pageErrors = 0, externalRequests = 0, failedRequests = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const executablePath = process.env.BROWSER_CHROME_BIN || process.env.CHROME_PATH || process.env.CHROME_BIN;
const launchOptions = { headless: true, args: ['--headless=new', '--mute-audio', '--disable-blink-features=AutomationControlled', '--no-sandbox', '--disable-dev-shm-usage'] };
if (executablePath) launchOptions.executablePath = executablePath;
else launchOptions.channel = 'chrome';
let browser;
try { browser = await chromium.launch(launchOptions); }
catch {
  const fallback = { ...launchOptions };
  delete fallback.channel;
  browser = await chromium.launch(fallback);
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await ctx.newPage();
const base = new URL(url).origin;
page.on('console', m => { if (m.type() === 'error') consoleErrors++; });
page.on('pageerror', () => pageErrors++);
page.on('request', r => { if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) externalRequests++; });
page.on('requestfailed', () => failedRequests++);

await page.goto(`${url}#ck=ch=custom&snr=0&drift=1.5&sr=16000&jam=-1`, { waitUntil: 'networkidle' });
check('page loads over local HTTP', true);
check('title identifies ChirpKey-8', (await page.title()).includes('ChirpKey-8'));

await page.waitForFunction(() => /FRAME VERIFIED|CRC PASS/.test(document.getElementById('verdict')?.textContent || ''), null, { timeout: 12000 });
check('workbench decodes the live frame', true, (await page.locator('#verdict').textContent()).trim().slice(0, 60));
const bitCount = await page.locator('#framemap .bit').count();
check('frame map renders 88 bit chips', bitCount === 88, `${bitCount}`);
await page.waitForFunction(() => /Loaded \d+ footprints/.test(document.getElementById('status')?.textContent || ''), null, { timeout: 12000 });
check('design explorer parses local KiCad and BOM sources', await page.locator('#explorer').isVisible());
check('link-budget lab is revealed after module import', await page.locator('#lab').isVisible());

await page.waitForFunction(() => /Envelope done:/.test(document.getElementById('lab-status')?.textContent || ''), null, { timeout: 120000 });
const status = (await page.locator('#lab-status').textContent()).trim();
check('envelope sweep completes for the custom bookmark state', /Envelope done:/.test(status), status);
const rows = await page.locator('#lab-channels tr').count();
check('custom state adds a sixth evaluated channel row', rows === 6, `${rows} rows`);
const custom = page.locator('#lab-channels tr[data-channel="custom"]');
check('custom row exists', await custom.count() === 1);
const cells = await custom.locator('td').allTextContents();
check('custom row uses bookmark SNR and drift', cells[1] === '0' && cells[2] === '+1.5%', cells.slice(0, 3).join('|'));
check('custom row reaches a decode verdict', !/no frame|crc reject|…/.test(cells[7] || ''), cells[7] || 'missing');
check('custom detail reports exact payload parity', /Custom channel: seq 42, payload exact match/.test(await page.locator('#lab-cell-detail').textContent()));
const bars = await page.locator('#lab-margin rect.bar').count();
check('custom decision-margin strip renders 88 real bit decisions', bars === 88, `${bars}`);
const heatCells = await page.locator('#lab-heat rect.cell').count();
check('operating envelope renders 25 cells', heatCells === 25, `${heatCells}`);
const digest = (await page.locator('#lab-digest').textContent()).match(/[0-9a-f]{64}/)?.[0] || '';
check('audited lab digest is stamped', /^[0-9a-f]{64}$/.test(digest), digest.slice(0, 12));
const link = await page.locator('#lab-link').inputValue();
check('share link preserves the custom state', link.includes('ch=custom') && link.includes('snr=0') && link.includes('drift=1.5'), link.split('#').at(-1));
const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, document.body.scrollWidth - document.body.clientWidth));
check('zero horizontal overflow at desktop width', overflow <= 0, `${overflow}px`);

await browser.close();
await new Promise(r => server.close(r));
check('zero console errors', consoleErrors === 0, `${consoleErrors}`);
check('zero uncaught page errors', pageErrors === 0, `${pageErrors}`);
check('zero external network requests', externalRequests === 0, `${externalRequests}`);
check('zero failed requests', failedRequests === 0, `${failedRequests}`);
const fails = results.filter(r => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} browser checks passed; consoleErrors=${consoleErrors} pageErrors=${pageErrors} external=${externalRequests} failedReq=${failedRequests}`);
process.exit(fails.length ? 1 : 0);
