// A small DXF writer, and a store-only ZIP writer to bundle the results.
//
// DXF R12 (AC1009) with POLYLINE/VERTEX rather than a newer flavour with
// LWPOLYLINE: R12 is the most widely readable DXF there is, and CAM software is
// exactly where you meet the strictest parsers. Fusion, Rhino, LibreCAD,
// Carbide Create and the usual CNC toolchains all take it without complaint.

const g = (code, value) => `${code}\n${value}\n`;
const num = (v) => (Math.abs(v) < 1e-10 ? 0 : Number(v.toFixed(6)));

/** DXF unit codes for $INSUNITS. */
const INSUNITS = { in: 1, ft: 2, mm: 4, cm: 5, m: 6 };

/**
 * @param {Array} entities  from polyline()/line()/text() below
 * @param {{units?:string, layers?:string[]}} opts
 */
export function dxfDocument(entities, opts = {}) {
  const units = opts.units || 'in';
  const layers = opts.layers || [...new Set(entities.map((e) => e.layer))];

  let s = '';
  s += g(0, 'SECTION') + g(2, 'HEADER');
  s += g(9, '$ACADVER') + g(1, 'AC1009');
  s += g(9, '$INSUNITS') + g(70, INSUNITS[units] ?? 1);
  s += g(0, 'ENDSEC');

  // A LAYER table, so importers that create one sketch per layer can do so -
  // that is how each station ends up as its own sketch in Fusion.
  s += g(0, 'SECTION') + g(2, 'TABLES');
  s += g(0, 'TABLE') + g(2, 'LAYER') + g(70, layers.length);
  for (const name of layers) {
    s += g(0, 'LAYER') + g(2, name) + g(70, 0) + g(62, 7) + g(6, 'CONTINUOUS');
  }
  s += g(0, 'ENDTAB') + g(0, 'ENDSEC');

  s += g(0, 'SECTION') + g(2, 'ENTITIES');
  for (const e of entities) s += entity(e);
  s += g(0, 'ENDSEC') + g(0, 'EOF');
  return s;
}

function entity(e) {
  if (e.type === 'polyline') {
    const is3d = e.points.some((p) => p.z != null && p.z !== 0) && e.threeD;
    let s = g(0, 'POLYLINE') + g(8, e.layer) + g(66, 1)
          + g(70, (e.closed ? 1 : 0) | (is3d ? 8 : 0));
    for (const p of e.points) {
      s += g(0, 'VERTEX') + g(8, e.layer)
         + g(10, num(p.x)) + g(20, num(p.y)) + g(30, num(p.z || 0));
      if (is3d) s += g(70, 32);            // 3D polyline vertex
    }
    return s + g(0, 'SEQEND') + g(8, e.layer);
  }
  if (e.type === 'line') {
    return g(0, 'LINE') + g(8, e.layer)
      + g(10, num(e.a.x)) + g(20, num(e.a.y)) + g(30, num(e.a.z || 0))
      + g(11, num(e.b.x)) + g(21, num(e.b.y)) + g(31, num(e.b.z || 0));
  }
  if (e.type === 'text') {
    return g(0, 'TEXT') + g(8, e.layer)
      + g(10, num(e.at.x)) + g(20, num(e.at.y)) + g(30, 0)
      + g(40, num(e.height)) + g(1, ascii(e.text));
  }
  return '';
}

/**
 * Fold text down to plain ASCII.
 *
 * R12 DXF predates Unicode: the file is read a byte at a time, so a UTF-8
 * em-dash arrives in the CAD package as mojibake. Better to spell the
 * characters out than to ship labels nobody can read.
 */
export function ascii(str) {
  return String(str)
    .replace(/[\u2010-\u2015]/g, '-')       // hyphens and dashes
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2033|\u2032/g, '"')          // prime marks used for inches
    .replace(/\u00d7/g, 'x')
    .replace(/\u00b0/g, ' deg')
    .replace(/\u2264/g, '<=').replace(/\u2265/g, '>=')
    .replace(/[^\x20-\x7e]/g, '');           // anything left over
}

export const polyline = (points, layer = '0', { closed = false, threeD = false } = {}) =>
  ({ type: 'polyline', points, layer, closed, threeD });
export const line = (a, b, layer = '0') => ({ type: 'line', a, b, layer });
export const text = (str, at, height, layer = 'LABELS') =>
  ({ type: 'text', text: str, at, height, layer });

// ─── ZIP (stored, no compression) ──────────────────────────────────────────
// A CAD export is a set of files - one per station, plus a nested sheet and a
// readme. Bundling them beats a dozen separate downloads, and store-only keeps
// this to a few dozen lines with no dependency.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {Array<{name:string, text:string}>} files
 * @returns {Blob} a .zip
 */
export function zipStore(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;

  const u16 = (v) => [v & 0xff, (v >> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    // Most entries are text we generated; a file the app rendered (a PNG of the
    // plan, say) arrives as bytes and must not be run through the encoder.
    const data = f.bytes ? new Uint8Array(f.bytes) : enc.encode(f.text);
    const crc = crc32(data);

    const local = [
      ...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0),                       // no meaningful mod time
      ...u32(crc), ...u32(data.length), ...u32(data.length),
      ...u16(nameBytes.length), ...u16(0),
    ];
    chunks.push(new Uint8Array(local), nameBytes, data);

    central.push([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0),
      ...u32(crc), ...u32(data.length), ...u32(data.length),
      ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(0), ...u32(offset),
    ].concat([...nameBytes]));

    offset += local.length + nameBytes.length + data.length;
  }

  const dir = central.flat();
  const eocd = [
    ...u32(0x06054b50), ...u16(0), ...u16(0),
    ...u16(files.length), ...u16(files.length),
    ...u32(dir.length), ...u32(offset), ...u16(0),
  ];
  return new Blob([...chunks, new Uint8Array(dir), new Uint8Array(eocd)],
                  { type: 'application/zip' });
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
