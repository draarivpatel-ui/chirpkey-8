import { boardModel, schematicModel, validateBOM, safeSupplierURL, child, children,
  FSK, carrierHz, encodeFrame, frameBits, synthesize, addAwgn, attackBit, decodeFrame, spectrogram } from './core.js';

const $ = id => document.getElementById(id);
const ns = 'http://www.w3.org/2000/svg';
const money = value => `$${(Number(value) / 100).toFixed(2)}`;
function svg(tag, attrs = {}, text) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}
function field(list, name, value) {
  const dt = document.createElement('dt'), dd = document.createElement('dd');
  dt.textContent = name; dd.textContent = value; list.append(dt, dd);
}
async function source(path, json = false) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
  return json ? response.json() : response.text();
}

async function start() {
  const [pcb, sch, bom] = await Promise.all([source('chirpkey8.kicad_pcb'), source('chirpkey8.kicad_sch'), source('bom.json', true)]);
  const board = boardModel(pcb), schematic = schematicModel(sch), budget = validateBOM(bom);
  const byRef = new Map(bom.rows.flatMap(row => row.references.map(ref => [ref, row])));
  let selected = '', view = [-1, -1, 34, 26];
  function inspect(ref) {
    selected = ref;
    const row = byRef.get(ref), fp = board.footprints.find(f => f.ref === ref);
    $('detail-title').textContent = ref;
    $('detail-body').textContent = row?.description ?? fp?.value ?? 'Source component';
    $('detail-fields').replaceChildren();
    if (row) {
      field($('detail-fields'), 'Manufacturer part number', row.partNumber);
      field($('detail-fields'), 'Manufacturer', row.manufacturer);
      field($('detail-fields'), 'Quantity / unit estimate', `${row.quantity} / $${row.unitPrice}`);
      field($('detail-fields'), 'Price evidence', row.quoteStatus);
      $('supplier-link').href = safeSupplierURL(row.sourceUrl);
    }
    if (fp) {
      field($('detail-fields'), 'Board position', `${fp.x}, ${fp.y} mm`);
      field($('detail-fields'), 'Connected nets', [...new Set(fp.pads.map(p => p.netName))].join(', '));
    }
    $('supplier-link').hidden = !row;
    document.querySelectorAll('[data-ref]').forEach(n => {
      const match = n.dataset.ref === selected;
      n.classList.toggle('selected', match);
      if (n.getAttribute('role') === 'button') n.setAttribute('aria-pressed', String(match));
    });
  }
  function selectable(node, ref) {
    node.dataset.ref = ref; node.setAttribute('tabindex', '0'); node.setAttribute('role', 'button');
    node.setAttribute('aria-label', `Inspect ${ref}`); node.setAttribute('aria-pressed', String(ref === selected));
    node.addEventListener('click', () => inspect(ref));
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inspect(ref); }
    });
    node.classList.toggle('selected', ref === selected);
    return node;
  }
  for (const net of board.nets.filter(n => n.id)) {
    const option = document.createElement('option'); option.value = net.id; option.textContent = net.name;
    $('net-filter').append(option);
  }
  function renderPCB() {
    const root = $('pcb-svg'); root.replaceChildren(); root.setAttribute('viewBox', view.join(' '));
    const bx = Math.min(...board.outline.flatMap(l => [l.a[0], l.b[0]])), by = Math.min(...board.outline.flatMap(l => [l.a[1], l.b[1]]));
    root.append(svg('rect', { x: bx, y: by, width: Math.max(...board.outline.flatMap(l => [l.a[0], l.b[0]])) - bx,
      height: Math.max(...board.outline.flatMap(l => [l.a[1], l.b[1]])) - by, rx: .3, fill: '#15352e' }));
    const net = $('net-filter').value, front = $('front-layer').checked, back = $('back-layer').checked;
    const opacity = id => !net || String(id) === net ? 1 : .16;
    for (const segment of board.segments) {
      if (!(segment.layer === 'F.Cu' ? front : back)) continue;
      root.append(svg('line', { x1: segment.a[0], y1: segment.a[1], x2: segment.b[0], y2: segment.b[1],
        stroke: segment.layer === 'F.Cu' ? '#f2b675' : '#75b8ee', 'stroke-width': segment.width, 'stroke-linecap': 'round', opacity: opacity(segment.net) }));
    }
    for (const via of board.vias) if (front || back) {
      root.append(svg('circle', { cx: via.at[0], cy: via.at[1], r: via.size / 2, fill: '#e4ce8b', opacity: opacity(via.net) }));
      root.append(svg('circle', { cx: via.at[0], cy: via.at[1], r: via.drill / 2, fill: '#101719' }));
    }
    for (const fp of board.footprints) {
      const group = selectable(svg('g', { class: 'footprint' }), fp.ref);
      const padXs = fp.pads.map(p => p.x), padYs = fp.pads.map(p => p.y);
      const minX = Math.min(...padXs) - 1, minY = Math.min(...padYs) - 1;
      const rawW = Math.max(...padXs) - Math.min(...padXs) + 2, rawH = Math.max(...padYs) - Math.min(...padYs) + 2;
      const hitW = Math.max(5, rawW), hitH = Math.max(5, rawH);
      group.append(svg('rect', { class: 'hit', x: minX + rawW / 2 - hitW / 2, y: minY + rawH / 2 - hitH / 2,
        width: hitW, height: hitH, fill: 'transparent', stroke: 'none' }));
      group.append(svg('rect', { x: minX, y: minY,
        width: rawW, height: rawH,
        fill: 'transparent', stroke: '#a9bbb5', 'stroke-width': .12 }));
      for (const pad of fp.pads) {
        if (pad.layers.includes('*.Cu') ? !(front || back) : !pad.layers.some(l => l === 'F.Cu' ? front : l === 'B.Cu' && back)) continue;
        group.append(svg('rect', { x: pad.x - pad.w / 2, y: pad.y - pad.h / 2, width: pad.w, height: pad.h,
          rx: pad.shape === 'circle' || pad.shape === 'oval' ? Math.min(pad.w, pad.h) / 2 : .12,
          fill: '#e4ce8b', opacity: opacity(pad.net) }));
        if (pad.drill) group.append(svg('circle', { cx: pad.x, cy: pad.y, r: pad.drill / 2, fill: '#101719' }));
      }
      if ($('silk-layer').checked) group.append(svg('text', { x: fp.x, y: Math.min(...padYs) - 1.3, fill: '#e6eee9', 'font-size': .9, 'text-anchor': 'middle' }, fp.ref));
      root.append(group);
    }
    for (const line of board.outline) root.append(svg('line', { x1: line.a[0], y1: line.a[1], x2: line.b[0], y2: line.b[1], stroke: '#c8ec86', 'stroke-width': .15 }));
    if ($('silk-layer').checked) for (const label of board.texts.filter(t => t.layer === 'F.SilkS')) {
      root.append(svg('text', { x: label.at[0], y: label.at[1], 'font-size': label.size, fill: '#e6eee9' }, label.text));
    }
  }
  function renderSchematic() {
    const root = $('schematic-svg');
    for (const wire of schematic.wires) root.append(svg('polyline', { points: wire.map(p => p.join(',')).join(' '), fill: 'none', stroke: '#82c4a2', 'stroke-width': .3 }));
    for (const label of schematic.labels) {
      const at = child(label, 'at'); root.append(svg('text', { x: at[1], y: at[2] - .6, fill: '#c8ec86', 'font-size': 1.4 }, label[1]));
    }
    for (const symbol of schematic.symbols) {
      const group = selectable(svg('g', { transform: `translate(${symbol.at[0]} ${symbol.at[1]}) rotate(${-symbol.at[2]})` }), symbol.ref);
      for (const unit of children(symbol.lib, 'symbol')) for (const rect of children(unit, 'rectangle')) {
        const a = child(rect, 'start').slice(1), b = child(rect, 'end').slice(1);
        group.append(svg('rect', { x: Math.min(a[0], b[0]), y: -Math.max(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]), fill: '#203035', stroke: '#e4ce8b', 'stroke-width': .25 }));
      }
      for (const pin of symbol.pins) {
        const [x, y, angle] = pin.at, r = angle * Math.PI / 180;
        group.append(svg('line', { x1: x, y1: -y, x2: x + Math.cos(r) * pin.length, y2: -y - Math.sin(r) * pin.length, stroke: '#e4ce8b', 'stroke-width': .25 }));
        group.append(svg('text', { x: x, y: -y - .5, fill: '#a9bbb5', 'font-size': .95 }, `${pin.n} ${pin.name}`));
      }
      root.append(group);
      for (const prop of children(symbol.node, 'property').filter(p => ['Reference', 'Value'].includes(p[1]))) {
        const at = child(prop, 'at');
        root.append(svg('text', { x: at[1], y: at[2], fill: '#e6eee9', 'font-size': 1.4 }, prop[2]));
      }
    }
    for (const text of schematic.texts) {
      const at = child(text, 'at'); root.append(svg('text', { x: at[1], y: at[2], fill: '#a9bbb5', 'font-size': 1.3 }, text[1]));
    }
  }
  function renderBOM() {
    const query = $('bom-filter').value.trim().toLowerCase();
    const rows = bom.rows.filter(row => [row.references.join(' '), row.partNumber, row.description, row.supplier].join(' ').toLowerCase().includes(query));
    $('bom-body').replaceChildren();
    for (const row of rows) {
      const tr = document.createElement('tr'), refs = document.createElement('td');
      for (const ref of row.references) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = ref; button.dataset.ref = ref;
        button.addEventListener('click', () => inspect(ref)); button.classList.toggle('selected', selected === ref); refs.append(button);
      }
      tr.append(refs);
      for (const text of [row.partNumber, row.quantity, `$${row.unitPrice}`, `$${row.lineTotal}`, row.supplier]) {
        const td = document.createElement('td'); td.textContent = text; tr.append(td);
      }
      $('bom-body').append(tr);
    }
    $('bom-count').textContent = `${rows.length} of ${bom.rows.length} BOM rows. Totals always include all rows.`;
  }
  $('estimate').textContent = `${money(budget.total)} estimated total`;
  wbTruth.bom = `BOM ${money(budget.subtotal)} parts + PCB, ${money(budget.total)} estimated total, inside the $18.40 target and $35.00 grant cap.`;
  renderTruth();
  for (const [name, amount] of [['Parts + PCB', budget.subtotal], ['Shipping allowance', BigInt(bom.pricing.shippingAllowance.replace('.', ''))], ['Tax allowance', BigInt(bom.pricing.taxAllowance.replace('.', ''))], ['Estimated total', budget.total]]) field($('totals'), name, money(amount));
  const tabs = [...document.querySelectorAll('[data-tab]')];
  function activate(tab, focus = false) {
    for (const item of tabs) {
      const active = item === tab; item.setAttribute('aria-selected', String(active)); item.tabIndex = active ? 0 : -1;
      $(`panel-${item.dataset.tab}`).hidden = !active;
    }
    if (focus) tab.focus();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next !== undefined) { event.preventDefault(); activate(tabs[next], true); }
    });
  });
  for (const id of ['front-layer', 'back-layer', 'silk-layer', 'net-filter']) $(id).addEventListener('change', renderPCB);
  $('bom-filter').addEventListener('input', renderBOM);
  function zoom(factor, px = .5, py = .5) {
    const width = Math.min(102, Math.max(5, view[2] * factor)), ratio = width / view[2];
    view = [view[0] + view[2] * px * (1 - ratio), view[1] + view[3] * py * (1 - ratio), width, view[3] * ratio];
    $('pcb-svg').setAttribute('viewBox', view.join(' '));
  }
  document.querySelectorAll('[data-zoom]').forEach(button => button.addEventListener('click', () => {
    if (button.dataset.zoom === 'reset') { view = [-1, -1, 34, 26]; $('pcb-svg').setAttribute('viewBox', view.join(' ')); }
    else zoom(button.dataset.zoom === 'in' ? .8 : 1.25);
  }));
  $('pcb-svg').addEventListener('wheel', event => {
    event.preventDefault(); const rect = $('pcb-svg').getBoundingClientRect();
    zoom(event.deltaY < 0 ? .9 : 1.1, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  }, { passive: false });
  let drag;
  $('pcb-svg').style.touchAction = 'none';
  $('pcb-svg').addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('[data-ref]')) return;
    drag = { x: event.clientX, y: event.clientY, view: [...view] }; $('pcb-svg').setPointerCapture(event.pointerId);
  });
  $('pcb-svg').addEventListener('pointermove', event => {
    if (!drag) return; const rect = $('pcb-svg').getBoundingClientRect();
    const scale = Math.min(rect.width / drag.view[2], rect.height / drag.view[3]);
    view = [drag.view[0] - (event.clientX - drag.x) / scale, drag.view[1] - (event.clientY - drag.y) / scale, ...drag.view.slice(2)];
    $('pcb-svg').setAttribute('viewBox', view.join(' '));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) $('pcb-svg').addEventListener(type, () => { drag = undefined; });
  renderPCB(); renderSchematic(); renderBOM();
  $('explorer').hidden = false;
  $('status').textContent = `Loaded ${board.footprints.length} footprints, ${board.segments.length} routed segments and ${schematic.symbols.length} symbols from the local KiCad files. Preview only, not ERC/DRC.`;
}

// ---------------- Acoustic FSK workbench ----------------
// One click synthesizes the exact frame the ATtiny412 firmware emits,
// optionally degrades it with room noise, clock drift or a jammed symbol,
// then decodes it with the same Goertzel + CRC-8 chain a laptop mic would use.
const wb = { seq: 0, lastSeen: -1, last: null, audio: null };
const wbTruth = { bom: '' };
const TONE = { mark: '#c8ec86', space: '#75b8ee' };
const ROLE_COLOR = { preamble: '#75857e', sync: '#f2b675', payload: '#c8ec86', crc: '#e4ce8b' };
const hex2 = b => (b >>> 0).toString(16).padStart(2, '0').toUpperCase();

function renderTruth(extra = '') {
  const m = carrierHz(FSK.markHz), s = carrierHz(FSK.spaceHz);
  $('wb-truth').textContent = `Decoded live in this page from the firmware bitstream itself: ${m.hz.toFixed(1)} Hz mark (CCMP ${m.ccmp}), ${s.hz.toFixed(1)} Hz space (CCMP ${s.ccmp}), 62.5 baud MSB-first, 11 bytes in 1.408 s. ${wbTruth.bom} ${extra}`.trim();
}

function fitCanvas(canvas, cssH) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(2, Math.round(canvas.clientWidth || canvas.parentElement.clientWidth || 600));
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [ctx, w, cssH];
}

function drawWave(samples, res) {
  const [ctx, w, h] = fitCanvas($('wave'), 140);
  ctx.fillStyle = '#122121'; ctx.fillRect(0, 0, w, h);
  const mid = h / 2, n = samples.length;
  const bitOf = s => Math.floor((s - res.startSample) / res.symbolSamples);
  for (let px = 0; px < w; px++) {
    const s0 = Math.floor(px / w * n), s1 = Math.max(s0 + 1, Math.ceil((px + 1) / w * n));
    const step = Math.max(1, Math.floor((s1 - s0) / 12));
    let mn = Infinity, mx = -Infinity;
    for (let s = s0; s < s1 && s < n; s += step) { if (samples[s] < mn) mn = samples[s]; if (samples[s] > mx) mx = samples[s]; }
    const b = bitOf(s0);
    ctx.strokeStyle = b >= 0 && b < res.bits.length ? (res.bits[b] ? TONE.mark : TONE.space) : '#56665f';
    ctx.globalAlpha = b >= 0 && b < res.bits.length ? .9 : .45;
    ctx.beginPath(); ctx.moveTo(px + .5, mid + mn * mid * .92); ctx.lineTo(px + .5, mid + mx * mid * .92); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(230,238,233,.14)';
  for (let b = 8; b < res.bits.length; b += 8) {
    const x = (res.startSample + b * res.symbolSamples) / n * w;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
}

function drawGoertzel(res, truthBits) {
  const [ctx, w, h] = fitCanvas($('goertzel'), 160);
  ctx.fillStyle = '#122121'; ctx.fillRect(0, 0, w, h);
  const syms = res.symbols;
  if (!syms.length) return;
  const maxE = Math.max(...syms.map(s => Math.max(s.mark, s.space)), 1e-9);
  const mid = h / 2, bw = w / syms.length;
  for (let i = 0; i < syms.length; i++) {
    const s = syms[i], wrong = truthBits && truthBits[i] && truthBits[i].bit !== s.bit;
    const mh = Math.sqrt(s.mark / maxE) * (mid - 14), sh = Math.sqrt(s.space / maxE) * (mid - 14);
    ctx.fillStyle = wrong ? '#e0705c' : TONE.mark;
    ctx.fillRect(i * bw + .5, mid - mh, Math.max(1, bw - 1), mh);
    ctx.fillStyle = wrong ? '#e0705c' : TONE.space;
    ctx.fillRect(i * bw + .5, mid, Math.max(1, bw - 1), sh);
  }
  ctx.strokeStyle = 'rgba(230,238,233,.35)';
  ctx.beginPath(); ctx.moveTo(0, mid + .5); ctx.lineTo(w, mid + .5); ctx.stroke();
  ctx.fillStyle = '#a9bbb5'; ctx.font = '10px ui-monospace,monospace';
  ctx.fillText('mark', 6, 12); ctx.fillText('space', 6, h - 4);
  ctx.fillStyle = 'rgba(230,238,233,.25)';
  for (let b = 8; b < syms.length; b += 8) ctx.fillRect(b * bw - .5, 0, 1, h);
}

function drawSpectro(samples) {
  const [ctx, w, h] = fitCanvas($('spectro'), 140);
  ctx.fillStyle = '#122121'; ctx.fillRect(0, 0, w, h);
  const spec = spectrogram(samples, { sampleRate: 48000, size: 1024, hop: 384, minHz: 1600, maxHz: 4400 });
  if (!spec.cols.length) return;
  let lo = Infinity, hi = -Infinity;
  for (const c of spec.cols) for (const v of c) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const cw = w / spec.cols.length, bh = h / spec.cols[0].length;
  const ramp = t => {
    const x = Math.min(1, Math.max(0, t));
    if (x < .45) { const u = x / .45; return `rgb(${18 + u * 28},${33 + u * 60},${33 + u * 41})`; }
    if (x < .8) { const u = (x - .45) / .35; return `rgb(${46 + u * 154},${93 + u * 143},${74 + u * 60})`; }
    const u = (x - .8) / .2; return `rgb(${200 + u * 55},${236 + u * 19},${134 + u * 121})`;
  };
  spec.cols.forEach((col, x) => {
    for (let y = 0; y < col.length; y++) {
      ctx.fillStyle = ramp((col[y] - lo) / (hi - lo || 1));
      ctx.fillRect(x * cw, h - (y + 1) * bh, Math.ceil(cw), Math.ceil(bh));
    }
  });
  for (const [hz, name] of [[2400, '2400 Hz space'], [3600, '3600 Hz mark']]) {
    const y = h - (hz / 48000 * spec.size - spec.lo) * bh;
    ctx.strokeStyle = 'rgba(230,238,233,.5)'; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(16,23,25,.78)';
    ctx.fillRect(4, y - 13, ctx.measureText(name).width + 10, 15);
    ctx.fillStyle = '#e6eee9'; ctx.font = '10px ui-monospace,monospace'; ctx.fillText(name, 9, y - 3);
  }
}

function renderFrameMap(res, truthBits, reveal) {
  const el = $('framemap'); el.replaceChildren();
  const names = ['PRE', 'PRE', 'PRE', 'PRE', 'SYNC', 'ID', 'ID', 'ID', 'ID', 'SEQ', 'CRC'];
  const roles = ['preamble', 'preamble', 'preamble', 'preamble', 'sync', 'payload', 'payload', 'payload', 'payload', 'payload', 'crc'];
  for (let b = 0; b < FSK.frameBytes; b++) {
    const card = document.createElement('div');
    card.className = `byte ${roles[b]}${roles[b] === 'crc' ? (res.crcOk ? ' ok' : ' fail') : ''}`;
    const head = document.createElement('div'); head.className = 'byte-head';
    head.innerHTML = `<span>${names[b]}</span><span>${b < res.bytes.length ? '0x' + hex2(res.bytes[b]) : '--'}</span>`;
    const row = document.createElement('div'); row.className = 'bits';
    for (let k = 0; k < 8; k++) {
      const i = b * 8 + k, chip = document.createElement('span');
      chip.className = 'bit';
      const val = i < res.bits.length ? res.bits[i] : '?';
      chip.textContent = val;
      chip.style.background = ROLE_COLOR[res.symbols[i]?.role] || '#75857e';
      if (truthBits?.[i] && truthBits[i].bit !== val) chip.classList.add('err');
      if (reveal) { chip.classList.add('hide'); chip.style.transitionDelay = `${i * 9}ms`; }
      row.append(chip);
    }
    card.append(head, row); el.append(card);
  }
  if (reveal) requestAnimationFrame(() => requestAnimationFrame(() => el.querySelectorAll('.bit.hide').forEach(c => c.classList.remove('hide'))));
}

function renderStats(res, seq, snrDb, driftPct, jammedBits) {
  const dl = $('wb-stats'); dl.replaceChildren();
  field(dl, 'Frame', res.bytes.length ? [...res.bytes].map(b => hex2(b)).join(' ') : 'not acquired');
  field(dl, 'Payload', res.payload.length ? res.payload.map(b => hex2(b)).join(' ') + ` (seq ${res.sequence})` : 'none');
  field(dl, 'CRC-8/SMBUS', res.syncOk ? `received 0x${hex2(res.crcReceived)} vs computed 0x${hex2(res.crcComputed)}` : 'sync not acquired');
  field(dl, 'Channel', `${snrDb >= 35 ? 'clean' : `${snrDb} dB SNR`} room noise, ${driftPct === 0 ? 'nominal' : `${driftPct > 0 ? '+' : ''}${driftPct}%`} clock drift${jammedBits.length ? `, ${jammedBits.length} bit${jammedBits.length > 1 ? 's' : ''} jammed` : ''}`);
  if (res.startSample >= 0) field(dl, 'Symbol rate', `${(48000 / res.symbolSamples).toFixed(1)} baud estimated (${res.symbolSamples.toFixed(0)} samples/symbol)`);
  if (res.symbols.length) field(dl, 'Worst bit margin', `${res.minMarginDb.toFixed(1)} dB`);
}

// One-click judge proof demo. It uses fixed seeds and the same synthesis,
// drift/noise channel, Goertzel decoder, waveform attack, and CRC-8 engine as
// the workbench, then builds its verdict only from text nodes.
const JUDGE_FSK = Object.freeze({ seq: 42, sampleRate: 48000, snrDb: 8, driftPct: 2, jamBit: 60, cleanSeed: 8842, jamSeed: 8843 });
let judgeTimers = [];
function clearJudgeTimers() {
  for (const id of judgeTimers) clearTimeout(id);
  judgeTimers = [];
}
function bitErrorStats(decoded, truth) {
  if (!decoded.length || decoded.length !== truth.length) return { errors: 88, total: 88, ber: 1 };
  let errors = 0;
  for (let i = 0; i < truth.length; i++) if (decoded[i] !== truth[i].bit) errors++;
  return { errors, total: truth.length, ber: errors / truth.length };
}
function judgeProofRow(label, value, tone = '') {
  const row = document.createElement('div');
  row.className = 'judge-proof-row';
  const k = document.createElement('span');
  k.className = 'judge-proof-label';
  k.textContent = label;
  const v = document.createElement('strong');
  v.className = tone ? `judge-proof-value ${tone}` : 'judge-proof-value';
  v.textContent = value;
  row.append(k, v);
  return row;
}
function renderJudgeProof(proof) {
  const wrap = $('judge-proof');
  wrap.replaceChildren();
  const card = document.createElement('div');
  card.className = 'judge-card';
  const head = document.createElement('div');
  head.className = 'judge-card-head';
  const kind = document.createElement('span');
  kind.textContent = 'live ber and crc verdict';
  const verdict = document.createElement('strong');
  verdict.textContent = proof.ok ? 'PROOF VERIFIED' : 'PROOF NEEDS REVIEW';
  if (!proof.ok) verdict.classList.add('review');
  head.append(kind, verdict);
  card.append(head);
  card.append(
    judgeProofRow('fsk frame', proof.frameText),
    judgeProofRow('drift noise', proof.cleanText, proof.cleanOk ? 'ok' : 'bad'),
    judgeProofRow('bit jam', proof.jamText, proof.jamOk ? 'ok' : 'bad'),
    judgeProofRow('crc proof', proof.crcText, proof.crcOk ? 'ok' : 'bad'),
  );
  wrap.append(card);
}
function showJudgeWave(wave, res, truth, attackArmed, label) {
  wb.last = { wave, res };
  const v = $('verdict');
  if (res.verified) {
    v.textContent = `${label}. FRAME VERIFIED, CRC-8 pass, seq ${res.sequence}.`;
    v.className = 'wb-verdict ok';
  } else if (res.syncOk && !res.crcOk) {
    v.textContent = `${label}. ATTACK DETECTED, CRC-8 rejected the frame.`;
    v.className = 'wb-verdict fail';
  } else {
    v.textContent = `${label}. NO VERIFIED FRAME (${res.reason || 'decode incomplete'}).`;
    v.className = 'wb-verdict fail';
  }
  renderFrameMap(res, truth, false);
  drawWave(wave, res);
  drawGoertzel(res, truth);
  drawSpectro(wave);
  renderStats(res, JUDGE_FSK.seq, JUDGE_FSK.snrDb, JUDGE_FSK.driftPct, attackArmed ? [JUDGE_FSK.jamBit] : []);
  renderTruth('Judge demo uses deterministic noise seeds, fixed drift, and a fixed jammed bit.');
}
function runJudgeDemo() {
  clearJudgeTimers();
  const btn = $('judge-demo-btn'), status = $('judge-demo-status');
  btn.disabled = true;
  status.textContent = 'Decoding the fixed drift plus noise frame and the jammed copy...';
  try {
    const frame = encodeFrame(JUDGE_FSK.seq), truth = frameBits(frame);
    const synth = synthesize(truth, { sampleRate: JUDGE_FSK.sampleRate, clockDrift: JUDGE_FSK.driftPct / 100, leadSec: .06, trailSec: .06 });
    const cleanWave = addAwgn(synth.samples, JUDGE_FSK.snrDb, JUDGE_FSK.cleanSeed);
    const clean = decodeFrame(cleanWave, { sampleRate: JUDGE_FSK.sampleRate });
    const jammedWave = addAwgn(attackBit(synth.samples, JUDGE_FSK.jamBit, synth), JUDGE_FSK.snrDb, JUDGE_FSK.jamSeed);
    const jammed = decodeFrame(jammedWave, { sampleRate: JUDGE_FSK.sampleRate });
    const cleanBer = bitErrorStats(clean.bits, truth);
    const jamBer = bitErrorStats(jammed.bits, truth);
    const jamFlipped = jammed.bits.length === truth.length && jammed.bits[JUDGE_FSK.jamBit] !== truth[JUDGE_FSK.jamBit].bit;
    const cleanOk = clean.ok && clean.crcOk;
    const jamOk = jammed.syncOk && !jammed.crcOk && jamFlipped;
    const ok = cleanOk && jamOk;
    renderJudgeProof({
      ok,
      cleanOk,
      jamOk,
      crcOk: ok,
      frameText: `seq ${JUDGE_FSK.seq}, 88 bits, ${JUDGE_FSK.snrDb} dB SNR, +${JUDGE_FSK.driftPct}% clock drift`,
      cleanText: `${cleanBer.errors}/${cleanBer.total} bit errors, BER ${(cleanBer.ber * 100).toFixed(2)}%, CRC ${clean.crcOk ? 'pass' : 'fail'}`,
      jamText: jamFlipped
        ? `bit ${JUDGE_FSK.jamBit} flipped, ${jamBer.errors}/${jamBer.total} bit errors, BER ${(jamBer.ber * 100).toFixed(2)}%, CRC rejected`
        : `jammed frame did not expose the expected bit flip, CRC ${jammed.crcOk ? 'pass' : 'fail'}`,
      crcText: ok ? 'untampered frame accepted and one-symbol jam rejected by the real CRC-8 decoder' : 'CRC proof chain did not meet the expected verdicts',
    });
    $('snr').value = String(JUDGE_FSK.snrDb);
    $('snr-out').textContent = `${JUDGE_FSK.snrDb} dB SNR`;
    $('drift').value = String(JUDGE_FSK.driftPct);
    $('drift-out').textContent = `+${JUDGE_FSK.driftPct}%`;
    $('tamper').checked = false;
    $('replay').checked = false;
    showJudgeWave(cleanWave, clean, truth, false, 'JUDGE DEMO BASELINE');
    status.textContent = 'Proof verdict ready; guided acoustic sequence running';
    judgeTimers = [
      setTimeout(() => { showJudgeWave(jammedWave, jammed, truth, true, 'JUDGE DEMO ATTACK'); status.textContent = 'bit jam attack visible; CRC rejected the frame'; }, 10000),
      setTimeout(() => { showJudgeWave(cleanWave, clean, truth, false, 'JUDGE DEMO RECOVERY'); status.textContent = 'clean drift plus noise decode restored'; }, 20000),
      setTimeout(() => { status.textContent = '30 second judge demo complete'; }, 30000),
    ];
  } catch {
    status.textContent = 'Judge demo proof unavailable; manual workbench controls still work';
  } finally {
    btn.disabled = false;
  }
}
$('judge-demo-btn').addEventListener('click', runJudgeDemo);

function transmit() {
  clearJudgeTimers();
  const snrDb = Number($('snr').value), driftPct = Number($('drift').value);
  const reuse = $('replay').checked && wb.lastSeen >= 0;
  const seq = reuse ? wb.lastSeen : wb.seq;
  wb.seq = (wb.seq + 1) & 0xFF;
  const frame = encodeFrame(seq), truth = frameBits(frame);
  const synth = synthesize(truth, { sampleRate: 48000, clockDrift: driftPct / 100, leadSec: .06, trailSec: .06 });
  let wave = synth.samples;
  const jamAt = $('tamper').checked ? 40 + Math.floor(Math.random() * 40) : -1;
  if (jamAt >= 0) wave = attackBit(wave, jamAt, synth);
  wave = addAwgn(wave, snrDb, (Math.random() * 2 ** 31) >>> 0);
  const res = decodeFrame(wave, { sampleRate: 48000 });
  const jammed = res.bits.length === truth.length ? res.bits.map((b, i) => b !== truth[i].bit ? i : -1).filter(i => i >= 0) : [];
  const attackArmed = $('tamper').checked;
  const replayed = res.ok && res.sequence === wb.lastSeen;
  if (res.ok) wb.lastSeen = res.sequence;
  wb.last = { wave, res };

  const v = $('verdict');
  const replayNote = replayed ? ' (replayed sequence)' : '';
  if (res.verified) {
    v.textContent = `FRAME VERIFIED. CRC-8 pass, seq ${res.sequence}${replayNote}.${attackArmed ? ' Bit-flip attack had no effect on the decoded frame.' : ''}`;
    v.className = 'wb-verdict ok';
  } else if (res.ok) { v.textContent = `CRC PASS, preamble degraded. seq ${res.sequence}${replayNote}.`; v.className = 'wb-verdict warn'; }
  else if (res.syncOk && !res.crcOk) {
    v.textContent = attackArmed
      ? `ATTACK DETECTED. ${jammed.length || 'A'} bit${jammed.length === 1 ? '' : 's'} flipped and CRC-8 rejected the frame.`
      : `CRC-8 FAILED. ${jammed.length || 'Channel'} bit${jammed.length === 1 ? '' : 's'} corrupted by noise or drift, not a bit-flip attack.`;
    v.className = 'wb-verdict fail';
  } else { v.textContent = `NO FRAME. Sync word not acquired (${res.reason || 'channel too hostile'}).`; v.className = 'wb-verdict fail'; }

  renderFrameMap(res, truth, true);
  drawWave(wave, res); drawGoertzel(res, truth); drawSpectro(wave);
  renderStats(res, seq, snrDb, driftPct, jammed);
  renderTruth();
}

$('tx-btn').addEventListener('click', transmit);
$('play-btn').addEventListener('click', () => {
  if (!wb.last) return;
  wb.audio = wb.audio || new (window.AudioContext || window.webkitAudioContext)();
  const ctx = wb.audio, buf = ctx.createBuffer(1, wb.last.wave.length, 48000);
  buf.getChannelData(0).set(wb.last.wave);
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  gain.gain.value = .85;
  src.buffer = buf; src.connect(gain); gain.connect(ctx.destination); src.start();
});
$('snr').addEventListener('input', () => { $('snr-out').textContent = `${$('snr').value} dB SNR`; });
$('drift').addEventListener('input', () => { const d = Number($('drift').value); $('drift-out').textContent = d === 0 ? 'nominal' : `${d > 0 ? '+' : ''}${d}%`; });
window.addEventListener('resize', () => { if (wb.last) { drawWave(wb.last.wave, wb.last.res); drawGoertzel(wb.last.res, null); drawSpectro(wb.last.wave); } });
transmit();

// ---------------- Link-budget & operating-envelope lab ----------------
// Drives the same Goertzel + CRC-8 engine as the workbench across fixed
// channel conditions and a 5x5 SNR x clock-drift grid, then stamps one
// canonical SHA-256 digest over the results for the export bar. Loads lazily:
// if fsk-lab.js is absent the section simply stays hidden.
const LAB_TONE = { preamble: '#75857e', sync: '#f2b675', payload: '#c8ec86', crc: '#e4ce8b' };
async function initLab() {
  const root = $('lab');
  if (!root) return;
  let L;
  try { L = await import('./fsk-lab.js'); }
  catch { root.hidden = true; return; }
  root.hidden = false;

  const restored = L.decodeCkHash(location.hash);
  const lab = {
    state: restored.ok ? restored.state : { ...L.LAB_DEFAULTS },
    channels: [], envelope: null, selected: null, selectedCell: null, runId: 0,
  };
  if (restored.ok) history.replaceState(null, '', L.encodeCkHash(lab.state));

  for (const c of L.LAB_CHANNELS) $('lab-channel').append(new Option(c.label, c.key));
  $('lab-channel').append(new Option('Custom channel', 'custom'));
  const applyControls = () => {
    $('lab-channel').value = lab.state.channel;
    $('lab-snr').value = lab.state.snrDb;
    $('lab-drift').value = lab.state.driftPct;
    $('lab-sr').value = String(lab.state.sampleRate);
    $('lab-jam').value = lab.state.attackBit;
  };
  const readControls = () => L.normalizeLabState({
    channel: $('lab-channel').value, snrDb: Number($('lab-snr').value),
    driftPct: Number($('lab-drift').value), sampleRate: Number($('lab-sr').value),
    attackBit: Number($('lab-jam').value),
  });
  const labStatus = (text, cls = '') => { const s = $('lab-status'); s.textContent = text; s.className = `wb-verdict ${cls}`; };
  const nextTick = () => new Promise(r => setTimeout(r, 0));
  const fmtDrift = d => `${d > 0 ? '+' : ''}${d}%`;

  function channelRow(spec) {
    const tr = document.createElement('tr');
    tr.tabIndex = 0; tr.dataset.channel = spec.key; tr.setAttribute('aria-selected', 'false');
    for (const text of [spec.label, spec.snrDb, fmtDrift(spec.driftPct)]) {
      const td = document.createElement('td'); td.textContent = text; tr.append(td);
    }
    for (const name of ['pre', 'sync', 'crc', 'margin', 'verdict']) {
      const td = document.createElement('td'); td.dataset.cell = name; td.textContent = '…'; tr.append(td);
    }
    const choose = () => { if (lab.channels.length) selectChannel(spec.key); };
    tr.addEventListener('click', choose);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    return tr;
  }
  function fillChannelRow(r) {
    const tr = $(`lab-channels`).querySelector(`tr[data-channel="${r.key}"]`);
    if (!tr) return;
    tr.querySelector('[data-cell=pre]').textContent = `${r.preambleMatches}/4`;
    tr.querySelector('[data-cell=sync]').textContent = r.syncOk ? 'yes' : 'no';
    tr.querySelector('[data-cell=crc]').textContent = r.crcOk ? 'pass' : 'fail';
    tr.querySelector('[data-cell=margin]').textContent = Number.isFinite(r.minMarginDb) ? r.minMarginDb.toFixed(1) : 'n/a';
    const chip = document.createElement('span');
    chip.className = `verdict-chip v-${r.verdict}`;
    chip.textContent = r.verdict === 'no-frame' ? 'no frame' : r.verdict === 'crc-pass' ? 'crc pass' : r.verdict === 'crc-rejected' ? 'crc reject' : r.verdict;
    const td = tr.querySelector('[data-cell=verdict]'); td.replaceChildren(chip);
  }
  function selectChannel(key) {
    lab.selected = lab.channels.find(c => c.key === key) ?? null;
    $(`lab-channels`).querySelectorAll('tr').forEach(tr => tr.setAttribute('aria-selected', String(tr.dataset.channel === key)));
    if (lab.selected) {
      renderMargin(lab.selected.symbols, lab.selected.truthBits);
      const c = lab.selected;
      $('lab-cell-detail').textContent = `${c.label}: seq ${c.sequence >= 0 ? c.sequence : 'none'}, payload ${c.payloadMatch ? 'exact match' : 'mismatch'}, worst bit margin ${Number.isFinite(c.minMarginDb) ? c.minMarginDb.toFixed(1) + ' dB' : 'n/a'}, ${c.jammedBits.length ? `jammed bits ${c.jammedBits.join(',')}` : 'no bits flipped'}.`;
    }
  }

  // SVG heatmap: rows = SNR top (20) to bottom (-6), cols = drift -3.5..+3.5.
  const heat = { x0: 44, y0: 14, w: 60, h: 50, gx: 3, gy: 3, nodes: new Map() };
  const heatKey = (s, d) => `${s}|${d}`;
  function heatSkeleton() {
    const svgRoot = $('lab-heat'); svgRoot.replaceChildren(); heat.nodes.clear();
    L.ENVELOPE_DRIFTS.forEach((d, i) => svgRoot.append(svg('text', { x: heat.x0 + i * (heat.w + heat.gx) + heat.w / 2, y: 10, 'text-anchor': 'middle', class: 'axis' }, fmtDrift(d))));
    L.ENVELOPE_SNRS.forEach((s, i) => svgRoot.append(svg('text', { x: 40, y: heat.y0 + i * (heat.h + heat.gy) + heat.h / 2 + 3, 'text-anchor': 'end', class: 'axis' }, `${s} dB`)));
    L.ENVELOPE_SNRS.forEach((snrDb, row) => L.ENVELOPE_DRIFTS.forEach((driftPct, col) => {
      const x = heat.x0 + col * (heat.w + heat.gx), y = heat.y0 + row * (heat.h + heat.gy);
      const rect = svg('rect', { class: 'cell cell-running', x, y, width: heat.w, height: heat.h, rx: 4, tabindex: 0, role: 'button', 'aria-label': `SNR ${snrDb} dB, drift ${fmtDrift(driftPct)}: computing` });
      rect.dataset.snr = snrDb; rect.dataset.drift = driftPct;
      const text = svg('text', { x: x + heat.w / 2, y: y + heat.h / 2 + 4, 'text-anchor': 'middle', 'font-size': 11 }, '…');
      const open = () => { if (lab.envelope) selectCell(snrDb, driftPct); };
      rect.addEventListener('click', open);
      rect.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      heat.nodes.set(heatKey(snrDb, driftPct), { rect, text });
      svgRoot.append(rect, text);
    }));
  }
  function fillHeatCell(c) {
    const node = heat.nodes.get(heatKey(c.snrDb, c.driftPct));
    if (!node) return;
    const cls = c.verdict === 'verified' ? 'cell-verified' : c.verdict === 'crc-pass' ? 'cell-crc-pass' : 'cell-rejected';
    node.rect.setAttribute('class', `cell ${cls}`);
    node.rect.setAttribute('aria-label', `SNR ${c.snrDb} dB, drift ${fmtDrift(c.driftPct)}: ${c.verdict}, ${c.crcOk ? 'CRC pass' : 'CRC fail'}, margin ${Number.isFinite(c.minMarginDb) ? c.minMarginDb.toFixed(1) : 'none'} dB`);
    node.text.textContent = c.ok ? (Number.isFinite(c.minMarginDb) ? c.minMarginDb.toFixed(0) : 'ok') : 'x';
  }
  function selectCell(snrDb, driftPct) {
    const c = lab.envelope.cells.find(x => x.snrDb === snrDb && x.driftPct === driftPct);
    if (!c) return;
    lab.selectedCell = c;
    [...$('lab-heat').querySelectorAll('rect.cell')].forEach(r => r.classList.toggle('cell-selected', Number(r.dataset.snr) === snrDb && Number(r.dataset.drift) === driftPct));
    renderMargin(c.symbols, null);
    $('lab-cell-detail').textContent = `SNR ${c.snrDb} dB, drift ${fmtDrift(c.driftPct)}: ${c.verdict}${c.ok ? `, seq ${c.sequence}` : ` (${c.reason || 'clean fail-closed'})`}, CRC-8 ${c.crcOk ? 'pass' : 'fail'}, sync ${c.syncOk ? 'acquired' : 'not acquired'}, worst margin ${Number.isFinite(c.minMarginDb) ? c.minMarginDb.toFixed(1) + ' dB' : 'n/a'}.`;
  }

  function renderMargin(symbols, truthBits) {
    const svgRoot = $('lab-margin'); svgRoot.replaceChildren();
    lab.selectedBit = null;
    if (!symbols || !symbols.length) {
      svgRoot.append(svg('text', { x: 180, y: 50, 'text-anchor': 'middle' }, 'no symbols decoded'));
      return;
    }
    const maxM = Math.max(6, ...symbols.map(s => Number.isFinite(s.marginDb) ? s.marginDb : 0));
    const bw = 360 / symbols.length;
    symbols.forEach((s, i) => {
      const h = Math.min(84, Math.max(3, s.marginDb / maxM * 84));
      const wrong = truthBits && truthBits[i] !== undefined && truthBits[i] !== s.bit;
      const rect = svg('rect', { class: 'bar', x: i * bw + .4, y: 92 - h, width: Math.max(1, bw - .8), height: h,
        fill: wrong ? '#e0705c' : LAB_TONE[s.role] || '#75857e' });
      rect.dataset.bit = i;
      svgRoot.append(rect);
    });
  }
  function selectBit(i) {
    const src = lab.selectedCell ?? lab.selected;
    const s = src?.symbols?.[i];
    if (!s) return;
    lab.selectedBit = i;
    const scrub = $('lab-bit');
    if (scrub && Number(scrub.value) !== i) scrub.value = String(i);
    [...$('lab-margin').querySelectorAll('rect.bar')].forEach(r => r.classList.toggle('bit-selected', Number(r.dataset.bit) === i));
    $('lab-bit-detail').textContent = `bit ${i} (${s.role}): decoded ${s.bit}, mark ${s.mark.toExponential(2)} vs space ${s.space.toExponential(2)}, decision margin ${s.marginDb.toFixed(1)} dB.`;
  }

  function refreshExport() {
    const stamped = L.stampedBrief(lab.state, lab.channels, lab.envelope);
    lab.stamped = stamped;
    $('lab-digest').textContent = `SHA-256 audit digest ${stamped.digest} covers every channel row and all ${stamped.brief.envelope.total} envelope cells.`;
    $('lab-link').value = `${location.href.split('#')[0]}${L.encodeCkHash(lab.state)}`;
  }

  async function recompute() {
    const id = ++lab.runId;
    lab.channels = []; lab.envelope = null; lab.selectedCell = null; lab.stamped = null; lab.selected = null; lab.selectedBit = null;
    const rowSpecs = [...L.LAB_CHANNELS];
    if (lab.state.channel === 'custom') rowSpecs.push(L.labChannelSpec('custom', lab.state));
    $('lab-channels').replaceChildren(...rowSpecs.map(channelRow));
    heatSkeleton(); renderMargin(null);
    $('lab-cell-detail').textContent = 'Select a heatmap cell for its exact decode.';
    $('lab-bit-detail').textContent = 'Move the bit inspector for exact mark and space energies.';
    $('lab-digest').textContent = ''; $('lab-verify-out').textContent = '';
    labStatus(lab.state.channel === 'custom' ? 'Running the custom channel, then the five-channel comparator…' : 'Running the five-channel comparator…');
    if (lab.state.channel === 'custom') {
      const custom = L.runChannel('custom', lab.state);
      lab.channels.push(custom); fillChannelRow(custom);
      await nextTick();
    }
    for (const spec of L.LAB_CHANNELS) {
      if (id !== lab.runId) return;
      const r = L.runChannel(spec.key, lab.state);
      lab.channels.push(r); fillChannelRow(r);
      await nextTick();
    }
    labStatus('Sweeping the 5 x 5 SNR x drift envelope…');
    const cells = [];
    for (const snrDb of L.ENVELOPE_SNRS) for (const driftPct of L.ENVELOPE_DRIFTS) {
      if (id !== lab.runId) return;
      const c = L.runEnvelopeCell(snrDb, driftPct, lab.state);
      cells.push(c); fillHeatCell(c);
      labStatus(`Sweeping the SNR x drift envelope, cell ${cells.length}/25…`);
      await nextTick();
    }
    lab.envelope = { cells, verified: cells.filter(c => c.ok).length, total: cells.length,
      falsePositives: cells.filter(c => c.ok && !c.payloadMatch).length };
    selectChannel(lab.state.channel);
    refreshExport();
    labStatus(`Envelope done: ${lab.envelope.verified}/25 cells verified, ${lab.envelope.falsePositives} false positives`, 'ok');
  }

  $('lab-bit').addEventListener('input', () => selectBit(Number($('lab-bit').value)));

  for (const id of ['lab-channel', 'lab-snr', 'lab-drift', 'lab-sr', 'lab-jam']) {
    $(id).addEventListener('change', () => {
      const r = readControls();
      if (!r.ok) { labStatus(`Invalid lab state: ${r.reason}`, 'fail'); return; }
      lab.state = r.state;
      history.replaceState(null, '', L.encodeCkHash(lab.state));
      recompute();
    });
  }
  $('lab-load-channel').addEventListener('click', () => {
    const c = lab.selected
      ?? (lab.state.channel === 'custom' ? L.labChannelSpec('custom', lab.state) : lab.channels.find(x => x.key === lab.state.channel))
      ?? lab.channels[0];
    if (!c) return;
    $('snr').value = Math.max(-10, Math.min(35, Math.round(c.snrDb)));
    $('snr-out').textContent = `${$('snr').value} dB SNR`;
    $('drift').value = Math.max(-3, Math.min(3, c.driftPct));
    const dv = Number($('drift').value);
    $('drift-out').textContent = dv === 0 ? 'nominal' : `${dv > 0 ? '+' : ''}${dv}%`;
    $('tamper').checked = c.jamBit >= 0;
    transmit();
    $('workbench').scrollIntoView({ block: 'start' });
  });
  const download = (name, text, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const needResults = () => { if (!lab.stamped) { $('lab-verify-out').textContent = 'Wait for the envelope sweep to finish first.'; return false; } return true; };
  $('lab-dl-json').addEventListener('click', () => { if (needResults()) download('chirpkey8-lab-brief.json', L.exportJSON(lab.stamped), 'application/json'); });
  $('lab-dl-csv').addEventListener('click', () => { if (needResults()) download('chirpkey8-lab-brief.csv', L.exportCSV(lab.stamped), 'text/csv'); });
  $('lab-dl-md').addEventListener('click', () => { if (needResults()) download('chirpkey8-lab-brief.md', L.exportMarkdown(lab.stamped), 'text/markdown'); });
  $('lab-copy-link').addEventListener('click', async () => {
    const link = $('lab-link').value;
    try {
      await navigator.clipboard.writeText(link);
      $('lab-verify-out').textContent = 'Share link copied to the clipboard.';
    } catch {
      $('lab-link').select();
      try { document.execCommand('copy'); $('lab-verify-out').textContent = 'Share link copied to the clipboard.'; }
      catch { $('lab-verify-out').textContent = 'Clipboard blocked by the browser; the link is selected for copying.'; }
    }
  });
  $('lab-verify').addEventListener('click', () => {
    if (!needResults()) return;
    const good = L.verifyStampedBrief(L.exportJSON(lab.stamped));
    const bad = L.verifyStampedBrief(L.tamperBrief(L.exportJSON(lab.stamped)));
    $('lab-verify-out').textContent = `Untouched brief: ${good.ok ? 'digest verified' : `FAILED (${good.reason})`}. Tampered copy: ${bad.ok ? 'still verified, unexpected' : `rejected (${bad.reason})`}.`;
  });
  $('lab-selftest').addEventListener('click', async () => {
    const btn = $('lab-selftest'); btn.disabled = true;
    $('lab-selftest-out').textContent = 'Running deterministic self-tests…';
    await nextTick();
    const t0 = performance.now();
    const results = L.runSelfTests();
    const pass = results.filter(r => r.pass).length;
    $('lab-selftest-out').textContent = `${pass}/${results.length} in-page self-tests passing in ${((performance.now() - t0) / 1000).toFixed(1)} s.`;
    const list = $('lab-selftest-list'); list.replaceChildren();
    for (const r of results) {
      const li = document.createElement('li');
      li.className = r.pass ? 'pass' : 'fail';
      li.textContent = `${r.pass ? 'PASS' : 'FAIL'} ${r.name}${r.pass ? '' : ` (${r.detail})`}`;
      list.append(li);
    }
    btn.disabled = false;
  });

  applyControls();
  recompute();
}
initLab().catch(() => { const root = $('lab'); if (root) root.hidden = true; });

start().catch(error => { $('status').textContent = `${error.message}. Serve this folder over HTTP; module fetches do not work reliably from file://.`; });
