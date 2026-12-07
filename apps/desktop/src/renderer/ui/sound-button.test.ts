import { describe, expect, it } from 'vitest';
import { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { PointerSource } from '../input/pointer-source.js';
import { StandaloneBindings, type HitTester, type KeySource } from '../input/standalone-bindings.js';
import { SPEAKER_OFF, SPEAKER_ON, soundFace, soundIcon } from './sound-button.js';

describe('sound button', () => {
  it('is pressed with waves while on, and a cross while off', () => {
    expect(soundFace(true, true)).toEqual({ pressed: true, title: 'Sound on', disabled: false, icon: 'on' });
    expect(soundFace(false, true)).toEqual({ pressed: false, title: 'Sound off', disabled: false, icon: 'off' });
    expect(soundIcon(true)).toBe(SPEAKER_ON);
    expect(soundIcon(false)).toBe(SPEAKER_OFF);
    expect(SPEAKER_ON.some((row) => row.includes('w'))).toBe(true);
    expect(SPEAKER_ON.some((row) => row.includes('x'))).toBe(false);
    expect(SPEAKER_OFF.some((row) => row.includes('x'))).toBe(true);
  });

  it('shows muted and disabled when Web Audio is missing, even if sound was on', () => {
    expect(soundFace(true, false)).toEqual({ pressed: false, title: 'Sound off', disabled: true, icon: 'off' });
  });
});

class Keys implements KeySource {
  private listener: ((key: string) => void) | undefined;
  onKey(listener: (key: string) => void): () => void {
    this.listener = listener;
    return () => {
      this.listener = undefined;
    };
  }
  press(key: string): void {
    this.listener?.(key);
  }
}

describe('M key', () => {
  it('toggles sound, and other letters do not', () => {
    const commands = new CommandRegistry<VillageCommands>(() => undefined);
    const ran: string[] = [];
    commands.register('audio.toggle', { run: () => { ran.push('toggle'); } });
    const keys = new Keys();
    const pointer: PointerSource = { subscribe: () => () => undefined, position: () => undefined, dispose: () => undefined };
    const hits: HitTester = { villagerAt: () => undefined };
    const bindings = new StandaloneBindings(pointer, keys, hits, commands, () => 0);
    bindings.attach();
    keys.press('n');
    keys.press('m');
    keys.press('M');
    expect(ran).toEqual(['toggle', 'toggle']);
    bindings.detach();
  });
});
