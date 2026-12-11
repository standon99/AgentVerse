import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readMapData } from '@agentverse/sim';

const folder = fileURLToPath(new URL('../../../../base-maps/', import.meta.url));

describe('the base maps folder', () => {
  it('indexes every map file with valid details and portable map data', () => {
    const index = JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')) as Record<string, unknown>[];
    const ids = new Set<string>();
    const files = new Set<string>();
    for (const { id, name, file, description } of index) {
      expect(typeof id).toBe('string');
      expect(id).toMatch(/^[a-z0-9-]+$/);
      expect(ids.has(id as string)).toBe(false);
      ids.add(id as string);
      expect(typeof name).toBe('string');
      expect((name as string).trim().length).toBeGreaterThan(0);
      expect((name as string).length).toBeLessThanOrEqual(120);
      expect(typeof description).toBe('string');
      expect(typeof file).toBe('string');
      expect(file).toMatch(/^[^/\\]+\.agentverse-map\.json$/);
      files.add(file as string);
      readMapData(JSON.parse(readFileSync(join(folder, file as string), 'utf8')));
    }
    const onDisk = readdirSync(folder).filter((file) => file !== 'README.md' && file !== 'index.json');
    expect([...files].sort()).toEqual(onDisk.sort());
  });
});
