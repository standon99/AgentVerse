import { cpus, totalmem } from 'node:os';
import { powerMonitor } from 'electron';
import type { PerformanceBridge, PerformanceMachine } from '@agent-village/protocol';

/** Supplies host inputs after Electron is ready and reports changes in power source. */
export const performanceMachine: PerformanceBridge = {
  async getPerformanceMachine() {
    return readMachine();
  },
  onPerformanceMachine(listener) {
    const report = (): void => listener(readMachine());
    powerMonitor.on('on-battery', report);
    powerMonitor.on('on-ac', report);
    return () => {
      powerMonitor.removeListener('on-battery', report);
      powerMonitor.removeListener('on-ac', report);
    };
  },
};

function readMachine(): PerformanceMachine {
  return {
    onBattery: powerMonitor.isOnBatteryPower(),
    processors: cpus().length,
    memoryGb: totalmem() / 1024 ** 3,
  };
}
