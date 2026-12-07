import { expect, it } from 'vitest';
import { localPresetAddress } from './settings-panel.js';

it.each([
  ['ollama', 'http://localhost:11434/v1'],
  ['llamaCpp', 'http://localhost:8080/v1'],
  ['lmStudio', 'http://localhost:1234/v1'],
  ['other', 'http://machine:8000/custom'],
])('uses the expected address for %s', (preset, address) => {
  expect(localPresetAddress(preset, 'http://machine:8000/custom')).toBe(address);
});
