// Write assets/CREDITS.md grouped by author, from the manifest's per-file credits.
import fs from 'node:fs';

export function writeCredits(manifest, out) {
  const byAuthor = new Map();
  for (const [file, f] of Object.entries(manifest.files)) {
    for (const c of f.credits) {
      for (const a of c.authors) {
        // the sources spell some names in different case ("bluecarrot16", "BlueCarrot16"): group case-insensitively
        const key = a.toLowerCase();
        if (!byAuthor.has(key)) byAuthor.set(key, { name: a, spellings: new Set(), files: new Set(), licences: new Set(), urls: new Set() });
        const e = byAuthor.get(key);
        e.spellings.add(a);
        e.files.add(file);
        c.usedUnder.forEach((l) => e.licences.add(l));
        c.urls.forEach((u) => e.urls.add(u));
      }
    }
  }
  const L = [];
  L.push('# Credits', '');
  L.push('Third-party images and sounds in this folder are used under CC0, OGA-BY or CC-BY. The manifest identifies original project art.');
  L.push('The art and sounds are not covered by the project\'s code licence. Per-file details (every source file, all licence options offered,');
  L.push('the option used, URLs, notes) are in `manifest.json` under `files`.', '');
  L.push('Sources:', '');
  L.push(`- ${manifest.sources.generator.name}: ${manifest.sources.generator.url}`);
  L.push(`- ${manifest.sources.revised.name}: ${manifest.sources.revised.url}. Its top-level Credits.txt states "This pack is licensed OGA-BY 3.0"; per-asset entries name the artists.`, '');
  L.push('Licence texts: OGA-BY 3.0 https://static.opengameart.org/OGA-BY-3.0.txt, CC-BY 3.0 https://creativecommons.org/licenses/by/3.0/,');
  L.push('CC-BY 4.0 https://creativecommons.org/licenses/by/4.0/, CC0 https://creativecommons.org/publicdomain/zero/1.0/', '');
  L.push('Modifications: character sheets were re-packed (animations cut and rearranged into one sheet per layer);');
  L.push('world sprites were cropped from their sheets; the east-west bridge was split into back and front layers. Colours are unchanged in the files;');
  L.push('the game recolours at run time with the palettes in the manifest.', '');
  const projectProps = Object.entries(manifest.props).filter(([, prop]) => prop.origin === 'project');
  if (projectProps.length) L.push(`Project props: ${projectProps.map(([id]) => '`' + id + '`').join(', ')}. See their per-file credits in the manifest.`, '');
  L.push(...soundCredits(manifest.files));
  L.push('## By author', '');
  const authors = [...byAuthor.keys()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  for (const a of authors) {
    const e = byAuthor.get(a);
    L.push(`### ${e.name}`, '');
    if (e.spellings.size > 1) L.push(`- Also credited as: ${[...e.spellings].filter((s) => s !== e.name).join(', ')}`);
    L.push(`- Licence(s) used: ${[...e.licences].sort().join(', ')}`);
    L.push(`- Sources: ${[...e.urls].sort().join(' ')}`);
    const groups = new Map();
    for (const f of [...e.files].sort()) {
      const g = manifest.files[f].part || f.split('/').slice(0, 2).join('/');
      if (!groups.has(g)) groups.set(g, 0);
      groups.set(g, groups.get(g) + 1);
    }
    L.push(`- Work used in: ${[...groups.keys()].join(', ')}`, '');
  }
  fs.writeFileSync(out, L.join('\n'));
}

const LICENCE_URLS = {
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY 3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC-BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
};

/** One attribution per recording: title, author, source, licence and the changes made, with the files cut from it. */
export function soundCredits(files) {
  const byWork = new Map();
  for (const [file, f] of Object.entries(files)) {
    if (f.kind !== 'audio') continue;
    for (const c of f.credits) {
      const key = `${c.title}\u0000${c.authors.join(', ')}`;
      if (!byWork.has(key)) byWork.set(key, { credit: c, files: [] });
      byWork.get(key).files.push(file);
    }
  }
  if (!byWork.size) return [];
  const L = ['## Sounds', ''];
  for (const { credit: c, files: used } of byWork.values()) {
    const licences = c.usedUnder.map((l) => (LICENCE_URLS[l] ? `${l} (${LICENCE_URLS[l]})` : l)).join(', ');
    L.push(`- ${used.map((f) => '`' + f + '`').join(', ')}: "${c.title}" by ${c.authors.join(', ')}, ${c.urls.join(' ')}, licensed under ${licences}. Changes: ${c.notes}.`);
  }
  L.push('');
  return L;
}
