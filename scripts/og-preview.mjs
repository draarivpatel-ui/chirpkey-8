// Renders the social preview card (docs/og-preview.png, 1200 x 630) with headless Chrome.
// Node stdlib only. Usage: node scripts/og-preview.mjs
// Env: CHROME_PATH points at a Chrome or Chromium binary when it is not in the default location.
// On macOS, keep the render off the foreground:
//   taskpolicy -c background nice -n 15 node scripts/og-preview.mjs
//
// The card markup below is served on 127.0.0.1, captured at 2x device scale and box filtered
// down to 1200 x 630, so the PNG depends only on this file, the installed fonts and the Chrome
// build. A throwaway Chrome profile in one temp folder is removed on exit, together with the
// local server, whether the run succeeds or fails.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inflateSync, deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUTPUT = join(ROOT, 'docs', 'og-preview.png');
const WIDTH = 1200;
const HEIGHT = 630;
const SCALE = 2;

const CARD = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>ChirpKey-8 preview card</title>
<style>
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body { background: #101719; color: #e6eee9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  .card { position: relative; box-sizing: border-box; width: 1200px; height: 630px; padding: 56px 72px; display: flex; flex-direction: column; }
  h1 { margin: 0; font-size: 122px; line-height: 1; font-weight: 800; letter-spacing: -0.05em; white-space: nowrap; }
  h1 em { font-style: normal; color: #c8ec86; }
  .frame { display: grid; grid-template-columns: repeat(11, 1fr); gap: 8px; width: 600px; margin-top: 60px; }
  .byte { box-sizing: border-box; padding: 7px 6px 6px; border: 1.5px solid #324348; border-radius: 9px; background: #182225; }
  .byte.sync { border-color: #f2b675; }
  .byte.payload { border-color: #3a5a78; }
  .byte.crc { border-color: #c8ec86; }
  .byte span { display: block; margin-bottom: 5px; font: 600 10px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #a9bbb5; text-align: center; }
  .bits { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px; }
  .bits i { display: block; height: 12px; border-radius: 3px; background: #34453a; }
  .byte.preamble .bits i.on { background: #e6eee9; }
  .byte.sync .bits i.on { background: #f2b675; }
  .byte.payload .bits i.on { background: #75b8ee; }
  .byte.crc .bits i.on { background: #c8ec86; }
  .chips { display: flex; flex-wrap: wrap; gap: 12px; margin-top: auto; max-width: 624px; }
  .chip { padding: 10px 18px; border: 1.5px solid #324348; border-radius: 999px; background: #182225; color: #cfd8d2; font-size: 20px; font-weight: 650; }
  .brand { display: flex; align-items: center; gap: 16px; margin-top: 28px; }
  .brand svg { display: block; }
  .brand .name { font-size: 34px; font-weight: 800; letter-spacing: -0.02em; }
  .url { margin-left: auto; font: 500 22px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #a9bbb5; }
  .art { position: absolute; left: 704px; top: 56px; width: 424px; height: 440px; }
</style>
</head>
<body>
<svg class="art" viewBox="0 0 424 440" aria-hidden="true">
  <rect x="1" y="1" width="422" height="438" rx="20" fill="#182225" stroke="#324348" stroke-width="2"/>
  <path d="M156 82H110" stroke="#f2b675" stroke-width="3" stroke-linecap="round"/>
  <path d="M296 82H316" stroke="#c8ec86" stroke-width="3" stroke-linecap="round"/>
  <circle cx="78" cy="82" r="30" fill="#101719" stroke="#f2b675" stroke-width="3"/>
  <circle cx="78" cy="82" r="9" fill="#f2b675"/>
  <g fill="#98afa2">
    <rect x="140" y="54" width="16" height="10" rx="2"/><rect x="140" y="72" width="16" height="10" rx="2"/>
    <rect x="140" y="90" width="16" height="10" rx="2"/><rect x="140" y="108" width="16" height="10" rx="2"/>
    <rect x="280" y="54" width="16" height="10" rx="2"/><rect x="280" y="72" width="16" height="10" rx="2"/>
    <rect x="280" y="90" width="16" height="10" rx="2"/><rect x="280" y="108" width="16" height="10" rx="2"/>
  </g>
  <rect x="156" y="46" width="124" height="72" rx="9" fill="#203035" stroke="#617770" stroke-width="2"/>
  <circle cx="172" cy="62" r="4" fill="#101719"/>
  <text x="222" y="87" text-anchor="middle" class="mono" font-size="16" font-weight="700" fill="#e6eee9" letter-spacing="1">ATTINY412</text>
  <g fill="none" stroke="#c8ec86" stroke-width="3" stroke-linecap="round">
    <path d="M326 70q10 12 0 24"/>
    <path d="M342 60q18 22 0 44"/>
    <path d="M358 50q28 32 0 64"/>
  </g>
  <rect x="24" y="126" width="376" height="92" rx="12" fill="#0b1213" stroke="#324348" stroke-width="2"/>
  <path d="M32 172H392" stroke="#1f3235" stroke-width="1.5"/>
  <path d="M32.0 172.0L33.5 146.9L35.0 146.9L36.5 172.0L38.0 197.1L39.5 197.1L41.0 172.0L42.5 146.9L44.0 146.9L45.5 172.0L47.0 197.1L48.5 197.1L50.0 172.0L51.5 143.0L53.0 172.0L54.5 201.0L56.0 172.0L57.5 143.0L59.0 172.0L60.5 201.0L62.0 172.0L63.5 143.0L65.0 172.0L66.5 201.0L68.0 172.0L69.5 146.9L71.0 146.9L72.5 172.0L74.0 197.1L75.5 197.1L77.0 172.0L78.5 146.9L80.0 146.9L81.5 172.0L83.0 197.1L84.5 197.1L86.0 172.0L87.5 143.0L89.0 172.0L90.5 201.0L92.0 172.0L93.5 143.0L95.0 172.0L96.5 201.0L98.0 172.0L99.5 143.0L101.0 172.0L102.5 201.0L104.0 172.0L105.5 146.9L107.0 146.9L108.5 172.0L110.0 197.1L111.5 197.1L113.0 172.0L114.5 146.9L116.0 146.9L117.5 172.0L119.0 197.1L120.5 197.1L122.0 172.0L123.5 143.0L125.0 172.0L126.5 201.0L128.0 172.0L129.5 143.0L131.0 172.0L132.5 201.0L134.0 172.0L135.5 143.0L137.0 172.0L138.5 201.0L140.0 172.0L141.5 146.9L143.0 146.9L144.5 172.0L146.0 197.1L147.5 197.1L149.0 172.0L150.5 146.9L152.0 146.9L153.5 172.0L155.0 197.1L156.5 197.1L158.0 172.0L159.5 143.0L161.0 172.0L162.5 201.0L164.0 172.0L165.5 143.0L167.0 172.0L168.5 201.0L170.0 172.0L171.5 143.0L173.0 172.0L174.5 201.0L176.0 172.0L177.5 146.9L179.0 146.9L180.5 172.0L182.0 197.1L183.5 197.1L185.0 172.0L186.5 146.9L188.0 146.9L189.5 172.0L191.0 197.1L192.5 197.1L194.0 172.0L195.5 143.0L197.0 172.0L198.5 201.0L200.0 172.0L201.5 143.0L203.0 172.0L204.5 201.0L206.0 172.0L207.5 143.0L209.0 172.0L210.5 201.0L212.0 172.0L213.5 146.9L215.0 146.9L216.5 172.0L218.0 197.1L219.5 197.1L221.0 172.0L222.5 146.9L224.0 146.9L225.5 172.0L227.0 197.1L228.5 197.1L230.0 172.0L231.5 143.0L233.0 172.0L234.5 201.0L236.0 172.0L237.5 143.0L239.0 172.0L240.5 201.0L242.0 172.0L243.5 143.0L245.0 172.0L246.5 201.0L248.0 172.0L249.5 143.0L251.0 172.0L252.5 201.0L254.0 172.0L255.5 143.0L257.0 172.0L258.5 201.0L260.0 172.0L261.5 143.0L263.0 172.0L264.5 201.0L266.0 172.0L267.5 143.0L269.0 172.0L270.5 201.0L272.0 172.0L273.5 143.0L275.0 172.0L276.5 201.0L278.0 172.0L279.5 143.0L281.0 172.0L282.5 201.0L284.0 172.0L285.5 146.9L287.0 146.9L288.5 172.0L290.0 197.1L291.5 197.1L293.0 172.0L294.5 146.9L296.0 146.9L297.5 172.0L299.0 197.1L300.5 197.1L302.0 172.0L303.5 143.0L305.0 172.0L306.5 201.0L308.0 172.0L309.5 143.0L311.0 172.0L312.5 201.0L314.0 172.0L315.5 143.0L317.0 172.0L318.5 201.0L320.0 172.0L321.5 146.9L323.0 146.9L324.5 172.0L326.0 197.1L327.5 197.1L329.0 172.0L330.5 146.9L332.0 146.9L333.5 172.0L335.0 197.1L336.5 197.1L338.0 172.0L339.5 146.9L341.0 146.9L342.5 172.0L344.0 197.1L345.5 197.1L347.0 172.0L348.5 146.9L350.0 146.9L351.5 172.0L353.0 197.1L354.5 197.1L356.0 172.0L357.5 143.0L359.0 172.0L360.5 201.0L362.0 172.0L363.5 143.0L365.0 172.0L366.5 201.0L368.0 172.0L369.5 143.0L371.0 172.0L372.5 201.0L374.0 172.0L375.5 143.0L377.0 172.0L378.5 201.0L380.0 172.0L381.5 143.0L383.0 172.0L384.5 201.0L386.0 172.0L387.5 143.0L389.0 172.0L390.5 201.0L392.0 172.0" fill="none" stroke="#c8ec86" stroke-width="2.4" stroke-linejoin="round"/>
  <g class="mono" font-size="13" fill="#a9bbb5">
    <text x="24" y="244">space 2400 Hz</text>
    <text x="400" y="244" text-anchor="end">mark 3600 Hz</text>
  </g>
  <g class="mono" font-size="15" font-weight="700">
    <rect x="24" y="270" width="140" height="44" rx="9" fill="#2a4429" stroke="#3d5542" stroke-width="1.5"/>
    <text x="94" y="298" text-anchor="middle" fill="#c8ec86">FRAME OK</text>
    <rect x="176" y="270" width="112" height="44" rx="9" fill="#4a3f22" stroke="#5c4f2a" stroke-width="1.5"/>
    <text x="232" y="298" text-anchor="middle" fill="#f2d98b">CRC PASS</text>
    <rect x="300" y="270" width="100" height="44" rx="9" fill="#203035" stroke="#617770" stroke-width="1.5"/>
    <text x="350" y="298" text-anchor="middle" fill="#a9bbb5">16 ms bit</text>
  </g>
  <path d="M24 340H400" stroke="#324348" stroke-width="1.5"/>
  <g class="mono" font-size="14" fill="#a9bbb5">
    <rect x="24" y="372" width="14" height="14" rx="3" fill="#e6eee9"/><text x="46" y="384">preamble</text>
    <rect x="128" y="372" width="14" height="14" rx="3" fill="#f2b675"/><text x="150" y="384">sync</text>
    <rect x="204" y="372" width="14" height="14" rx="3" fill="#75b8ee"/><text x="226" y="384">payload</text>
    <rect x="304" y="372" width="14" height="14" rx="3" fill="#c8ec86"/><text x="326" y="384">CRC</text>
  </g>
  <text x="24" y="418" class="mono" font-size="14" fill="#617770">88 bits on air, 11 bytes, one chirp</text>
</svg>
<main class="card">
  <h1>ChirpKey<em>-8</em></h1>
  <div class="frame" aria-hidden="true">
    <div class="byte preamble"><span>PRE</span><div class="bits"><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i></div></div>
    <div class="byte preamble"><span>PRE</span><div class="bits"><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i></div></div>
    <div class="byte preamble"><span>PRE</span><div class="bits"><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i></div></div>
    <div class="byte preamble"><span>PRE</span><div class="bits"><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i class="on"></i></div></div>
    <div class="byte sync"><span>SYNC</span><div class="bits"><i class="on"></i><i class="on"></i><i></i><i class="on"></i><i></i><i></i><i class="on"></i><i class="on"></i></div></div>
    <div class="byte payload"><span>ID</span><div class="bits"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i class="on"></i></div></div>
    <div class="byte payload"><span>ID</span><div class="bits"><i></i><i></i><i></i><i></i><i class="on"></i><i></i><i></i><i></i></div></div>
    <div class="byte payload"><span>ID</span><div class="bits"><i></i><i class="on"></i><i></i><i></i><i></i><i></i><i></i><i class="on"></i></div></div>
    <div class="byte payload"><span>ID</span><div class="bits"><i></i><i class="on"></i><i></i><i class="on"></i><i></i><i></i><i class="on"></i><i></i></div></div>
    <div class="byte payload"><span>SEQ</span><div class="bits"><i></i><i></i><i></i><i></i><i></i><i></i><i class="on"></i><i class="on"></i></div></div>
    <div class="byte crc"><span>CRC</span><div class="bits"><i></i><i></i><i></i><i class="on"></i><i></i><i></i><i></i><i></i></div></div>
  </div>
  <div class="chips">
    <span class="chip">88-bit frame</span>
    <span class="chip">Decoder workbench</span>
    <span class="chip">Link-budget lab</span>
  </div>
  <div class="brand">
    <svg viewBox="0 0 48 48" width="46" height="46" aria-hidden="true"><rect x="1" y="1" width="46" height="46" rx="11" fill="#182225" stroke="#324348" stroke-width="2"/><circle cx="24" cy="24" r="13" fill="none" stroke="#c8ec86" stroke-width="3"/><circle cx="24" cy="24" r="5" fill="#c8ec86"/></svg>
    <span class="name">ChirpKey-8</span>
    <span class="url">aariv.xyz/chirpkey-8</span>
  </div>
</main>
</body>
</html>`;

/* ---------- PNG codec (8 bit RGB and RGBA, no interlacing) ---------- */

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file');
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  for (let offset = 8; offset + 12 <= buf.length;) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (crc32(buf.subarray(offset + 4, offset + 8 + length)) !== buf.readUInt32BE(offset + 8 + length)) {
      throw new Error(`corrupt ${type} chunk`);
    }
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const colorType = data[9];
      if (depth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`unsupported PNG format: depth ${depth}, type ${colorType}`);
      if (data[10] !== 0 || data[11] !== 0 || data[12] !== 0) throw new Error('unsupported PNG compression, filter or interlace');
      channels = colorType === 2 ? 3 : 4;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos];
    pos += 1;
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    const prior = y ? pixels.subarray((y - 1) * stride, y * stride) : null;
    raw.copy(row, 0, pos, pos + stride);
    pos += stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = prior ? prior[x] : 0;
      const corner = prior && x >= channels ? prior[x - channels] : 0;
      if (filter === 1) row[x] = (row[x] + left) & 0xff;
      else if (filter === 2) row[x] = (row[x] + up) & 0xff;
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, corner)) & 0xff;
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
    }
  }
  return { width, height, channels, pixels };
}

function encodePng({ width, height, channels, pixels }) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 3 ? 2 : 6;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* Averages each SCALE x SCALE block. Colors are weighted by alpha so transparent edges stay clean. */
function downsample(image) {
  const { channels, pixels } = image;
  const width = image.width / SCALE;
  const height = image.height / SCALE;
  const opaque = channels === 3 || !pixels.some((v, i) => i % 4 === 3 && v !== 255);
  const outChannels = opaque ? 3 : 4;
  const out = Buffer.alloc(width * height * outChannels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < SCALE; dy += 1) {
        for (let dx = 0; dx < SCALE; dx += 1) {
          const i = ((y * SCALE + dy) * image.width + x * SCALE + dx) * channels;
          const alpha = channels === 4 ? pixels[i + 3] : 255;
          r += pixels[i] * alpha;
          g += pixels[i + 1] * alpha;
          b += pixels[i + 2] * alpha;
          a += alpha;
        }
      }
      const o = (y * width + x) * outChannels;
      out[o] = Math.round(r / a);
      out[o + 1] = Math.round(g / a);
      out[o + 2] = Math.round(b / a);
      if (outChannels === 4) out[o + 3] = Math.round(a / (SCALE * SCALE));
    }
  }
  return { width, height, channels: outChannels, pixels: out };
}

/* ---------- Capture ---------- */

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found; set CHROME_PATH to a Chrome or Chromium binary');
  return found;
}

function serveCard(html) {
  const body = Buffer.from(html, 'utf8');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-length': body.length });
    res.end(body);
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolvePromise({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

function capture(url, workDir) {
  const shot = join(workDir, 'capture.png');
  const args = [
    '--headless=new',
    `--user-data-dir=${join(workDir, 'profile')}`,
    `--screenshot=${shot}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    `--force-device-scale-factor=${SCALE}`,
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--metrics-recording-only',
    '--mute-audio',
    '--lang=en-US',
    '--virtual-time-budget=2000',
    '--run-all-compositor-stages-before-draw',
    url,
  ];
  return new Promise((resolvePromise, reject) => {
    const chrome = spawn(findChrome(), args, { stdio: 'ignore' });
    const timer = setTimeout(() => {
      chrome.kill('SIGKILL');
      reject(new Error('Chrome capture timed out'));
    }, 60000);
    chrome.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    chrome.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0 && existsSync(shot)) resolvePromise(readFileSync(shot));
      else reject(new Error(`Chrome capture failed (exit ${code})`));
    });
  });
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'og-preview-'));
  let handle = null;
  try {
    handle = await serveCard(CARD);
    const shot = await capture(handle.url, workDir);
    const image = decodePng(shot);
    if (image.width !== WIDTH * SCALE || image.height !== HEIGHT * SCALE) {
      throw new Error(`captured ${image.width}x${image.height}, expected ${WIDTH * SCALE}x${HEIGHT * SCALE}`);
    }
    const png = encodePng(downsample(image));
    mkdirSync(dirname(OUTPUT), { recursive: true });
    writeFileSync(OUTPUT, png);
    console.log(`${OUTPUT} ${WIDTH}x${HEIGHT} ${png.length} bytes sha256 ${createHash('sha256').update(png).digest('hex')}`);
  } finally {
    if (handle) {
      handle.server.closeAllConnections();
      await new Promise((done) => handle.server.close(done));
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(130));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
