// Official conversion is applicable only to an authenticated old public PK, never a bare GIS serial.
export function convertPublicRegistryPk(oldPk, classificationCodes, ledgerKind) {
  if (typeof oldPk !== 'string') return null;
  const match = /^(\d{5})-(\d{1,22})$/.exec(oldPk);
  if (!match) return null;
  const [, region, serial] = match;
  if (serial.length === 22) return serial;
  const code = classificationCodes?.[region];
  if (typeof code !== 'string' || !/^\d{4}$/.test(code) || !['0','1'].includes(ledgerKind)) return null;
  return code + ledgerKind + serial;
}
