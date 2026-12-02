import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { FSK, crc8, carrierHz, encodeFrame, frameBits, synthesize, addAwgn, attackBit,
  goertzelEnergy, decodeFrame } from './core.js';
import * as L from './fsk-lab.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const read = rel => readFileSync(join(ROOT, rel), 'utf8');
const FS = 16000;
const truthFrame = encodeFrame(L.LAB_SEQ);
const truthPayload = [...truthFrame.slice(5, 10)];

// ---------------------------------------------------------------------------
// FIPS 180-4 SHA-256 known-answer and cross-implementation tests
// ---------------------------------------------------------------------------
const SHA_KATS = [
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ['abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
    'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1'],
];
for (const [msg, hex] of SHA_KATS) {
  test(`sha256 KAT: "${msg.length <= 40 ? msg : msg.slice(0, 37) + '...'}" (${msg.length} bytes)`, () => {
    assert.equal(L.sha256Hex(msg), hex);
  });
}
test('sha256 of a million "a" characters matches the FIPS long-vector', () => {
  assert.equal(L.sha256Hex('a'.repeat(1_000_000)), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});
for (const len of [1, 55, 56, 63, 64, 65, 127, 128, 255]) {
  test(`sha256 matches node:crypto on a ${len}-byte deterministic buffer`, () => {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 31 + 7) & 0xFF);
    assert.equal(L.sha256Hex(bytes), createHash('sha256').update(bytes).digest('hex'));
  });
}
test('sha256 handles UTF-8 multi-byte input and returns 64 lowercase hex', () => {
  const hex = L.sha256Hex('café ünïcödé ✓');
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(hex, createHash('sha256').update('café ünïcödé ✓', 'utf8').digest('hex'));
});
test('sha256 rejects non-string non-bytes input', () => {
  for (const bad of [42, null, undefined, {}, NaN]) {
    assert.throws(() => L.sha256Hex(bad), TypeError);
  }
});

// ---------------------------------------------------------------------------
// Protocol known-answer vectors reused by the lab
// ---------------------------------------------------------------------------
test('CRC-8/SMBUS 0x07 poly check vector 0xF4', () => {
  assert.equal(crc8([...'123456789'].map(c => c.charCodeAt(0))), 0xF4);
});
for (const b of [0x00, 0x01, 0xFF, 0xA5]) {
  test(`crc8 single byte 0x${b.toString(16).padStart(2, '0')} matches an independent bit model`, () => {
    let c = 0;
    const x = b & 0xFF;
    c ^= x;
    for (let i = 0; i < 8; i++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xFF : (c << 1) & 0xFF;
    assert.equal(crc8([b]), c);
  });
}
test('TCB0.CCMP quantization is exact for both carriers', () => {
  assert.deepEqual(carrierHz(2400), { ccmp: 2082, hz: 2400.384061449832 });
  assert.deepEqual(carrierHz(3600), { ccmp: 1388, hz: 3599.712023038157 });
});
test('carrierHz quantization error stays under 0.02% for both tones', () => {
  assert.ok(Math.abs(carrierHz(2400).hz - 2400) / 2400 < 2e-4);
  assert.ok(Math.abs(carrierHz(3600).hz - 3600) / 3600 < 8e-5);
});

// ---------------------------------------------------------------------------
// #ck= URL-hash bookmark codec
// ---------------------------------------------------------------------------
test('encodeCkHash emits the canonical five-field fragment', () => {
  assert.equal(L.encodeCkHash({ ...L.LAB_DEFAULTS }),
    '#ck=ch=clean-room-20db&snr=20&drift=0&sr=16000&jam=-1');
});
test('decodeCkHash restores the full default state from the canonical fragment', () => {
  const r = L.decodeCkHash('#ck=ch=clean-room-20db&snr=20&drift=0&sr=16000&jam=-1');
  assert.equal(r.ok, true);
  assert.deepEqual(r.state, L.LAB_DEFAULTS);
});
for (const sr of L.LAB_SAMPLE_RATES) {
  test(`#ck= round-trips sample rate ${sr}`, () => {
    const r = L.decodeCkHash(L.encodeCkHash({ ...L.LAB_DEFAULTS, sampleRate: sr }));
    assert.equal(r.ok, true);
    assert.equal(r.state.sampleRate, sr);
  });
}
for (const c of L.LAB_CHANNELS) {
  test(`#ck= round-trips channel preset ${c.key}`, () => {
    const r = L.decodeCkHash(L.encodeCkHash({ ...L.LAB_DEFAULTS, channel: c.key }));
    assert.equal(r.ok, true);
    assert.equal(r.state.channel, c.key);
  });
}
test('#ck= round-trips a custom channel with fractional SNR and drift', () => {
  const s = { channel: 'custom', snrDb: -6.5, driftPct: 2.5, sampleRate: 22050, attackBit: 71 };
  const r = L.decodeCkHash(L.encodeCkHash(s));
  assert.equal(r.ok, true);
  assert.deepEqual(r.state, s);
});
for (const [field, value] of [['snrDb', -40], ['snrDb', 40], ['driftPct', -5], ['driftPct', 5],
  ['attackBit', -1], ['attackBit', 40], ['attackBit', 87], ['snrDb', 0], ['driftPct', -3.5], ['driftPct', 3.5]]) {
  test(`#ck= round-trips ${field} = ${value}`, () => {
    const r = L.decodeCkHash(L.encodeCkHash({ ...L.LAB_DEFAULTS, [field]: value }));
    assert.equal(r.ok, true);
    assert.equal(r.state[field], value);
  });
}
test('encodeCkHash is deterministic and field-order independent', () => {
  const a = { channel: 'custom', snrDb: 6, driftPct: 1, sampleRate: 16000, attackBit: 55 };
  const b = { attackBit: 55, sampleRate: 16000, driftPct: 1, snrDb: 6, channel: 'custom' };
  assert.equal(L.encodeCkHash(a), L.encodeCkHash(b));
  assert.equal(L.encodeCkHash(L.decodeCkHash(L.encodeCkHash(a)).state), L.encodeCkHash(a));
});
const BAD_HASHES = [
  ['', 'empty'],
  ['#', 'bare hash'],
  ['#ck=', 'empty body'],
  ['ck=ch=clean-room-20db', 'missing #'],
  ['?ck=ch=x', 'query string, not fragment'],
  ['#workbench', 'unrelated anchor'],
  ['#ck=ch=does-not-exist', 'unknown channel'],
  ['#ck=ch=Clean-Room-20db', 'case-mangled channel'],
  ['#ck=ch=__proto__', 'proto as channel'],
  ['#ck=x=1&ch=clean-room-20db', 'unknown key'],
  ['#ck=snr=1&snr=2', 'duplicate key'],
  ['#ck=__proto__=1', '__proto__ key'],
  ['#ck=constructor=x', 'constructor key'],
  ['#ck=prototype=x', 'prototype key'],
  ['#ck=toString=x', 'toString key'],
  ['#ck=hasOwnProperty=x', 'hasOwnProperty key'],
  ['#ck=snr=', 'empty snr'],
  ['#ck=snr=abc', 'alphabetic snr'],
  ['#ck=snr=1e5', 'exponent snr'],
  ['#ck=snr=NaN', 'NaN snr'],
  ['#ck=snr=Infinity', 'Infinity snr'],
  ['#ck=snr=+5', 'plus-signed snr'],
  ['#ck=snr=100', 'out-of-range snr'],
  ['#ck=snr=-41', 'below-range snr'],
  ['#ck=drift=NaN', 'NaN drift'],
  ['#ck=drift=5.5', 'out-of-range drift'],
  ['#ck=drift=-5.5', 'below-range drift'],
  ['#ck=sr=8000', 'unsupported sample rate'],
  ['#ck=sr=48000.5', 'fractional sample rate'],
  ['#ck=sr=', 'empty sample rate'],
  ['#ck=jam=39', 'jam below allowed range'],
  ['#ck=jam=88', 'jam above frame'],
  ['#ck=jam=1.5', 'fractional jam'],
  ['#ck=jam=abc', 'alphabetic jam'],
  ['#ck=snr=20%20', 'percent-encoded value'],
  ['#ck=snr=%32%30', 'percent-encoded digits'],
  ['#ck=ch=clean-room-20db&snr=20&drift=0&sr=16000&jam=-1#extra', 'trailing fragment'],
  ['#ck=ch=clean-room-20db&snr=20&drift=0&sr=16000&jam=-1&', 'trailing ampersand'],
  ['#ck==1', 'empty key'],
  ['#ck=snr =20', 'space in key'],
  ['#ck=snr= 20', 'leading space in value'],
  ['#ck=snr=20 ', 'trailing space in value'],
  [`#ck=ch=${'a'.repeat(300)}`, 'oversized hash'],
];
for (const [hash, name] of BAD_HASHES) {
  test(`malformed #ck= rejected fail-closed: ${name}`, () => {
    const r = L.decodeCkHash(hash);
    assert.equal(r.ok, false, `expected rejection, got ok for ${JSON.stringify(hash)}`);
    assert.ok(r.reason, 'rejection must carry a reason');
    assert.deepEqual(r.state, L.LAB_DEFAULTS, 'defaults must be returned');
  });
}
test('partial #ck= merges with defaults for the missing fields', () => {
  const r = L.decodeCkHash('#ck=snr=-6');
  assert.equal(r.ok, true);
  assert.equal(r.state.snrDb, -6);
  assert.equal(r.state.sampleRate, 16000);
});
for (const input of [null, undefined, 42, NaN, 'ch=x', [], Symbol('s')]) {
  test(`decodeCkHash non-string input ${String(input)} is rejected`, () => {
    assert.equal(L.decodeCkHash(input).ok, false);
  });
}
test('normalizeLabState blocks own __proto__ key injected via JSON.parse', () => {
  const hostile = JSON.parse('{"__proto__":{"polluted":true},"channel":"custom"}');
  const r = L.normalizeLabState(hostile);
  assert.equal(r.ok, false);
  assert.equal({}.polluted, undefined, 'no prototype pollution');
});
test('normalizeLabState rejects unknown fields and bad values', () => {
  for (const [input, name] of [
    [{ channel: 'evil' }, 'bad channel'], [{ snrDb: 41 }, 'snr over'],
    [{ snrDb: '6' }, 'string snr'], [{ driftPct: 5.5 }, 'drift over'],
    [{ sampleRate: 8000 }, 'bad rate'], [{ attackBit: 39 }, 'jam low'],
    [{ attackBit: 88 }, 'jam high'], [{ bogus: 1 }, 'unknown field'],
    [{ channel: 'clean-room-20db', extra: 1 }, 'extra field'],
  ]) assert.equal(L.normalizeLabState(input).ok, false, name);
});
test('normalizeLabState never mutates its input and returns fresh state', () => {
  const input = { snrDb: 6 };
  const r = L.normalizeLabState(input);
  assert.equal(r.ok, true);
  assert.deepEqual(input, { snrDb: 6 });
  r.state.snrDb = -99;
  assert.equal(L.LAB_DEFAULTS.snrDb, 20);
});
for (const input of [null, 7, 'x', [], NaN]) {
  test(`normalizeLabState non-object input ${String(input)} is rejected`, () => {
    assert.equal(L.normalizeLabState(input).ok, false);
  });
}
for (const bad of [{ channel: 'bad' }, { snrDb: 99 }, { sampleRate: 1 }, { attackBit: 20 }]) {
  test(`encodeCkHash refuses to serialize ${JSON.stringify(bad)}`, () => {
    assert.equal(L.encodeCkHash(bad), null);
  });
}

// ---------------------------------------------------------------------------
// Five-channel comparator driven by the real decoder
// ---------------------------------------------------------------------------
const chan = k => L.runChannel(k, { ...L.LAB_DEFAULTS, sampleRate: FS });
test('clean-room-20db decodes verified with exact payload', () => {
  const r = chan('clean-room-20db');
  assert.equal(r.verdict, 'verified');
  assert.equal(r.payloadMatch, true);
  assert.equal(r.sequence, L.LAB_SEQ);
  assert.equal(r.preambleMatches, 4);
});
test('office-hvac-6db decodes verified with exact payload', () => {
  const r = chan('office-hvac-6db');
  assert.equal(r.verdict, 'verified');
  assert.equal(r.payloadMatch, true);
  assert.equal(r.crcOk, true);
});
test('cafe-crowd-0db decodes verified with exact payload', () => {
  const r = chan('cafe-crowd-0db');
  assert.equal(r.verdict, 'verified');
  assert.equal(r.payloadMatch, true);
  assert.equal(r.crcOk, true);
});
test('drift-3pct-noise-4db decodes verified via symbol-rate tracking', () => {
  const r = chan('drift-3pct-noise-4db');
  assert.equal(r.verdict, 'verified', `seq ${r.sequence}`);
  assert.equal(r.payloadMatch, true);
  assert.equal(r.driftPct, 3);
});
test('bit-flip-attack acquires sync but CRC-8 rejects the frame', () => {
  const r = chan('bit-flip-attack');
  assert.equal(r.verdict, 'attack-detected');
  assert.equal(r.syncOk, true);
  assert.equal(r.crcOk, false);
  assert.equal(r.ok, false);
  assert.equal(r.payloadMatch, false);
});
test('bit-flip-attack flips exactly the jammed symbol and reports it', () => {
  const r = chan('bit-flip-attack');
  assert.deepEqual(r.jammedBits, [r.jamBit]);
  assert.equal(r.bits[r.jamBit], r.truthBits[r.jamBit] ? 0 : 1);
});
test('bit-flip-attack honors the attack bit index carried in state', () => {
  const r = L.runChannel('bit-flip-attack', { ...L.LAB_DEFAULTS, attackBit: 71, sampleRate: FS });
  assert.equal(r.jamBit, 71);
  assert.equal(r.verdict, 'attack-detected');
});
test('every decoded channel yields 88 finite per-bit margins', () => {
  for (const c of L.LAB_CHANNELS) {
    const r = chan(c.key);
    assert.equal(r.symbols.length, FSK.frameBits, c.key);
    for (const s of r.symbols) assert.ok(Number.isFinite(s.marginDb), `${c.key} margin`);
  }
});
test('labChannelSpec rejects unknown channels and expands custom from state', () => {
  assert.throws(() => L.labChannelSpec('nope'), TypeError);
  const spec = L.labChannelSpec('custom', { ...L.LAB_DEFAULTS, snrDb: -3, driftPct: 1.5, attackBit: 80 });
  assert.equal(spec.snrDb, -3);
  assert.equal(spec.driftPct, 1.5);
  assert.equal(spec.jamBit, 80);
});
test('bit-flip preset uses the default jam bit when state carries none', () => {
  const spec = L.labChannelSpec('bit-flip-attack', { ...L.LAB_DEFAULTS, attackBit: -1 });
  assert.equal(spec.jamBit, L.LAB_DEFAULT_JAM_BIT);
});
test('runChannel rejects unsupported sample rates', () => {
  assert.throws(() => L.runChannel('custom', { ...L.LAB_DEFAULTS, sampleRate: 8000 }), TypeError);
  assert.throws(() => L.runChannel('custom', { ...L.LAB_DEFAULTS, sampleRate: 16000 }, { sampleRate: 99999 }), TypeError);
});
test('hostile custom-channel inputs fail closed, never throw or fake-verify', () => {
  const base = { channel: 'custom', sampleRate: FS, attackBit: -1 };
  for (const [patch, want] of [
    [{ snrDb: NaN, driftPct: 0 }, 'no-frame'],
    [{ snrDb: -Infinity, driftPct: 0 }, 'no-frame'],
    [{ snrDb: 20, driftPct: NaN }, 'no-frame'],
  ]) {
    const r = L.runChannel('custom', { ...base, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.equal(r.verdict, want);
  }
  for (const [snrDb, driftPct] of [[NaN, 0], [-Infinity, 0], [20, NaN], [20, Infinity]]) {
    const cell = L.runEnvelopeCell(snrDb, driftPct, base);
    assert.equal(cell.ok, false, `snr ${snrDb} drift ${driftPct}`);
    assert.equal(cell.verdict, 'no-frame');
  }
});
test('custom channel with -0 SNR still decodes honestly', () => {
  const r = L.runChannel('custom', { channel: 'custom', sampleRate: FS, attackBit: -1, snrDb: -0, driftPct: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.payloadMatch, true);
});
test('jam bit index outside the frame throws out of range', () => {
  const s = synthesize(frameBits(encodeFrame(1)), { sampleRate: FS });
  assert.throws(() => attackBit(s.samples, 200, s), /out of range/);
});

// Every payload bit position (40-79) jams, flips, and is caught by CRC-8.
for (let bit = 40; bit < 80; bit++) {
  test(`jamming payload bit ${bit} flips it and CRC-8 rejects`, () => {
    const r = L.runChannel('bit-flip-attack', { ...L.LAB_DEFAULTS, attackBit: bit, sampleRate: FS });
    assert.equal(r.syncOk, true, `bit ${bit}: sync must survive one jammed symbol`);
    assert.equal(r.bits[bit], r.truthBits[bit] ? 0 : 1, `bit ${bit} must flip at the detector`);
    assert.equal(r.crcOk, false, `bit ${bit}: CRC must reject`);
    assert.equal(r.ok, false);
  });
}
// Every CRC byte bit position (80-87) jams, flips inside the check byte,
// and is caught while the payload bytes still decode intact.
for (let bit = 80; bit < 88; bit++) {
  test(`jamming CRC bit ${bit} corrupts the check byte and rejects`, () => {
    const r = L.runChannel('bit-flip-attack', { ...L.LAB_DEFAULTS, attackBit: bit, sampleRate: FS });
    assert.equal(r.crcOk, false, `bit ${bit}: corrupted CRC byte must not validate`);
    assert.equal(r.ok, false);
    assert.equal(r.payloadMatch, true, 'payload bytes still decode; only the CRC byte is corrupt');
    assert.ok(r.jammedBits.every(i => i >= 80 && i <= 87), `bit ${bit}: flips must stay in the CRC byte, got ${r.jammedBits}`);
    assert.equal(r.verdict, 'attack-detected');
  });
}
// A jammed preamble symbol is not CRC-covered: the frame still authenticates
// but honest reporting shows a degraded preamble, never a false "verified".
for (const bit of [0, 8, 16, 31]) {
  test(`jamming preamble bit ${bit} passes CRC but is honestly not verified`, () => {
    const s = synthesize(frameBits(encodeFrame(9)), { sampleRate: FS });
    const d = decodeFrame(addAwgn(attackBit(s.samples, bit, s), 20, 5), { sampleRate: FS });
    assert.equal(d.crcOk, true);
    assert.equal(d.verified, false);
    assert.equal(d.preambleMatches < 4, true);
  });
}
// A jammed sync-region symbol prevents acquisition entirely: fail-closed.
for (const bit of [32, 35, 39]) {
  test(`jamming sync-region bit ${bit} yields no frame, never a phantom`, () => {
    const s = synthesize(frameBits(encodeFrame(9)), { sampleRate: FS });
    const d = decodeFrame(addAwgn(attackBit(s.samples, bit, s), 20, 5), { sampleRate: FS });
    assert.equal(d.ok, false);
    assert.equal(d.verified, false);
  });
}

// ---------------------------------------------------------------------------
// 2D SNR x clock-drift operating envelope (one shared deterministic run)
// ---------------------------------------------------------------------------
const env = L.runEnvelope(L.LAB_DEFAULTS, { sampleRate: FS });
test('envelope covers exactly the 25 SNR x drift grid cells', () => {
  assert.equal(env.total, 25);
  assert.equal(env.cells.length, 25);
  for (const snr of L.ENVELOPE_SNRS) for (const drift of L.ENVELOPE_DRIFTS) {
    assert.ok(env.cells.some(c => c.snrDb === snr && c.driftPct === drift), `cell ${snr}/${drift} missing`);
  }
});
test('envelope records zero false-positive payload acceptances', () => {
  assert.equal(env.falsePositives, 0);
});
test('envelope verifies at least 20 of 25 cells at 16000 Hz', () => {
  assert.ok(env.verified >= 20, `${env.verified} verified`);
});
for (const snr of L.ENVELOPE_SNRS) for (const drift of L.ENVELOPE_DRIFTS) {
  test(`envelope cell ${snr} dB / ${drift > 0 ? '+' : ''}${drift}% is honest`, () => {
    const c = env.cells.find(x => x.snrDb === snr && x.driftPct === drift);
    assert.ok(c, 'cell exists');
    assert.ok(['verified', 'crc-pass', 'crc-rejected', 'no-frame'].includes(c.verdict), `verdict ${c.verdict}`);
    if (c.ok) {
      assert.equal(c.payloadMatch, true, 'a claimed decode must carry the exact payload');
      assert.equal(c.sequence, L.LAB_SEQ);
      assert.equal(c.crcOk, true);
      assert.ok(Number.isFinite(c.minMarginDb) && c.minMarginDb > 0, 'decoded cells need a real margin');
    } else {
      assert.notEqual(c.verdict, 'verified', 'a rejected cell is never reported verified');
      assert.equal(c.ok, false);
      if (!c.syncOk) assert.equal(c.verdict, 'no-frame');
      else if (!c.crcOk) assert.equal(c.verdict, 'crc-rejected');
      else assert.equal(c.verdict, 'crc-pass');
    }
    assert.equal(c.verdict === 'verified', c.verified, 'verdict flag consistency');
  });
}
test('envelope cell seeds are deterministic and distinct per cell', () => {
  const a = L.envelopeCellSeed(0, 2, FS), b = L.envelopeCellSeed(0, 2, FS);
  assert.equal(a, b);
  const seeds = new Set(L.ENVELOPE_SNRS.flatMap(s => L.ENVELOPE_DRIFTS.map(d => L.envelopeCellSeed(s, d, FS))));
  assert.equal(seeds.size, 25);
});
test('a repeated cell decode gives the identical verdict (determinism)', () => {
  const a = L.runEnvelopeCell(6, 0, L.LAB_DEFAULTS, { sampleRate: FS });
  const b = L.runEnvelopeCell(6, 0, L.LAB_DEFAULTS, { sampleRate: FS });
  assert.equal(a.verdict, b.verdict);
  assert.equal(a.minMarginDb, b.minMarginDb);
});
test('clean-baseline cell (20 dB / 0%) always verifies', () => {
  assert.equal(env.cells.find(c => c.snrDb === 20 && c.driftPct === 0).verdict, 'verified');
});
test('envelope rejects beyond-tolerance drift cells honestly', () => {
  for (const drift of [0.04, 0.05]) {
    const c = L.runEnvelopeCell(20, drift * 100, L.LAB_DEFAULTS, { sampleRate: FS });
    assert.equal(c.ok, false, `drift ${drift * 100}% must not verify`);
    assert.equal(c.payloadMatch, false);
  }
});
test('runEnvelopeCell rejects unsupported sample rates', () => {
  assert.throws(() => L.runEnvelopeCell(0, 0, L.LAB_DEFAULTS, { sampleRate: 8000 }), TypeError);
  assert.throws(() => L.runEnvelopeCell(0, 0, { ...L.LAB_DEFAULTS, sampleRate: 1234 }), TypeError);
});

// ---------------------------------------------------------------------------
// Audited link-budget brief and digest parity
// ---------------------------------------------------------------------------
let _chans, _env;
const auditChannels = () => _chans ??= L.LAB_CHANNELS.map(c => L.runChannel(c.key, { ...L.LAB_DEFAULTS, sampleRate: FS }));
const auditEnv = () => _env ??= L.runEnvelope(L.LAB_DEFAULTS, { sampleRate: FS });
test('stampedBrief emits a 64-hex digest over a canonical brief', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  assert.match(st.digest, /^[0-9a-f]{64}$/);
  assert.equal(st.brief.schemaVersion, 1);
  assert.equal(st.brief.envelope.total, 25);
});
test('stampedBrief caches one canonical payload per state key', () => {
  const chans = auditChannels(), envx = auditEnv();
  assert.equal(L.stampedBrief(L.LAB_DEFAULTS, chans, envx), L.stampedBrief(L.LAB_DEFAULTS, chans, envx));
});
test('different lab states produce different digests', () => {
  const chans = auditChannels(), envx = auditEnv();
  const a = L.stampedBrief(L.LAB_DEFAULTS, chans, envx).digest;
  const b = L.stampedBrief({ ...L.LAB_DEFAULTS, snrDb: 19 }, chans, envx).digest;
  const c = L.stampedBrief({ ...L.LAB_DEFAULTS, channel: 'custom' }, chans, envx).digest;
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});
test('stableStringify key ordering makes structurally equal states identical', () => {
  assert.equal(L.stableStringify({ b: 1, a: 2 }), L.stableStringify({ a: 2, b: 1 }));
  assert.equal(L.stableStringify({ x: [1, { y: 2, z: 3 }] }), '{"x":[1,{"y":2,"z":3}]}');
});
test('brief digest matches node:crypto over the canonical serialization', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  const canonical = L.stableStringify(st.brief);
  assert.equal(st.digest, createHash('sha256').update(canonical, 'utf8').digest('hex'));
});
test('JSON, CSV and Markdown exports carry the identical digest', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  const j = L.exportJSON(st), c = L.exportCSV(st), m = L.exportMarkdown(st);
  for (const text of [j, c, m]) assert.ok(text.includes(st.digest), 'export carries the stamped digest');
  assert.equal(JSON.parse(j).sha256, st.digest);
  assert.ok(c.split('\r\n').some(l => l === `sha256,${st.digest}`));
  assert.ok(m.trimEnd().endsWith(`SHA-256: ${st.digest}`));
});
test('JSON export parses and round-trips through verifyStampedBrief', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  const r = L.verifyStampedBrief(L.exportJSON(st));
  assert.equal(r.ok, true);
  assert.equal(r.digest, st.digest);
});
for (const [input, name] of [
  [null, 'null'], [undefined, 'undefined'], ['', 'empty string'], ['not json', 'garbage text'],
  ['{}', 'empty object'], ['{"format":"x","sha256":"a","brief":{}}', 'wrong format'],
  [{ format: 'chirpkey-8-lab-brief/1' }, 'missing fields'],
  [{ format: 'chirpkey-8-lab-brief/1', sha256: 42, brief: {} }, 'numeric digest'],
  [{ format: 'chirpkey-8-lab-brief/1', sha256: 'z'.repeat(64), brief: {} }, 'non-hex digest'],
]) {
  test(`verifyStampedBrief fails closed on ${name}`, () => {
    assert.equal(L.verifyStampedBrief(input).ok, false);
  });
}
test('tamperBrief deterministically corrupts the brief and trips the digest', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  const json = L.exportJSON(st);
  const t1 = L.tamperBrief(json), t2 = L.tamperBrief(json);
  assert.equal(t1, t2, 'tamper must be deterministic');
  assert.notEqual(t1, json);
  const r = L.verifyStampedBrief(t1);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'digest-mismatch');
});
test('CSV export is formula-injection safe on every cell', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  for (const line of L.exportCSV(st).trimEnd().split('\r\n')) {
    for (const cell of line.split(',')) {
      assert.equal(/^[\t\r ]*[=+\-@]/.test(cell), false, `formula-unsafe cell ${cell}`);
    }
  }
});
for (const [input, want] of [
  ['=CMD()', "'=CMD()"], ['+1+2', "'+1+2"], ['-5', "'-5"], ['@evil', "'@evil"],
  ['\t=1', "'\t=1"], ['  =x', "'  =x"], ['plain', 'plain'], ['42', '42'], ['', ''],
]) {
  test(`csvCell(${JSON.stringify(input)}) -> ${JSON.stringify(want)}`, () => {
    assert.equal(L.csvCell(input), want);
  });
}
test('csvCell quotes embedded commas, quotes and newlines', () => {
  assert.equal(L.csvCell('a,b'), '"a,b"');
  assert.equal(L.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(L.csvCell('line\nbreak'), '"line\nbreak"');
});
test('labStateKey is canonical and defaults-safe on invalid input', () => {
  assert.equal(L.labStateKey(L.LAB_DEFAULTS), L.labStateKey({ ...L.LAB_DEFAULTS }));
  assert.equal(L.labStateKey({ bogus: 1 }), L.labStateKey(L.LAB_DEFAULTS));
});
test('brief note keeps the honest simulation disclosure', () => {
  const st = L.stampedBrief(L.LAB_DEFAULTS, auditChannels(), auditEnv());
  assert.ok(st.brief.note.includes('not bench measurements'));
  assert.ok(st.brief.protocol.idNote.includes('not a cryptographic secret'));
});

// ---------------------------------------------------------------------------
// Drift-lock boundaries at 16000 Hz
// ---------------------------------------------------------------------------
for (const drift of [0.035, -0.035, 0.03, -0.03, -0.05]) {
  test(`clock drift ${drift > 0 ? '+' : ''}${drift * 100}% decodes at 16000 Hz`, () => {
    const s = synthesize(frameBits(encodeFrame(7)), { sampleRate: FS, clockDrift: drift });
    const d = decodeFrame(s.samples, { sampleRate: FS });
    assert.equal(d.ok, true, `reason ${d.reason}`);
    assert.equal(d.sequence, 7);
  });
}
for (const drift of [0.04, 0.05, 0.06, 0.09, -0.09]) {
  test(`clock drift ${drift > 0 ? '+' : ''}${drift * 100}% is honestly rejected at 16000 Hz`, () => {
    const s = synthesize(frameBits(encodeFrame(7)), { sampleRate: FS, clockDrift: drift });
    const d = decodeFrame(s.samples, { sampleRate: FS });
    assert.equal(d.ok, false, `drift ${drift} must not verify (seq ${d.sequence})`);
  });
}
for (const poison of [NaN, Infinity, -Infinity]) {
  test(`non-finite sample value ${poison} fails closed`, () => {
    const s = synthesize(frameBits(encodeFrame(5)), { sampleRate: FS });
    const bad = Float32Array.from(s.samples);
    bad[400] = poison;
    const d = decodeFrame(bad, { sampleRate: FS });
    assert.equal(d.ok, false);
    assert.equal(d.reason, 'signal-not-finite');
  });
}

// ---------------------------------------------------------------------------
// In-page self-test runner contract
// ---------------------------------------------------------------------------
test('runSelfTests returns 16+ named, all-passing deterministic checks', () => {
  const results = L.runSelfTests();
  assert.ok(results.length >= 16, `${results.length} self-tests registered`);
  const names = new Set(results.map(r => r.name));
  assert.equal(names.size, results.length, 'self-test names must be unique');
  for (const r of results) {
    assert.equal(typeof r.name, 'string');
    assert.equal(typeof r.detail, 'string');
    assert.equal(r.pass, true, `${r.name}: ${r.detail}`);
  }
});
test('runSelfTests is deterministic across runs', () => {
  const a = L.runSelfTests().map(r => r.name);
  const b = L.runSelfTests().map(r => r.name);
  assert.deepEqual(a, b);
});

// ---------------------------------------------------------------------------
// Lab UI + file invariants
// ---------------------------------------------------------------------------
const html = read('index.html');
const appSrc = read('app.js');
const cssSrc = read('style.css');
const labSrc = read('fsk-lab.js');

test('lab section markup exposes every id the lab module drives', () => {
  const ids = [...appSrc.matchAll(/\$\('(lab-[a-z-]+)'\)/g)].map(m => m[1]);
  assert.ok(ids.length >= 18, `expected 18+ lab ids, got ${new Set(ids).size}`);
  for (const id of new Set(ids)) assert.ok(html.includes(`id="${id}"`), `missing #${id} in index.html`);
});
test('lab section ships hidden and is only revealed by a successful import', () => {
  assert.ok(/<section id="lab"[^>]*\shidden>/.test(html), '#lab must start hidden');
  assert.ok(appSrc.includes(`import('./fsk-lab.js')`), 'lab must import fsk-lab.js lazily');
  assert.ok(appSrc.includes('root.hidden = true'), 'lab must hide again when import fails');
});
test('lab section makes zero external requests', () => {
  const labHtml = html.slice(html.indexOf('id="lab"'), html.indexOf('id="explorer"'));
  assert.equal(labHtml.includes('http://'), false);
  assert.equal(labHtml.includes('https://'), false);
  assert.equal(labHtml.includes('src='), false);
});
test('heatmap and margin strip are keyboard-focusable SVG groups', () => {
  assert.ok(appSrc.includes(`'lab-heat'`) || html.includes('id="lab-heat"'));
  for (const marker of ['tabindex: 0', 'role: \'button\'', 'aria-label']) {
    assert.ok(appSrc.includes(marker), `missing ${marker} wiring`);
  }
});
test('lab styles reuse the shared design tokens, no stray palette', () => {
  for (const cls of ['.lab-heat', '.lab-margin', '.lab-export', '.verdict-chip', '.cell-verified', '.cell-rejected', '.lab-selftest-list']) {
    assert.ok(cssSrc.includes(cls), `missing ${cls} in style.css`);
  }
  const labStart = cssSrc.indexOf('\n.lab{');
  const labEnd = cssSrc.indexOf('\n/* touch targets and print output */');
  const labCss = cssSrc.slice(labStart, labEnd === -1 ? undefined : labEnd);
  for (const m of labCss.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
    const hex = m[0].toLowerCase();
    assert.ok(['#101719', '#182225', '#324348', '#e6eee9', '#a9bbb5', '#c8ec86', '#f2b675', '#75b8ee',
      '#e4ce8b', '#e0705c', '#203035', '#617770', '#31473d', '#34453a', '#3d5542', '#2a4429',
      '#4a3f22', '#f2d98b', '#4a2626', '#f2a08b', '#1d2b2e', '#2a2f31'].includes(hex), `off-palette ${hex} in lab css`);
  }
});
test('lab export bar wires all five audited actions', () => {
  for (const id of ['lab-dl-json', 'lab-dl-csv', 'lab-dl-md', 'lab-copy-link', 'lab-verify', 'lab-selftest']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
    assert.ok(appSrc.includes(`$('${id}')`), `${id} is never wired`);
  }
});
test('every fsk-lab.js export used by app.js actually exists', () => {
  const used = new Set([...appSrc.matchAll(/\bL\.([a-zA-Z_]+)/g)].map(m => m[1]));
  assert.ok(used.size >= 15, `expected 15+ lab exports, saw ${used.size}`);
  for (const name of used) assert.notEqual(L[name], undefined, `fsk-lab.js missing export ${name}`);
});
test('revamp surfaces carry no AI-tool mentions including fsk-lab.js', () => {
  const pat = /\bAI\b|artificial intelligence|chatgpt|claude|copilot|\bllm\b/i;
  for (const [rel, src] of [['fsk-lab.js', labSrc], ['index.html', html]]) {
    assert.equal(pat.test(src), false, `AI mention found in ${rel}`);
  }
});
test('lab markup has no eyebrow or tagline text around its heading', () => {
  const labHtml = html.slice(html.indexOf('id="lab"'), html.indexOf('id="explorer"'));
  const head = labHtml.match(/<div class="wb-head">([\s\S]*?)<\/div>/)[1];
  assert.equal(/<h2>[\s\S]*?<\/h2>\s*<p/.test(head.replace(/<p id="lab-status"[\s\S]*$/, '')), false, 'no tagline paragraph may follow the h2');
});
test('fsk-lab.js carries the same disclosure discipline as the workbench', () => {
  assert.ok(labSrc.includes('not a cryptographic secret'), 'public-id disclosure must stay');
  assert.ok(labSrc.includes('fail-closed') || labSrc.includes('fail closed'), 'fail-closed language must stay');
});

test('recompute evaluates the selected custom channel through runChannel', () => {
  const block = appSrc.slice(appSrc.indexOf('async function recompute()'), appSrc.indexOf("  $('lab-bit')"));
  assert.ok(block.includes("rowSpecs.push(L.labChannelSpec('custom', lab.state))"), 'custom row must be present when selected');
  assert.ok(block.includes("L.runChannel('custom', lab.state)"), 'custom channel must be recomputed');
});

test('recompute selects the active channel result instead of clearing custom output', () => {
  const block = appSrc.slice(appSrc.indexOf('async function recompute()'), appSrc.indexOf("  $('lab-bit')"));
  assert.ok(block.includes('selectChannel(lab.state.channel)'), 'active channel must render after the sweep');
  assert.equal(block.includes("channel === 'custom') renderMargin(null)"), false, 'custom output must not be cleared');
});
