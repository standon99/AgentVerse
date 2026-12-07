import type { HostUsageSample, PerformanceMachine } from '@agentverse/protocol';
import { PERFORMANCE_CHOICES, chooseLevel, type PerformanceChoice } from '../game/performance.js';
import type { ContextMenu } from './context-menu.js';
import { el } from './dom.js';
import { FrameMeter } from './frame-meter.js';
import {
  emptyUsageLines,
  usageText,
  withFrameSample,
  withHostSample,
  type UsageLines,
} from './usage-format.js';
import { UsageMonitor } from './usage-monitor.js';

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

/** Host side of usage sampling: Electron IPC or the browser preview stub. */
export interface UsageHost {
  start(): void;
  stop(): void;
  onSample(listener: (sample: HostUsageSample) => void): () => void;
}

export class PerformanceButton {
  private readonly element: HTMLButtonElement;
  private readonly automaticDetails = document.createTextNode('');
  private readonly usageLinesEl: HTMLDivElement;
  private readonly usageDetail: HTMLDivElement;
  private readonly frameMeter: FrameMeter;
  private readonly monitor: UsageMonitor;
  private lines: UsageLines = emptyUsageLines();
  private usageOpen = false;
  private unsubSample: (() => void) | undefined;

  constructor(
    layer: HTMLElement,
    private readonly menu: ContextMenu,
    private readonly select: (choice: PerformanceChoice) => void,
    private choice: PerformanceChoice,
    private machine: PerformanceMachine,
    private readonly host: UsageHost,
  ) {
    const gauge = el('span', { className: 'performance-gauge', attrs: { 'aria-hidden': 'true' } },
      el('span'), el('span'), el('span'));
    this.element = el('button', { className: 'button performance-button', attrs: { type: 'button', 'aria-haspopup': 'menu' } }, gauge);
    this.element.addEventListener('click', () => this.open());
    this.usageLinesEl = el('div', { className: 'performance-usage-lines', attrs: { 'aria-live': 'polite' } });
    this.usageDetail = el('div', { className: 'performance-usage-detail' }, this.usageLinesEl);
    this.usageDetail.hidden = true;
    this.frameMeter = new FrameMeter((fps) => {
      this.lines = withFrameSample(this.lines, fps);
      this.paintUsage();
    });
    this.monitor = new UsageMonitor(this.host, this.frameMeter, () => performance.now());
    this.set(choice, machine);
    layer.append(this.element);
  }

  /** Counts a rendered frame while the Usage row is sampling. */
  noteFrame(now: number): void {
    this.frameMeter.note(now);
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
    this.usageOpen = false;
    this.usageDetail.hidden = true;
    this.stopUsage();
    this.paintUsage();
    const { left, bottom } = this.element.getBoundingClientRect();
    const entries = performanceMenuEntries(this.choice, this.machine).map((entry) => ({
      label: entry.label,
      checked: entry.checked,
      enabled: true,
      ...(entry.description ? { description: this.automaticDetails } : {}),
      run: () => {
        this.select(entry.value);
        this.element.focus();
      },
    }));
    this.menu.onClose(() => this.onMenuClosed());
    this.menu.open({ x: left, y: bottom }, [
      ...entries,
      {
        label: 'Usage',
        enabled: true,
        keepOpen: true,
        separatorBefore: true,
        detail: this.usageDetail,
        run: () => this.toggleUsage(),
      },
    ]);
  }

  private toggleUsage(): void {
    this.usageOpen = !this.usageOpen;
    this.usageDetail.hidden = !this.usageOpen;
    if (this.usageOpen) {
      this.lines = emptyUsageLines();
      this.paintUsage();
      this.unsubSample?.();
      this.unsubSample = this.host.onSample((sample) => {
        this.lines = withHostSample(this.lines, sample);
        this.paintUsage();
      });
      this.monitor.setRow(true);
    } else {
      this.stopUsage();
    }
  }

  private onMenuClosed(): void {
    this.usageOpen = false;
    this.usageDetail.hidden = true;
    this.monitor.menuClosed();
    this.stopUsage();
  }

  private stopUsage(): void {
    this.monitor.setRow(false);
    this.unsubSample?.();
    this.unsubSample = undefined;
  }

  private paintUsage(): void {
    const texts = usageText(this.lines);
    this.usageLinesEl.replaceChildren(...texts.map((text) => el('div', { className: 'performance-usage-line', text })));
  }
}
