import { expect, it } from 'vitest';
import { renderStatus, type StatusContent, type StatusParts, type StatusTarget } from './editor-status.js';

/** An element that has only what the status update may use: any other call on it fails the test. */
function fake(): StatusTarget & { readonly classes: Set<string> } {
  const classes = new Set<string>();
  return {
    textContent: '',
    title: '',
    classes,
    classList: { toggle: (name, force) => { const on = force ?? !classes.has(name); if (on) classes.add(name); else classes.delete(name); return on; } },
  };
}

function parts() {
  const all = { status: fake(), statusText: fake(), advice: fake(), adviceText: fake() };
  return { all, view: all as StatusParts };
}

const SAYINGS: readonly StatusContent[] = [
  { status: 'A hut, 2 by 2.', advice: undefined, tone: 'normal' },
  { status: 'A hut needs clear ground in front of its door, and this spot has a tree there.', advice: ['A hut is better beside a road.', 'Water is far.'], tone: 'refusal' },
  { status: '', advice: [], tone: 'normal' },
];

it('shows the words, the advice and the tone', () => {
  const { all, view } = parts();
  renderStatus(view, SAYINGS[1]!);
  expect(all.statusText.textContent).toBe(SAYINGS[1]!.status);
  expect(all.adviceText.textContent).toBe('A hut is better beside a road. (and 1 more)');
  expect(all.advice.title).toBe('A hut is better beside a road. Water is far.');
  expect(all.status.title).toBe(`${SAYINGS[1]!.status} A hut is better beside a road. Water is far.`);
  expect(all.status.classes.has('refusal')).toBe(true);
  expect(all.advice.classes.has('is-empty')).toBe(false);
});

it('changes only text, title and class names, and adds or removes no element, whatever it says', () => {
  const { all, view } = parts();
  const before = Object.fromEntries(Object.entries(all).map(([name, target]) => [name, Object.keys(target).sort()]));
  for (const content of [...SAYINGS, ...SAYINGS.toReversed()]) renderStatus(view, content);
  // The same fields on the same four objects: nothing was added, replaced, shown or hidden through another door.
  expect(Object.fromEntries(Object.entries(all).map(([name, target]) => [name, Object.keys(target).sort()]))).toEqual(before);
  renderStatus(view, SAYINGS[2]!);
  expect(all.statusText.textContent).toBe('');
  expect(all.status.title).toBe('');
  expect(all.advice.classes.has('is-empty')).toBe(true);
  expect(all.status.classes.has('refusal')).toBe(false);
});
