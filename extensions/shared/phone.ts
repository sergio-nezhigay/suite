// Ukrainian phone rule shared by the extensions. Same rule and test cases as
// ../automations-wrangler/src/lib/phone.ts and ../kde-phone-dialer/kde-dialer-extension/phone.js: keep them in step.
// "+380 67 123 45 67", "380671234567", "80671234567", "0671234567", "(067) 123-45-67", "671234567"
// → "380671234567"; anything else (foreign, too short, junk) → null
export function normalisePhone(raw: string | null | undefined): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  let full = d;
  if (d.length === 9) full = `380${d}`;
  else if (d.length === 10 && d.startsWith('0')) full = `38${d}`;
  else if (d.length === 11 && d.startsWith('80')) full = `3${d}`;
  return /^380[1-9]\d{8}$/.test(full) ? full : null;
}
