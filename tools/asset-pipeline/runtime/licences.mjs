// Licences an asset may ship under in this project: attribution-only or public domain.
// Share-alike (CC-BY-SA, OGA-SA) and GPL are not allowed, even as one option of several.
// "CC-BY" without a version is kept as the source wrote it.
export const ALLOWED_LICENCES = [
  'CC0',
  'OGA-BY 3.0',
  'OGA-BY 3.0+',
  'OGA-BY 4.0',
  'CC-BY',
  'CC-BY 3.0',
  'CC-BY 3.0+',
  'CC-BY 4.0',
  'CC-BY 4.0+',
];

// Map the spellings found in the sources onto the list above; null if not allowed.
export function normaliseLicence(l) {
  const s = String(l).trim().toUpperCase().replace(/\s+/g, ' ');
  if (s.includes('SA') || s.includes('GPL')) return null;
  if (s === 'CC0' || s.startsWith('CC0 ')) return 'CC0';
  const m = s.match(/^(OGA-BY|CC-BY)(?:[- ](\d\.\d)(\+)?)?$/);
  if (!m) return null;
  const out = m[2] ? `${m[1]} ${m[2]}${m[3] || ''}` : m[1];
  return ALLOWED_LICENCES.includes(out) ? out : null;
}
