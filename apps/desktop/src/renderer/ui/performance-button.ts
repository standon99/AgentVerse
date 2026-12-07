import type { PerformanceMachine } from '@agent-village/protocol';
import { PERFORMANCE_CHOICES, chooseLevel, type PerformanceChoice } from '../game/performance.js';
import type { ContextMenu } from './context-menu.js';
import { el } from './dom.js';

const LABELS: Record<PerformanceChoice, string> = {
  automatic: 'Automatic',
  eco: 'Eco',
  balanced: 'Balanced',
  full: 'Full',
};

/** Shows the chosen mode and the inputs that explain Automatic's current level. */
export function performanceMenuEntries(choice: PerformanceChoice, machine: PerformanceMachine) {
  const level = LABELS[chooseLevel('automatic', machine)];
  const power = machine.onBattery ? 'on battery' : 'plugged in';
  const processors = machine.processors === undefined ? 'processor count unavailable' : `${machine.processors} processors`;
  const memory = machine.memoryGb === undefined ? 'memory unavailable' : `${Number(machine.memoryGb.toFixed(1))} GB`;
  return PERFORMANCE_CHOICES.map((value) => ({
    value,
    label: LABELS[value],
    checked: value === choice,
    description: value === 'automatic' ? `${level}: ${power}, ${processors}, ${memory}` : undefined,
  }));
}

export class PerformanceButton {
  private readonly element: HTMLButtonElement;
  private readonly automaticDetails = document.createTextNode('');

  constructor(
    layer: HTMLElement,
    private readonly menu: ContextMenu,
    private readonly select: (choice: PerformanceChoice) => void,
    private choice: PerformanceChoice,
    private machine: PerformanceMachine,
  ) {
    const gauge = el('span', { className: 'performance-gauge', attrs: { 'aria-hidden': 'true' } },
      el('span'), el('span'), el('span'));
    this.element = el('button', { className: 'button performance-button', attrs: { type: 'button', 'aria-haspopup': 'menu' } }, gauge);
    this.element.addEventListener('click', () => this.open());
    this.set(choice, machine);
    layer.append(this.element);
  }

  set(choice: PerformanceChoice, machine: PerformanceMachine): void {
    this.choice = choice;
    this.machine = machine;
    const label = choice === 'automatic' ? `Automatic (${LABELS[chooseLevel(choice, machine)]})` : LABELS[choice];
    this.element.title = `Performance: ${label}`;
    this.element.setAttribute('aria-label', this.element.title);
    this.automaticDetails.data = performanceMenuEntries(choice, machine)[0]?.description ?? '';
  }

  private open(): void {
    const { left, bottom } = this.element.getBoundingClientRect();
    this.menu.open({ x: left, y: bottom }, performanceMenuEntries(this.choice, this.machine).map((entry) => ({
      label: entry.label,
      checked: entry.checked,
      enabled: true,
      ...(entry.description ? { description: this.automaticDetails } : {}),
      run: () => {
        this.select(entry.value);
        this.element.focus();
      },
    })));
  }
}
