export function historyFor(turns) {
  return turns.filter(turn => turn.answer).slice(-8)
    .map(({ text, answer }) => ({ text, plan: answer.plan }));
}

export function resultColumns(keys, rows) {
  return keys.map(key => {
    const cells = rows.map(row => row[key]).filter(Boolean);
    const numeric = cells.length > 0 && cells.every(cell =>
      /^http:\/\/www\.w3\.org\/2001\/XMLSchema#(?:integer|int|long|float|double|decimal|nonNegativeInteger)$/.test(cell.datatype));
    return { key, label: key.replaceAll('_', ' '), numeric };
  });
}
