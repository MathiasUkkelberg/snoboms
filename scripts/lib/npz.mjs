// Opens data-static/celler.npz (and its fixture twin) for check:privat, without Python. An archive passes only when
// every byte of it is accounted for: the expected members, numbers only, and one 8-character version string.
import { inflateRawSync } from 'node:zlib';

const TALL = { gts: '<u4', hoyde: '<u2', topp: '<u2', region: '<u2', lat: '<f4', lon: '<f4' };

/** The members of a plain zip. Throws on anything numpy doesn't write, including bytes outside the listed members. */
function pakkUt(b) {
  const slutt = b.length - 22;                                   // end record with no comment
  if (slutt < 0 || b.readUInt32LE(slutt) !== 0x06054b50 || b.readUInt16LE(slutt + 20) !== 0) throw new Error('not a plain zip file');
  const antall = b.readUInt16LE(slutt + 10);
  const katalog = b.readUInt32LE(slutt + 16);
  let c = katalog;
  let lest = 0;
  const filer = new Map();
  for (let n = 0; n < antall; n++) {
    if (b.readUInt32LE(c) !== 0x02014b50 || b.readUInt16LE(c + 30) || b.readUInt16LE(c + 32)) throw new Error('unexpected zip directory');
    const metode = b.readUInt16LE(c + 10);
    const pakket = b.readUInt32LE(c + 20);
    const full = b.readUInt32LE(c + 24);
    const navnLengde = b.readUInt16LE(c + 28);
    const hode = b.readUInt32LE(c + 42);
    const navn = b.toString('utf8', c + 46, c + 46 + navnLengde);
    const ekstra = b.readUInt16LE(hode + 28);                    // numpy: one zip64 field of 20 bytes
    if (hode !== lest || b.readUInt32LE(hode) !== 0x04034b50 || b.toString('utf8', hode + 30, hode + 30 + b.readUInt16LE(hode + 26)) !== navn ||
      (ekstra !== 0 && (ekstra !== 20 || b.readUInt16LE(hode + 30 + navnLengde) !== 1))) throw new Error(`unexpected bytes at member ${navn}`);
    const start = hode + 30 + navnLengde + ekstra;
    const raa = b.subarray(start, start + pakket);
    if (metode !== 0 && metode !== 8) throw new Error(`${navn}: unknown compression`);
    let innhold = raa;
    if (metode === 8) {
      const u = inflateRawSync(raa, { info: true });
      if (u.engine.bytesWritten !== pakket) throw new Error(`${navn}: bytes after the compressed data`);
      innhold = u.buffer;
    }
    if (innhold.length !== full || filer.has(navn)) throw new Error(`${navn}: wrong length or listed twice`);
    filer.set(navn, innhold);
    lest = start + pakket;
    c += 46 + navnLengde;
  }
  if (lest !== katalog || c !== slutt) throw new Error('bytes that no member accounts for');
  return filer;
}

function npy(navn, b) {
  if (b.toString('latin1', 0, 8) !== '\x93NUMPY\x01\x00') throw new Error(`${navn}: not a numpy array`);
  const start = 10 + b.readUInt16LE(8);
  const m = /^\{'descr': '([<>|=]?\w\d+)', 'fortran_order': False, 'shape': \((\d*),?\), \} *\n$/.exec(b.toString('latin1', 10, start));
  if (!m) throw new Error(`${navn}: unexpected array header`);
  return { type: m[1], form: m[2] === '' ? null : Number(m[2]), data: b.subarray(start) };
}

/** Why this file is not the terrain cells it claims to be. Empty list = it holds numbers and a version, nothing else. */
export function sjekkCellerNpz(bytes) {
  try {
    const filer = pakkUt(bytes);
    const ventet = ['versjon', ...Object.keys(TALL)].map((n) => `${n}.npy`);
    const navn = [...filer.keys()];
    if (navn.length !== ventet.length || ventet.some((n) => !filer.has(n))) return [`members are ${navn.join(', ')}, expected ${ventet.join(', ')}`];
    const v = npy('versjon', filer.get('versjon.npy'));
    const tekst = [...Array(8).keys()].map((i) => (v.data.length === 32 ? String.fromCodePoint(v.data.readUInt32LE(4 * i) & 0x10ffff) : '')).join('');
    if (v.type !== '<U8' || v.form !== null || !/^[0-9a-f]{8}$/.test(tekst)) return ['versjon is not 8 hex characters'];
    let antall = null;
    for (const [n, type] of Object.entries(TALL)) {
      const a = npy(n, filer.get(`${n}.npy`));
      antall ??= a.form;
      if (a.type !== type) return [`${n}: type ${a.type}, expected ${type}`];
      if (a.form === null || a.form !== antall || a.data.length !== antall * Number(type.slice(-1))) return [`${n}: wrong length`];
    }
    return [];
  } catch (e) {
    return [e.message];
  }
}
