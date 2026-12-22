export function displayValue(cell, numeric, language = 'es') {
  if (!cell) return '';
  if (numeric && !cell.values && cell.value.trim() !== '' && Number.isFinite(Number(cell.value))) {
    return new Intl.NumberFormat(language === 'en' ? 'en-US' : 'es-ES', { maximumFractionDigits: 2 }).format(Number(cell.value));
  }
  return cell.value;
}
export function compareCells(a, b, numeric, language = 'es') {
  if (!a || a.value === '') return !b || b.value === '' ? 0 : 1;
  if (!b || b.value === '') return -1;
  if (numeric && !a.values && !b.values && Number.isFinite(Number(a.value)) && Number.isFinite(Number(b.value))) return Number(a.value) - Number(b.value);
  return a.value.localeCompare(b.value, language);
}
export function buildCsv(columns, rows) {
  const quote = value => `"${String(value).replace(/"/g, '""')}"`;
  const lines = [columns.map(c => quote(c.label)).join(',')];
  for (const row of rows) lines.push(columns.map(c => {
    let value = row[c.key]?.value ?? '';
    const isNumber = c.numeric && value.trim() !== '' && Number.isFinite(Number(value));
    if (!isNumber && /^[=+\-@\t\r]/.test(value)) value = `'${value}`;
    return quote(value);
  }).join(','));
  return lines.join('\r\n');
}
