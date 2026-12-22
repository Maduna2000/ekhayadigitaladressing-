/**
 * Normalise a phone number to E.164. Eswatini is the default country:
 * "7612 3456", "76123456", "268 7612 3456" and "+268 7612 3456" all become "+26876123456".
 * Returns null when the input cannot be a valid number.
 */
export function normalizePhone(input: string): string | null {
  let s = input.trim().replace(/[\s().-]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (/^[0-9]{8}$/.test(s)) s = "+268" + s;
  else if (/^268[0-9]{8}$/.test(s)) s = "+" + s;
  if (!/^\+[1-9][0-9]{7,14}$/.test(s)) return null;
  // Eswatini numbers are +268 followed by exactly 8 digits.
  if (s.startsWith("+268") && s.length !== 12) return null;
  return s;
}

export const phoneLast4 = (e164: string) => e164.slice(-4);
