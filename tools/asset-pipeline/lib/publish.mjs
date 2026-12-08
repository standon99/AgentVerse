// Put a finished build in place of the published folder without ever deleting that folder.
//
// The folder is watched while a dev server runs (it is Vite's public folder). Deleting a watched
// folder and renaming another over it leaves Windows file watchers firing without end, which kept
// an idle dev server at a quarter of the machine. So the published folder and every sub-folder
// that is still wanted stay where they are: only files whose bytes changed are written, and only
// what the build no longer produces is removed.
import fs from 'node:fs';
import path from 'node:path';

/** Every entry under `root` as a path relative to it, folders before their contents. */
function listTree(root, relative = '') {
  const entries = [];
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const at = path.join(relative, entry.name);
    entries.push({ at, folder: entry.isDirectory() });
    if (entry.isDirectory()) entries.push(...listTree(root, at));
  }
  return entries;
}

function sameBytes(first, second) {
  if (fs.statSync(first).size !== fs.statSync(second).size) return false;
  return fs.readFileSync(first).equals(fs.readFileSync(second));
}

function kindOf(target) {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  return stat === undefined ? 'missing' : stat.isDirectory() ? 'folder' : 'file';
}

/**
 * Makes `published` hold exactly what `built` holds, then removes `built`.
 * Returns how many files were written, left alone and removed.
 */
export function publishFolder(built, published) {
  const counts = { written: 0, unchanged: 0, removed: 0 };
  if (kindOf(published) !== 'folder') {
    fs.rmSync(published, { force: true });
    fs.renameSync(built, published);
    counts.written = listTree(published).filter((entry) => !entry.folder).length;
    return counts;
  }

  const wanted = new Set();
  for (const { at, folder } of listTree(built)) {
    wanted.add(at);
    const target = path.join(published, at);
    const existing = kindOf(target);
    if (folder) {
      if (existing === 'file') fs.rmSync(target);
      if (existing !== 'folder') fs.mkdirSync(target);
      continue;
    }
    if (existing === 'folder') fs.rmSync(target, { recursive: true });
    if (existing === 'file' && sameBytes(path.join(built, at), target)) {
      counts.unchanged += 1;
      continue;
    }
    fs.copyFileSync(path.join(built, at), target);
    counts.written += 1;
  }

  // Deepest first, so a folder is empty by the time it is removed.
  for (const { at, folder } of listTree(published).reverse()) {
    if (wanted.has(at)) continue;
    const target = path.join(published, at);
    if (kindOf(target) === 'missing') continue;
    if (folder) fs.rmSync(target, { recursive: true });
    else {
      fs.rmSync(target);
      counts.removed += 1;
    }
  }

  fs.rmSync(built, { recursive: true, force: true });
  return counts;
}
