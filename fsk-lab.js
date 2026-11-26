// ChirpKey-8 acoustic link-budget, SNR x drift envelope and CRC-8 audit lab.
// Pure deterministic JS on top of the core.js Goertzel + CRC-8 engine: the
// same module the workbench and the Node suite exercise, never a parallel
// reimplementation. Everything here runs offline; nothing plays audio.
import { FSK, crc8, carrierHz, encodeFrame, frameBits, synthesize, addAwgn,
  attackBit, goertzelEnergy, decodeFrame } from './core.js';

// ---------------------------------------------------------------------------
// FIPS 180-4 SHA-256 (unkeyed, for tamper-detection digests only, not a MAC).
// ---------------------------------------------------------------------------
const SHA256_K = Object.freeze([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
export function sha256Hex(input) {
  let bytes;
  if (typeof input === 'string') {
    bytes = textEncoder ? textEncoder.encode(input) : Uint8Array.from(input, c => c.codePointAt(0) & 0xFF);
  } else if (input instanceof Uint8Array || Array.isArray(input)) {
    bytes = Uint8Array.from(input);
  } else {
    throw new TypeError('sha256Hex expects a string or byte array');
  }
  const bitLenHi = Math.floor(bytes.length / 0x20000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const padded = Math.ceil((bytes.length + 9) / 64) * 64;
  const msg = new Uint8Array(padded);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(padded - 8, bitLenHi, false);
  dv.setUint32(padded - 4, bitLenLo, false);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < padded; block += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(block + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rr(w[t - 15], 7) ^ rr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rr(w[t - 2], 17) ^ rr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map(v => v.toString(16).padStart(8, '0')).join('');
}

// ---------------------------------------------------------------------------
// Lab state shape and the strict #ck= URL-hash bookmark codec.
// ---------------------------------------------------------------------------
export const LAB_SAMPLE_RATES = Object.freeze([16000, 22050, 44100, 48000]);
export const LAB_DEFAULTS = Object.freeze({
  channel: 'clean-room-20db', snrDb: 20, driftPct: 0, sampleRate: 16000, attackBit: -1,
});
export const LAB_CHANNELS = Object.freeze([
  Object.freeze({ key: 'clean-room-20db', label: 'Clean room, 20 dB SNR', snrDb: 20, driftPct: 0, jamBit: -1, seed: 101 }),
  Object.freeze({ key: 'office-hvac-6db', label: 'Office HVAC, 6 dB SNR', snrDb: 6, driftPct: 0, jamBit: -1, seed: 103 }),
  Object.freeze({ key: 'cafe-crowd-0db', label: 'Cafe crowd, 0 dB SNR', snrDb: 0, driftPct: 0, jamBit: -1, seed: 107 }),
  Object.freeze({ key: 'drift-3pct-noise-4db', label: 'Clock drift +3%, 4 dB SNR', snrDb: 4, driftPct: 3, jamBit: -1, seed: 6 }),
  Object.freeze({ key: 'bit-flip-attack', label: 'Bit-flip jammer attack', snrDb: 20, driftPct: 0, jamBit: null, seed: 113 }),
]);
export const ENVELOPE_SNRS = Object.freeze([-6, 0, 6, 12, 20]);
export const ENVELOPE_DRIFTS = Object.freeze([-3.5, -2, 0, 2, 3.5]);
export const LAB_SEQ = 42;
export const LAB_DEFAULT_JAM_BIT = 60;
export const LAB_JAM_RANGE = Object.freeze([40, 87]);
export const LAB_LIMITS = Object.freeze({ snrDb: [-40, 40], driftPct: [-5, 5], maxHash: 240 });

const CK_FIELDS = Object.freeze({
  ch: 'channel', snr: 'snrDb', drift: 'driftPct', sr: 'sampleRate', jam: 'attackBit',
});
const FIELD_SPEC = Object.freeze({
  channel: v => v === 'custom' || LAB_CHANNELS.some(c => c.key === v),
  snrDb: v => Number.isFinite(v) && v >= LAB_LIMITS.snrDb[0] && v <= LAB_LIMITS.snrDb[1],
  driftPct: v => Number.isFinite(v) && v >= LAB_LIMITS.driftPct[0] && v <= LAB_LIMITS.driftPct[1],
  sampleRate: v => LAB_SAMPLE_RATES.includes(v),
  attackBit: v => Number.isInteger(v) && (v === -1 || (v >= LAB_JAM_RANGE[0] && v <= LAB_JAM_RANGE[1])),
});

// Normalizes any caller-supplied partial state into the canonical lab shape.
// Unknown own keys are rejected outright; hasOwnProperty on a null-prototype
// field table also blocks __proto__/constructor keys from ever landing.
export function normalizeLabState(input = {}) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'state-not-an-object' };
  }
  const state = { ...LAB_DEFAULTS };
  for (const key of Object.keys(input)) {
    if (!Object.prototype.hasOwnProperty.call(LAB_DEFAULTS, key)) {
      return { ok: false, state: { ...LAB_DEFAULTS }, reason: `unknown-field-${key}` };
    }
    const value = input[key];
    if (!Object.prototype.hasOwnProperty.call(FIELD_SPEC, key) || !FIELD_SPEC[key](value)) {
      return { ok: false, state: { ...LAB_DEFAULTS }, reason: `bad-${key}` };
    }
    state[key] = value;
  }
  return { ok: true, state };
}

const NUM_RE = /^-?\d+(?:\.\d{1,2})?$/;
const INT_RE = /^-?\d+$/;
export function decodeCkHash(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#ck=')) {
    return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'not-a-ck-hash' };
  }
  const body = hash.slice(4);
  if (!body || body.length > LAB_LIMITS.maxHash || body.includes('#') || body.includes('?')) {
    return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'malformed-hash' };
  }
  const params = Object.create(null);
  for (const pair of body.split('&')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'malformed-pair' };
    const k = pair.slice(0, eq), v = pair.slice(eq + 1);
    if (!Object.prototype.hasOwnProperty.call(CK_FIELDS, k) || Object.prototype.hasOwnProperty.call(params, k)) {
      return { ok: false, state: { ...LAB_DEFAULTS }, reason: `bad-key-${k}` };
    }
    if (!v || /[%\s'"<>\\]/.test(v)) return { ok: false, state: { ...LAB_DEFAULTS }, reason: `bad-value-${k}` };
    params[k] = v;
  }
  const raw = {};
  for (const k of Object.keys(params)) raw[CK_FIELDS[k]] = params[k];
  if (raw.channel !== undefined && raw.channel !== 'custom' && !LAB_CHANNELS.some(c => c.key === raw.channel)) {
    return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'bad-channel' };
  }
  const coerced = {};
  if (raw.channel !== undefined) coerced.channel = raw.channel;
  if (raw.snrDb !== undefined) {
    if (!NUM_RE.test(raw.snrDb)) return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'bad-snr' };
    coerced.snrDb = Number(raw.snrDb);
  }
  if (raw.driftPct !== undefined) {
    if (!NUM_RE.test(raw.driftPct)) return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'bad-drift' };
    coerced.driftPct = Number(raw.driftPct);
  }
  if (raw.sampleRate !== undefined) {
    if (!INT_RE.test(raw.sampleRate)) return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'bad-sr' };
    coerced.sampleRate = Number(raw.sampleRate);
  }
  if (raw.attackBit !== undefined) {
    if (!INT_RE.test(raw.attackBit)) return { ok: false, state: { ...LAB_DEFAULTS }, reason: 'bad-jam' };
    coerced.attackBit = Number(raw.attackBit);
  }
  return normalizeLabState(coerced);
}

export function encodeCkHash(state) {
  const { ok, state: s } = normalizeLabState(state);
  if (!ok) return null;
  const num = v => Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
  return `#ck=ch=${s.channel}&snr=${num(s.snrDb)}&drift=${num(s.driftPct)}&sr=${s.sampleRate}&jam=${s.attackBit}`;
}

// ---------------------------------------------------------------------------
// Deterministic acoustic channel comparator and envelope engine.
// Seeds are fixed per channel/cell so every run, page load and CI test sees
// the same numbers. seq is pinned to LAB_SEQ (a public id, not a secret).
// ---------------------------------------------------------------------------
export function labChannelSpec(channelKey, state = LAB_DEFAULTS) {
  const preset = LAB_CHANNELS.find(c => c.key === channelKey);
  if (preset) {
    return { ...preset, jamBit: preset.jamBit === null
      ? (state.attackBit >= 0 ? state.attackBit : LAB_DEFAULT_JAM_BIT)
      : preset.jamBit };
  }
  if (channelKey === 'custom') {
    return { key: 'custom', label: 'Custom channel', snrDb: state.snrDb, driftPct: Number.isFinite(state.driftPct) ? state.driftPct : 9,
      jamBit: state.attackBit, seed: 211 };
  }
  throw new TypeError(`unknown channel ${channelKey}`);
}

export function runChannel(channelKey, state = LAB_DEFAULTS, opts = {}) {
  const spec = labChannelSpec(channelKey, state);
  const sampleRate = opts.sampleRate ?? state.sampleRate ?? LAB_DEFAULTS.sampleRate;
  if (!LAB_SAMPLE_RATES.includes(sampleRate)) throw new TypeError(`unsupported sample rate ${sampleRate}`);
  const seq = opts.seq ?? LAB_SEQ;
  const frame = encodeFrame(seq), truth = frameBits(frame), truthPayload = [...frame.slice(5, 10)];
  if (!Number.isFinite(spec.snrDb) || !Number.isFinite(spec.driftPct)) {
    return {
      ...spec, seq, sampleRate, snrDb: spec.snrDb, driftPct: spec.driftPct,
      ok: false, verified: false, syncOk: false, crcOk: false,
      preambleMatches: 0, sequence: -1, payloadMatch: false,
      minMarginDb: 0, reason: 'invalid-channel', jammedBits: [], verdict: 'no-frame',
      bits: [], symbols: [], truthBits: truth.map(b => b.bit),
    };
  }
  const synth = synthesize(truth, { sampleRate, clockDrift: spec.driftPct / 100 });
  let wave = synth.samples;
  if (spec.jamBit >= 0) wave = attackBit(wave, spec.jamBit, synth);
  wave = addAwgn(wave, spec.snrDb, spec.seed);
  const d = decodeFrame(wave, { sampleRate });
  const payloadMatch = d.payload.length === truthPayload.length
    && d.payload.every((b, i) => b === truthPayload[i]);
  const jammedBits = d.bits.length === truth.length
    ? d.bits.map((b, i) => b !== truth[i].bit ? i : -1).filter(i => i >= 0) : [];
  const verdict = !d.syncOk ? 'no-frame' : !d.crcOk ? (spec.jamBit >= 0 ? 'attack-detected' : 'crc-rejected')
    : d.verified ? 'verified' : 'crc-pass';
  return {
    ...spec, seq, sampleRate, snrDb: spec.snrDb, driftPct: spec.driftPct,
    ok: d.ok, verified: d.verified, syncOk: d.syncOk, crcOk: d.crcOk,
    preambleMatches: d.preambleMatches, sequence: d.sequence, payloadMatch,
    minMarginDb: d.minMarginDb, reason: d.reason ?? '', jammedBits, verdict,
    bits: d.bits, symbols: d.symbols, truthBits: truth.map(b => b.bit),
  };
}

// Deterministic per-cell noise seed; distinct for every (snr, drift, rate).
export function envelopeCellSeed(snrDb, driftPct, sampleRate) {
  const n = Math.round((snrDb + 60) * 4) * 977 + Math.round((driftPct + 40) * 10) * 131 + sampleRate * 3 + 17;
  return (n >>> 0) || 7;
}

export function runEnvelopeCell(snrDb, driftPct, state = LAB_DEFAULTS, opts = {}) {
  const sampleRate = opts.sampleRate ?? state.sampleRate ?? LAB_DEFAULTS.sampleRate;
  if (!LAB_SAMPLE_RATES.includes(sampleRate)) throw new TypeError(`unsupported sample rate ${sampleRate}`);
  const seq = opts.seq ?? LAB_SEQ;
  const frame = encodeFrame(seq), truth = frameBits(frame), truthPayload = [...frame.slice(5, 10)];
  const seed = envelopeCellSeed(snrDb, driftPct, sampleRate);
  if (!Number.isFinite(snrDb) || !Number.isFinite(driftPct)) {
    return {
      snrDb, driftPct, seq, sampleRate, seed,
      ok: false, verified: false, syncOk: false, crcOk: false,
      preambleMatches: 0, sequence: -1, payloadMatch: false,
      minMarginDb: 0, reason: 'invalid-channel', verdict: 'no-frame',
      bits: [], symbols: [],
    };
  }
  const synth = synthesize(truth, { sampleRate, clockDrift: driftPct / 100 });
  const wave = addAwgn(synth.samples, snrDb, seed);
  const d = decodeFrame(wave, { sampleRate });
  const payloadMatch = d.payload.length === truthPayload.length
    && d.payload.every((b, i) => b === truthPayload[i]);
  const verdict = !d.syncOk ? 'no-frame' : !d.crcOk ? 'crc-rejected' : d.verified ? 'verified' : 'crc-pass';
  return {
    snrDb, driftPct, seq, sampleRate, seed: envelopeCellSeed(snrDb, driftPct, sampleRate),
    ok: d.ok, verified: d.verified, syncOk: d.syncOk, crcOk: d.crcOk,
    preambleMatches: d.preambleMatches, sequence: d.sequence, payloadMatch,
    minMarginDb: d.minMarginDb, reason: d.reason ?? '', verdict,
    bits: d.bits, symbols: d.symbols,
  };
}

export function runEnvelope(state = LAB_DEFAULTS, opts = {}) {
  const cells = [];
  for (const snrDb of ENVELOPE_SNRS) for (const driftPct of ENVELOPE_DRIFTS) {
    cells.push(runEnvelopeCell(snrDb, driftPct, state, opts));
  }
  const verified = cells.filter(c => c.ok).length;
  // A false positive is a cell that reports ok while the decoded payload is
  // not the transmitted one; the undecided-window gate in decodeFrame is
  // what keeps this count at zero.
  const falsePositives = cells.filter(c => c.ok && !c.payloadMatch).length;
  return { cells, verified, total: cells.length, falsePositives };
}

// ---------------------------------------------------------------------------
// Audited link-budget brief: one canonical digest-stamped payload per state
// key, reused verbatim by the on-page fingerprint, JSON, CSV and Markdown.
// ---------------------------------------------------------------------------
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function labStateKey(state) {
  const { ok, state: s } = normalizeLabState(state);
  return ok ? stableStringify(s) : stableStringify(LAB_DEFAULTS);
}

const briefCache = new Map();
const round2 = v => Number.isFinite(v) ? Number(v.toFixed(2)) : null;
export function labBrief(state, channels, envelope) {
  const { ok, state: s } = normalizeLabState(state);
  if (!ok) throw new TypeError('cannot brief an invalid lab state');
  const chanRows = channels.map(c => ({
    channel: c.key, snrDb: c.snrDb, driftPct: c.driftPct, jamBit: c.jamBit,
    verdict: c.verdict, preambleMatches: c.preambleMatches, syncOk: c.syncOk,
    crcOk: c.crcOk, payloadMatch: c.payloadMatch, minMarginDb: round2(c.minMarginDb),
    sequence: c.sequence, sampleRate: c.sampleRate,
  }));
  const cells = envelope.cells.map(c => ({
    snrDb: c.snrDb, driftPct: c.driftPct, verdict: c.verdict,
    minMarginDb: round2(c.minMarginDb), payloadMatch: c.payloadMatch,
  }));
  return {
    tool: 'chirpkey-8-fsk-lab', schemaVersion: 1, state: s,
    protocol: {
      markHz: round2(carrierHz(FSK.markHz).hz), spaceHz: round2(carrierHz(FSK.spaceHz).hz),
      symbolMs: FSK.symbolMs, frameBits: FSK.frameBits, crcPoly: `0x${FSK.crcPoly.toString(16).padStart(2, '0')}`,
      seq: LAB_SEQ, idNote: 'transmits a public identifier frame, not a cryptographic secret',
    },
    channels: chanRows,
    envelope: { snrDb: [...ENVELOPE_SNRS], driftPct: [...ENVELOPE_DRIFTS], cells,
      verified: envelope.verified, total: envelope.total, falsePositives: envelope.falsePositives },
    note: 'Simulated acoustic link budget from the deterministic Goertzel + CRC-8 engine in core.js; estimates, not bench measurements on fabricated hardware.',
  };
}

// One canonical digest-stamped payload per state key: the on-page fingerprint,
// the JSON download, the CSV provenance header and the Markdown footer all
// serialize this same cached object, so their SHA-256 values can never drift.
export function stampedBrief(state, channels, envelope) {
  const key = labStateKey(state);
  let entry = briefCache.get(key);
  if (!entry) {
    const brief = labBrief(state, channels, envelope);
    entry = { stateKey: key, brief, digest: sha256Hex(stableStringify(brief)) };
    briefCache.set(key, entry);
  }
  return entry;
}

export function exportJSON(stamped) {
  return `${JSON.stringify({ format: 'chirpkey-8-lab-brief/1', sha256: stamped.digest, brief: stamped.brief }, null, 2)}\n`;
}

// Formula-safe CSV cell: quotes specials and prefixes a leading apostrophe
// when a cell could be read as a spreadsheet formula.
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[\t\r ]*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function exportCSV(stamped) {
  const { brief, digest } = stamped;
  const lines = [
    ['format', 'chirpkey-8-lab-brief-csv/1'],
    ['sha256', digest],
    ['state', labStateKey(brief.state)],
    ['note', brief.note],
    [],
    ['channel', 'snr_db', 'drift_pct', 'jam_bit', 'preamble_matches', 'sync_ok', 'crc_ok', 'payload_match', 'min_margin_db', 'sequence', 'sample_rate', 'verdict'],
    ...brief.channels.map(c => [c.channel, c.snrDb, c.driftPct, c.jamBit, c.preambleMatches,
      c.syncOk, c.crcOk, c.payloadMatch, c.minMarginDb, c.sequence, c.sampleRate, c.verdict]),
    [],
    ['envelope_snr_db', 'envelope_drift_pct', 'verdict', 'min_margin_db', 'payload_match'],
    ...brief.envelope.cells.map(c => [c.snrDb, c.driftPct, c.verdict, c.minMarginDb, c.payloadMatch]),
  ];
  return lines.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function exportMarkdown(stamped) {
  const { brief, digest } = stamped;
  const md = [
    '# ChirpKey-8 link-budget brief', '',
    `State: \`${labStateKey(brief.state)}\``, '',
    '| Channel | SNR dB | Drift % | Sync | CRC-8 | Payload match | Min margin dB | Verdict |',
    '|---|---:|---:|---|---|---|---:|---|',
    ...brief.channels.map(c => `| ${c.channel} | ${c.snrDb} | ${c.driftPct} | ${c.syncOk} | ${c.crcOk} | ${c.payloadMatch} | ${c.minMarginDb ?? 'n/a'} | ${c.verdict} |`),
    '',
    `Envelope: ${brief.envelope.verified}/${brief.envelope.total} cells verified, ${brief.envelope.falsePositives} false-positive payload acceptances.`,
    '',
    brief.note,
    '',
    `SHA-256: ${digest}`,
    '',
  ];
  return md.join('\n');
}

export function verifyStampedBrief(input) {
  let wrapper = input;
  if (typeof input === 'string') {
    try { wrapper = JSON.parse(input); }
    catch { return { ok: false, digest: '', reason: 'invalid-json' }; }
  }
  if (typeof wrapper !== 'object' || wrapper === null || wrapper.format !== 'chirpkey-8-lab-brief/1'
    || typeof wrapper.sha256 !== 'string' || typeof wrapper.brief !== 'object' || wrapper.brief === null) {
    return { ok: false, digest: '', reason: 'invalid-brief-shape' };
  }
  const recomputed = sha256Hex(stableStringify(wrapper.brief));
  return recomputed === wrapper.sha256
    ? { ok: true, digest: recomputed }
    : { ok: false, digest: recomputed, reason: 'digest-mismatch' };
}

// Deterministically corrupts one digit inside the exported JSON brief body so
// the verify demo shows a real digest mismatch, never a simulated one. The
// search starts after the "brief" key so the wrapper's format and sha256
// fields stay intact and the failure lands on digest verification.
export function tamperBrief(jsonText) {
  const start = jsonText.indexOf('"brief"');
  if (start < 0) return jsonText;
  const i = jsonText.slice(start).search(/\d/);
  if (i < 0) return jsonText;
  const at = start + i;
  const flipped = jsonText[at] === '9' ? '8' : String(Number(jsonText[at]) + 1);
  return jsonText.slice(0, at) + flipped + jsonText.slice(at + 1);
}

// ---------------------------------------------------------------------------
// In-page deterministic self-tests: the same known-answer vectors the Node
// suite enforces, runnable in the browser with zero dependencies.
// ---------------------------------------------------------------------------
export function runSelfTests() {
  const results = [];
  const check = (name, fn) => {
    let detail = 'ok';
    try { detail = fn() ?? 'ok'; } catch (e) { detail = `threw: ${e.message}`; results.push({ name, pass: false, detail }); return; }
    results.push({ name, pass: detail === 'ok' || detail.pass === true, detail: detail === 'ok' ? 'ok' : (detail.detail ?? 'ok') });
  };
  const eq = (a, b, what = '') => { if (a !== b) return { pass: false, detail: `${what} expected ${b}, got ${a}` }; };
  const FS16 = 16000;
  // The 25-cell envelope and the 5-channel sweep each cost a few seconds, so
  // both self-tests that need them share one lazy computation.
  let sharedEnv, sharedChans;
  const env = () => sharedEnv ??= runEnvelope(LAB_DEFAULTS, { sampleRate: FS16 });
  const chans = () => sharedChans ??= LAB_CHANNELS.map(c => runChannel(c.key, LAB_DEFAULTS, { sampleRate: FS16 }));

  check('sha256 of empty string matches FIPS 180-4', () =>
    eq(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'));
  check('sha256 of "abc" matches FIPS 180-4', () =>
    eq(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
  check('sha256 of the 56-byte boundary message matches FIPS 180-4', () =>
    eq(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'));
  check('CRC-8/SMBUS poly 0x07 gives the published 0xF4 check vector', () =>
    eq(crc8([...'123456789'].map(c => c.charCodeAt(0))), 0xF4));
  check('TCB0.CCMP quantization emits the real carriers 2400.384/3599.712 Hz', () => {
    const s = carrierHz(2400), m = carrierHz(3600);
    return eq(s.ccmp, 2082) ?? eq(m.ccmp, 1388)
      ?? eq(Math.abs(s.hz - 2400.384061449832) < 1e-9 && Math.abs(m.hz - 3599.712023038157) < 1e-9, true, 'carrierHz');
  });
  check('clean frame decodes with byte-exact payload', () => {
    const f = encodeFrame(LAB_SEQ);
    const s = synthesize(frameBits(f), { sampleRate: FS16 });
    const d = decodeFrame(s.samples, { sampleRate: FS16 });
    return eq(d.ok && d.verified, true, 'decode') ?? eq(d.sequence, LAB_SEQ, 'seq')
      ?? eq(JSON.stringify(d.payload), JSON.stringify([...f.slice(5, 10)]), 'payload');
  });
  check('a single jammed payload bit flips at the detector and CRC-8 rejects', () => {
    const f = encodeFrame(77), truth = frameBits(f);
    const s = synthesize(truth, { sampleRate: FS16 });
    const d = decodeFrame(attackBit(s.samples, 60, s), { sampleRate: FS16 });
    return eq(d.syncOk, true, 'sync') ?? eq(d.crcOk, false, 'crc')
      ?? eq(d.ok, false, 'ok') ?? eq(d.bits[60], truth[60].bit ? 0 : 1, 'flip');
  });
  check('NaN-poisoned audio is rejected fail-closed, never decoded', () => {
    const s = synthesize(frameBits(encodeFrame(9)), { sampleRate: FS16 });
    const bad = Float32Array.from(s.samples); bad[1200] = NaN;
    const d = decodeFrame(bad, { sampleRate: FS16 });
    return eq(d.ok, false, 'ok') ?? eq(d.reason, 'signal-not-finite', 'reason');
  });
  check('Infinity-poisoned audio is rejected fail-closed', () => {
    const s = synthesize(frameBits(encodeFrame(9)), { sampleRate: FS16 });
    const bad = Float32Array.from(s.samples); bad[999] = Infinity;
    return eq(decodeFrame(bad, { sampleRate: FS16 }).ok, false);
  });
  check('+3.5% clock drift still locks via symbol-rate tracking', () => {
    const s = synthesize(frameBits(encodeFrame(7)), { sampleRate: FS16, clockDrift: 0.035 });
    const d = decodeFrame(s.samples, { sampleRate: FS16 });
    return eq(d.ok, true, `decode: ${d.reason ?? ''}`) ?? eq(d.sequence, 7, 'seq');
  });
  check('-3.5% clock drift still locks via symbol-rate tracking', () => {
    const s = synthesize(frameBits(encodeFrame(7)), { sampleRate: FS16, clockDrift: -0.035 });
    const d = decodeFrame(s.samples, { sampleRate: FS16 });
    return eq(d.ok, true, `decode: ${d.reason ?? ''}`) ?? eq(d.sequence, 7, 'seq');
  });
  check('far-beyond-tolerance drift is rejected honestly, never fake-verified', () => {
    const s = synthesize(frameBits(encodeFrame(7)), { sampleRate: FS16, clockDrift: 0.09 });
    return eq(decodeFrame(s.samples, { sampleRate: FS16 }).ok, false);
  });
  check('pure silence reports the silence reason', () =>
    eq(decodeFrame(new Float32Array(FS16), { sampleRate: FS16 }).reason, 'silence'));
  check('csvCell defuses spreadsheet formula injection', () =>
    eq(csvCell('=CMD()'), "'=CMD()") ?? eq(csvCell('  +1+2'), "'  +1+2") ?? eq(csvCell('@x'), "'@x"));
  check('csvCell quotes commas, quotes and newlines correctly', () =>
    eq(csvCell('a,b'), '"a,b"') ?? eq(csvCell('say "hi"'), '"say ""hi"""'));
  check('tamperBrief flips a digit and verifyStampedBrief catches it', () => {
    const st = stampedBrief(LAB_DEFAULTS, chans(), env());
    const good = verifyStampedBrief(exportJSON(st));
    const bad = verifyStampedBrief(tamperBrief(exportJSON(st)));
    return eq(good.ok, true, 'verify-good') ?? eq(bad.ok, false, 'verify-tampered')
      ?? eq(bad.reason, 'digest-mismatch', 'reason');
  });
  check('#ck= bookmark hash round-trips every field', () => {
    const state = { channel: 'cafe-crowd-0db', snrDb: -6, driftPct: 2.5, sampleRate: 22050, attackBit: 71 };
    const r = decodeCkHash(encodeCkHash(state));
    return eq(r.ok, true, 'decode') ?? eq(JSON.stringify(r.state), JSON.stringify(state), 'state');
  });
  check('#ck= hash rejects __proto__, constructor and unknown keys fail-closed', () => {
    const a = decodeCkHash('#ck=ch=x&snr=0&drift=0&sr=16000&jam=-1').ok;
    const b = decodeCkHash('#ck=__proto__=x').ok;
    const c = decodeCkHash('#ck=constructor=x').ok;
    return eq([a, b, c].join(','), 'false,false,false');
  });
  check('envelope reports zero false-positive payload acceptances', () =>
    eq(env().falsePositives, 0));
  check('Goertzel isolates the mark bin from the space bin', () => {
    const s = synthesize([{ bit: 1, role: 'mark' }], { sampleRate: FS16 });
    const em = goertzelEnergy(s.samples, s.lead, s.symLen, s.markHz, FS16);
    const es = goertzelEnergy(s.samples, s.lead, s.symLen, s.spaceHz, FS16);
    return eq(em > es * 50, true, `ratio ${(em / es).toFixed(1)}`);
  });
  check('stampedBrief caches one canonical digest per state key', () => {
    const a = stampedBrief(LAB_DEFAULTS, chans(), env()), b = stampedBrief(LAB_DEFAULTS, chans(), env());
    return eq(a === b, true, 'cache identity') ?? eq(/^[0-9a-f]{64}$/.test(a.digest), true, 'digest shape');
  });
  return results;
}
