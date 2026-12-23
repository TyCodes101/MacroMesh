export function normalizeBarcode(value: string | null | undefined) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 14 ? digits : null;
}

/** The last digit of every UPC and EAN is computed from the others, so a mistyped digit almost always shows. */
export function hasValidCheckDigit(digits: string) {
  const sum = [...digits].reverse().slice(1).reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

/** Small packages print a UPC-E: the 12-digit UPC with its run of zeros squeezed out. */
function expandUpcE(digits: string) {
  if (!/^[01]\d{7}$/.test(digits)) return null;
  const [system, a, b, c, d, e, last, check] = digits;
  const body = Number(last) <= 2
    ? `${a}${b}${last}0000${c}${d}${e}`
    : last === '3'
      ? `${a}${b}${c}00000${d}${e}`
      : last === '4'
        ? `${a}${b}${c}${d}00000${e}`
        : `${a}${b}${c}${d}${e}0000${last}`;
  const upc = `${system}${body}${check}`;
  return hasValidCheckDigit(upc) ? upc : null;
}

/**
 * One spelling per product. The iPhone camera reports a 12-digit UPC as 13 digits with a zero in front,
 * and a UPC-E as 8 digits, while food databases mostly file both under the 12-digit UPC.
 */
export function canonicalBarcode(value: string | null | undefined) {
  const digits = normalizeBarcode(value);
  if (!digits) return null;
  if (digits.length === 8) {
    // EAN-8 numbers starting with 0 are for a store's own use, so on a package that shape is a UPC-E.
    const expanded = digits.startsWith('0') || !hasValidCheckDigit(digits) ? expandUpcE(digits) : null;
    return expanded ?? digits;
  }
  return digits.length > 12 ? digits.replace(/^0{1,2}(?=\d{12}$)/, '').replace(/^0(?=\d{13}$)/, '') : digits;
}

export function sameBarcode(left: string | null | undefined, right: string | null | undefined) {
  const key = canonicalBarcode(left)?.padStart(14, '0');
  return Boolean(key) && key === canonicalBarcode(right)?.padStart(14, '0');
}

/** Every way the same number may have been stored: with 0, 1 or 2 leading zeros, with none, and as typed. */
export function barcodeSpellings(value: string | null | undefined) {
  const canonical = canonicalBarcode(value);
  if (!canonical) return [];
  return [...new Set([
    canonical,
    canonical.padStart(13, '0'),
    canonical.padStart(14, '0'),
    canonical.replace(/^0+/, ''),
    normalizeBarcode(value)!,
  ])];
}
