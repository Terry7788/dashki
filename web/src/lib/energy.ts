// Kilojoules beside calories: Add food and Quick add share these.

// Canonical food-labelling conversion factor. Some labels round to 4.2,
// but 4.184 is what AU/EU labelling regulations specify and the round-trip
// of typical serving values is rounding-stable enough at integer kJ.
export const KJ_PER_KCAL = 4.184;

export function kcalToKjStr(kcalStr: string): string {
  if (!kcalStr || !kcalStr.trim()) return '';
  const n = Number(kcalStr);
  if (!Number.isFinite(n) || n < 0) return '';
  return String(Math.round(n * KJ_PER_KCAL));
}

export function kjToKcalStr(kjStr: string): string {
  if (!kjStr || !kjStr.trim()) return '';
  const n = Number(kjStr);
  if (!Number.isFinite(n) || n < 0) return '';
  // 1-decimal precision — same precision as Protein/Carbs/Fat. Keeps the
  // round-trip from kcal → kJ → kcal within ±0.5 kcal for typical serving
  // sizes, which is well below the noise floor of food labelling itself.
  return String(Math.round((n / KJ_PER_KCAL) * 10) / 10);
}
