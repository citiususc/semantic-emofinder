export function translate(messages, language, key, values = {}) {
  const dictionary = messages[language] || messages.en;
  let value = dictionary[key];
  if (value === undefined) {
    const sourceKey = Object.keys(messages.en).find(k => messages.en[k] === key || messages.es[k] === key);
    value = sourceKey ? dictionary[sourceKey] : key;
  }
  return value.replace(/\{(\w+)\}/g, (match, name) => values[name] === undefined ? match : String(values[name]));
}

export function translateMessage(messages, language, message) {
  return message.split('\n').map(part => translate(messages, language, part.replace(/^Value error, /, ''))).join(' ');
}

export function localizeColumn(column, t) {
  const localized = { ...column };
  const term = label => t(`term.${label}`) === `term.${label}` ? label : t(`term.${label}`);
  if (column.characteristicLabel) localized.characteristicLabel = term(column.characteristicLabel);
  if (column.metricLabel) localized.metricLabel = term(column.metricLabel);
  if (column.resourceLabel) localized.resourceLabel = t(['Dataset URI', 'URI base'].includes(column.resourceLabel) ? 'column.baseUri' : 'column.annotationUri');
  if (column.characteristicLabel || column.resourceLabel) {
    localized.label = [localized.baseLabel, localized.characteristicLabel, localized.metricLabel, localized.resourceLabel].filter(Boolean).join(' · ');
  } else if (['word', 'palabra'].includes(column.key)) localized.label = t('common.word');
  else if (column.key === 'base') localized.label = t('common.base');
  return localized;
}

export function translateWidgetText(text, t) {
  const summary = text.match(/^(\d+) (?:results? in|resultados? en) ([\d.,]+) (?:seconds?|segundos?)$/);
  if (summary) return t(summary[1] === '1' ? 'widget.results_one' : 'widget.results', { count: summary[1], seconds: summary[2] });
  const info = text.match(/^(?:Showing|Mostrando) ([\d,]+) (?:to|a) ([\d,]+) (?:of|de) ([\d,]+) (?:entries|registros)$/);
  if (info) return t('widget.dtInfo').replace('_START_', info[1]).replace('_END_', info[2]).replace('_TOTAL_', info[3]);
  const response = text.match(/^(?:Response in|Respuesta en) ([\d.,]+) (?:seconds?|segundos?)$/);
  if (response) return t('widget.responseTime', { seconds: response[1] });
  const count = text.match(/^(\d+) (?:results?|resultados?)$/);
  if (count) return t(count[1] === '1' ? 'widget.resultCount_one' : 'widget.resultCount', { count: count[1] });
  return t(text);
}
