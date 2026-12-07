/** What one line of `typeperf` CSV means. */
export type TypeperfLine =
  | { readonly kind: 'blank' }
  | { readonly kind: 'header'; readonly pids: readonly (number | null)[]; readonly usable: boolean }
  | { readonly kind: 'sample'; readonly values: readonly number[] }
  | { readonly kind: 'useless' };

/** Splits one quoted CSV line. Undefined when it is not typeperf's quoted form. */
export function typeperfFields(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) return undefined;
  return trimmed.slice(1, -1).split('","');
}

function pidOf(field: string): number | null {
  const match = /pid_(\d+)/i.exec(field);
  if (!match?.[1]) return null;
  const pid = Number(match[1]);
  return Number.isInteger(pid) ? pid : null;
}

/** Classifies one line. A header is usable only when at least one column names a process id. */
export function classifyTypeperfLine(line: string): TypeperfLine {
  if (line.trim().length === 0) return { kind: 'blank' };
  const fields = typeperfFields(line);
  if (!fields || fields.length === 0) return { kind: 'useless' };
  const first = fields[0] ?? '';
  if (first.includes('PDH-CSV')) {
    const pids = fields.slice(1).map(pidOf);
    return { kind: 'header', pids, usable: pids.some((pid) => pid !== null) };
  }
  const values = fields.slice(1).map((field) => Number(field.trim()));
  if (values.length > 0 && values.every((value) => Number.isFinite(value))) return { kind: 'sample', values };
  return { kind: 'useless' };
}

/**
 * Sums the engines that belong to this app's process ids and caps the total at 100.
 * Engines of other processes are left out. No matching engine means the app is using none.
 */
export function gpuPercent(columnPids: readonly (number | null)[], values: readonly number[], ours: ReadonlySet<number>): number {
  let sum = 0;
  const count = Math.min(columnPids.length, values.length);
  for (let i = 0; i < count; i++) {
    const pid = columnPids[i];
    const value = values[i];
    if (typeof pid === 'number' && value !== undefined && ours.has(pid) && value > 0) sum += value;
  }
  if (sum < 0) return 0;
  return sum > 100 ? 100 : sum;
}
