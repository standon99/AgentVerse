import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishFolder } from './publish.mjs';

/** Writes `{ 'a/b.txt': 'text' }` under a new temporary folder and returns that folder. */
function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-test-'));
  write(root, files);
  return root;
}

function write(root, files) {
  for (const [at, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, at)), { recursive: true });
    fs.writeFileSync(path.join(root, at), text);
  }
}

function read(root, relative = '') {
  const found = {};
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const at = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(found, { [`${at}/`]: 'folder' }, read(root, at));
    else found[at] = fs.readFileSync(path.join(root, at), 'utf8');
  }
  return found;
}

const identity = (target) => fs.statSync(target, { bigint: true }).ino;

test('the published folder ends up holding exactly what was built, and the build folder is gone', () => {
  const published = tree({ 'manifest.json': 'old', 'world/town/well.png': 'well', 'world/stale.png': 'stale', 'gone/deep/file.png': 'x' });
  const built = tree({ 'manifest.json': 'new', 'world/town/well.png': 'well', 'audio/birds.ogg': 'birds' });
  const counts = publishFolder(built, published);
  assert.deepEqual(read(published), {
    'audio/': 'folder', 'audio/birds.ogg': 'birds', 'manifest.json': 'new', 'world/': 'folder', 'world/town/': 'folder', 'world/town/well.png': 'well',
  });
  assert.deepEqual(counts, { written: 2, unchanged: 1, removed: 2 });
  assert.equal(fs.existsSync(built), false);
  fs.rmSync(published, { recursive: true });
});

test('folders that are still wanted are kept, not deleted and made again', () => {
  const published = tree({ 'world/town/well.png': 'well', 'manifest.json': 'old' });
  const before = [published, path.join(published, 'world'), path.join(published, 'world/town')].map(identity);
  publishFolder(tree({ 'world/town/well.png': 'changed', 'manifest.json': 'new' }), published);
  const after = [published, path.join(published, 'world'), path.join(published, 'world/town')].map(identity);
  assert.deepEqual(after, before);
  fs.rmSync(published, { recursive: true });
});

test('a file whose bytes did not change is not written again', () => {
  const published = tree({ 'same.png': 'same', 'other.png': 'before' });
  const longAgo = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(path.join(published, 'same.png'), longAgo, longAgo);
  publishFolder(tree({ 'same.png': 'same', 'other.png': 'after!' }), published);
  assert.equal(fs.statSync(path.join(published, 'same.png')).mtime.getTime(), longAgo.getTime());
  assert.equal(fs.readFileSync(path.join(published, 'other.png'), 'utf8'), 'after!');
  fs.rmSync(published, { recursive: true });
});

test('a file that became a folder, and a folder that became a file, are replaced', () => {
  const published = tree({ 'a': 'file', 'b/inner.txt': 'inner' });
  publishFolder(tree({ 'a/inner.txt': 'now a folder', 'b': 'now a file' }), published);
  assert.deepEqual(read(published), { 'a/': 'folder', 'a/inner.txt': 'now a folder', 'b': 'now a file' });
  fs.rmSync(published, { recursive: true });
});

test('the first build is moved into place when nothing is published yet', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-test-'));
  const built = path.join(parent, 'assets.building');
  write(built, { 'manifest.json': 'new', 'world/tile.png': 'tile' });
  const counts = publishFolder(built, path.join(parent, 'assets'));
  assert.deepEqual(read(path.join(parent, 'assets')), { 'manifest.json': 'new', 'world/': 'folder', 'world/tile.png': 'tile' });
  assert.deepEqual(counts, { written: 2, unchanged: 0, removed: 0 });
  assert.equal(fs.existsSync(built), false);
  fs.rmSync(parent, { recursive: true });
});
