// Minimal CSV reader for the generator's CREDITS.csv (quoted fields, commas
// inside quotes, stray spaces between a closing quote and the comma).
import fs from 'node:fs';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; wasQuoted = true; field = ''; }
    else if (ch === ',') { row.push(wasQuoted ? field : field.trim()); field = ''; wasQuoted = false; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(wasQuoted ? field : field.trim());
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = []; field = ''; wasQuoted = false;
    } else if (!(wasQuoted && ch === ' ')) field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// filename -> { notes, authors[], licenses[], urls[] }
export function loadGeneratorCredits(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const head = rows.shift();
  const idx = (n) => head.indexOf(n);
  const split = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);
  const map = new Map();
  for (const r of rows) {
    map.set(r[idx('filename')], {
      notes: r[idx('notes')] || '',
      authors: split(r[idx('authors')]),
      licenses: split(r[idx('licenses')]),
      urls: split(r[idx('urls')]),
    });
  }
  return map;
}
