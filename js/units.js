// Length parsing/formatting for boat lofting work.
//
// The canonical internal unit is DECIMAL INCHES. Everything the app stores,
// intersects and scales is inches; conversion happens only at the edges.
//
// The traditional notation on a table of offsets is feet-inches-eighths:
//   "1-9-2"  = 1 ft  9 in  2/8 in   = 21.25 in
//   "0-2-3"  = 0 ft  2 in  3/8 in   =  2.375 in
// A trailing "+" or "-" nudges by a sixteenth, which is how draftsmen record
// a measurement that falls between two eighths:
//   "1-9-2+" = 21.3125 in      "1-9-2-" = 21.1875 in

export const MM_PER_INCH = 25.4;

const UNIT_TO_INCH = {
  in: 1, inch: 1, inches: 1, '"': 1, '″': 1,
  ft: 12, foot: 12, feet: 12, "'": 12, '′': 12,
  mm: 1 / MM_PER_INCH,
  cm: 10 / MM_PER_INCH,
  m: 1000 / MM_PER_INCH,
};

// "1-9-2", "1-9-2+", with optional leading sign.
const RE_FIE = /^([+-])?(\d+)\s*-\s*(\d+)\s*-\s*(\d+(?:\.\d+)?)\s*([+-])?$/;
// "1' 9 1/4""  /  "9 1/4""  /  "1'"  /  "1'9""
const RE_FT_IN = /^([+-])?(?:(\d+(?:\.\d+)?)\s*(?:'|′|ft|feet|foot))?\s*(?:(\d+(?:\.\d+)?)?\s*(?:(\d+)\s*\/\s*(\d+))?\s*(?:"|″|in|inch|inches)?)?$/;
// "450mm", "12.5 in", "3"
const RE_NUM_UNIT = /^([+-]?\d+(?:\.\d+)?)\s*(in|inch|inches|"|″|ft|foot|feet|'|′|mm|cm|m)?$/i;

/**
 * Parse a length written in any of the notations above.
 * @param {string|number} text
 * @param {string} [defaultUnit='in'] unit assumed for a bare number
 * @returns {number} inches, or NaN if unparseable
 */
export function parseLength(text, defaultUnit = 'in') {
  if (typeof text === 'number') return Number.isFinite(text) ? text * (UNIT_TO_INCH[defaultUnit] ?? 1) : NaN;
  if (text == null) return NaN;
  const s = String(text).trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return NaN;

  const fie = s.match(RE_FIE);
  if (fie) {
    const [, sign, ft, inch, eighths, nudge] = fie;
    let v = Number(ft) * 12 + Number(inch) + Number(eighths) / 8;
    if (nudge === '+') v += 1 / 16;
    else if (nudge === '-') v -= 1 / 16;
    return sign === '-' ? -v : v;
  }

  const nu = s.match(RE_NUM_UNIT);
  if (nu) {
    const unit = (nu[2] || defaultUnit).toLowerCase();
    const mult = UNIT_TO_INCH[unit];
    if (mult === undefined) return NaN;
    return Number(nu[1]) * mult;
  }

  // Feet/inches with a vulgar fraction. Guard against the all-optional regex
  // matching an empty-ish string and yielding 0.
  const fi = s.match(RE_FT_IN);
  if (fi && (fi[2] || fi[3] || fi[4])) {
    const [, sign, ft, inch, num, den] = fi;
    let v = (ft ? Number(ft) * 12 : 0) + (inch ? Number(inch) : 0);
    if (num && den && Number(den) !== 0) v += Number(num) / Number(den);
    return sign === '-' ? -v : v;
  }

  return NaN;
}

/**
 * Feet-inches-eighths, the notation a table of offsets is normally read in.
 * @param {number} inches
 * @param {boolean} [sixteenths=false] allow a trailing +/- for odd sixteenths
 */
export function formatFIE(inches, sixteenths = false) {
  if (!Number.isFinite(inches)) return '';
  const sign = inches < 0 ? '-' : '';
  const step = sixteenths ? 16 : 8;
  let ticks = Math.round(Math.abs(inches) * step);   // in 1/8 or 1/16 inch
  let nudge = '';
  if (sixteenths) {
    if (ticks % 2 !== 0) nudge = '+';                // sits a sixteenth above the eighth below
    ticks = Math.floor(ticks / 2);
  }
  let eighths = ticks % 8;
  let totalIn = (ticks - eighths) / 8;
  const inch = totalIn % 12;
  const ft = (totalIn - inch) / 12;
  return `${sign}${ft}-${inch}-${eighths}${nudge}`;
}

/** Decimal inches, e.g. 21.25 -> "21.250". */
export function formatInches(inches, dp = 3) {
  return Number.isFinite(inches) ? inches.toFixed(dp) : '';
}

/** Architectural feet & inches, e.g. 21.25 -> `1' 9 1/4"`. */
export function formatFeetInches(inches, denom = 16) {
  if (!Number.isFinite(inches)) return '';
  const sign = inches < 0 ? '-' : '';
  const ticks = Math.round(Math.abs(inches) * denom);
  let whole = Math.floor(ticks / denom);
  let num = ticks % denom;
  let den = denom;
  while (num !== 0 && num % 2 === 0 && den % 2 === 0) { num /= 2; den /= 2; }
  const ft = Math.floor(whole / 12);
  const inch = whole % 12;
  const frac = num ? ` ${num}/${den}` : '';
  if (ft && (inch || num)) return `${sign}${ft}' ${inch}${frac}"`;
  if (ft) return `${sign}${ft}'`;
  return `${sign}${inch}${frac}"`;
}

export function formatMM(inches, dp = 1) {
  return Number.isFinite(inches) ? (inches * MM_PER_INCH).toFixed(dp) : '';
}

export const UNIT_MODES = [
  { id: 'fie', label: 'Feet-inches-eighths', hint: '1-9-2' },
  { id: 'fie16', label: 'F-I-E + sixteenths', hint: '1-9-2+' },
  { id: 'in', label: 'Decimal inches', hint: '21.250' },
  { id: 'ftin', label: 'Feet & inches', hint: `1' 9 1/4"` },
  { id: 'mm', label: 'Millimetres', hint: '539.8' },
];

/** Format inches according to a UNIT_MODES id. */
export function formatLength(inches, mode = 'fie') {
  switch (mode) {
    case 'fie': return formatFIE(inches, false);
    case 'fie16': return formatFIE(inches, true);
    case 'in': return formatInches(inches, 3);
    case 'ftin': return formatFeetInches(inches);
    case 'mm': return formatMM(inches, 1);
    default: return formatInches(inches, 3);
  }
}

/**
 * Expand a bay-spacing chain into cumulative station positions.
 * Accepts "2-0-0, 1-8-0 x6, 1-7-0, 0-9-0" (a "xN" suffix repeats a bay).
 * @returns {{positions:number[], errors:string[]}} positions start at 0
 */
export function parseSpacingChain(text) {
  const positions = [0];
  const errors = [];
  const parts = String(text || '').split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const m = part.match(/^(.*?)(?:\s*[x*×]\s*(\d+))?$/i);
    const body = (m && m[1] ? m[1] : part).trim();
    const count = m && m[2] ? Number(m[2]) : 1;
    const bay = parseLength(body);
    if (!Number.isFinite(bay)) { errors.push(`Could not read bay "${part}"`); continue; }
    for (let i = 0; i < count; i++) positions.push(positions[positions.length - 1] + bay);
  }
  return { positions, errors };
}

// Vulgar fractions spelled out, so "3½" and "3" never make the same name.
const FRACTION_WORDS = { '½': 'half', '¼': 'quarter', '¾': 'three-quarters', '⅛': 'eighth',
                         '⅜': 'three-eighths', '⅝': 'five-eighths', '⅞': 'seven-eighths' };

/**
 * A name safe for a part id or a file name: lower case, runs of anything else
 * one hyphen. Station 3½ is "3-half", not "3" - the two must not collide.
 */
export function slug(s) {
  return String(s ?? '').replace(/[½¼¾⅛⅜⅝⅞]/g, (c) => `-${FRACTION_WORDS[c]}`)
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
}
