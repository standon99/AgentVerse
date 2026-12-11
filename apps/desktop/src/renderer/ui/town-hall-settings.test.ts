import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ModelPicker } from './model-picker.js';
import { TownHallTabs } from './town-hall-tabs.js';

class TestElement extends EventTarget {
  readonly children: TestElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly classList = { toggle: vi.fn() };
  textContent = '';
  value = '';
  hidden = false;
  tabIndex = 0;

  constructor(readonly tag: string) { super(); }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'value') this.value = value;
  }

  append(...children: TestElement[]): void {
    this.children.push(...children);
  }

  replaceChildren(...children: TestElement[]): void {
    this.children.splice(0, this.children.length, ...children);
  }

  querySelectorAll(): TestElement[] {
    return this.children.flatMap((child) =>
      child.attributes.get('type') === 'password' ? [child] : child.querySelectorAll());
  }

  focus = vi.fn();
}

function element(tag: string): TestElement {
  return new TestElement(tag);
}

function keydown(key: string): Event {
  return Object.assign(new Event('keydown', { cancelable: true }), { key });
}

beforeEach(() => vi.stubGlobal('document', { createElement: element }));
afterEach(() => vi.unstubAllGlobals());

it('renders sections in supplied order and switches tabs by keyboard', () => {
  const maps = element('div');
  const keys = element('div');
  const password = element('input');
  password.setAttribute('type', 'password');
  keys.append(password);
  const townHall = new TownHallTabs([
    { id: 'maps', title: 'Maps', element: maps as unknown as HTMLElement },
    { id: 'keys', title: 'API keys', element: keys as unknown as HTMLElement },
  ]);
  const [tabList, orchestrator, settings] = (townHall.element as unknown as TestElement).children;
  const [orchestratorTab, settingsTab] = tabList!.children;
  expect(tabList!.attributes.get('role')).toBe('tablist');
  expect(settings!.children.map((section) => section.children[0]?.textContent)).toEqual(['Maps', 'API keys']);
  expect(settings!.children.map((section) => section.children[1])).toEqual([maps, keys]);
  expect(settings!.hidden).toBe(true);
  orchestratorTab!.dispatchEvent(keydown('ArrowRight'));
  expect(townHall.active).toBe('settings');
  expect(orchestrator!.hidden).toBe(true);
  expect(settingsTab!.attributes.get('aria-selected')).toBe('true');
  expect(settingsTab!.tabIndex).toBe(0);
  expect(settingsTab!.focus).toHaveBeenCalled();
  password.value = 'typed';
  settingsTab!.dispatchEvent(keydown('Home'));
  expect(settings!.hidden).toBe(true);
  expect(password.value).toBe('');
  expect(townHall.active).toBe('orchestrator');
});

it('lists models, keeps an unlisted saved model, and accepts Other', async () => {
  const list = vi.fn(async () => ({ models: [{ id: 'listed', label: 'Listed' }], status: 'Server models.' }));
  const picker = new ModelPicker(list);
  picker.configure({ provider: 'claude' }, 'saved');
  await vi.waitFor(() => {
    const [label, custom, controls] = (picker.element as unknown as TestElement).children;
    const select = label!.children[1]!;
    expect(select.children.map((entry) => entry.textContent)).toEqual(['Listed', 'saved', 'Other…']);
    expect(picker.value).toBe('saved');
    expect(custom!.hidden).toBe(true);
    expect(controls!.children[0]!.textContent).toBe('Server models.');
  });
  const [label, custom, controls] = (picker.element as unknown as TestElement).children;
  const select = label!.children[1]!;
  select.value = 'model:listed';
  select.dispatchEvent(new Event('change'));
  expect(picker.value).toBe('listed');
  select.value = 'other';
  select.dispatchEvent(new Event('change'));
  expect(custom!.hidden).toBe(false);
  custom!.value = 'custom-id';
  expect(picker.value).toBe('custom-id');
  controls!.children[1]!.dispatchEvent(new Event('click'));
  expect(list).toHaveBeenLastCalledWith({ provider: 'claude', refresh: true });
});
