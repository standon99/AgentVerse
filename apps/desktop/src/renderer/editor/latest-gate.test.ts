import { describe, expect, it } from 'vitest';
import { LatestGate } from './latest-gate.js';

/** A request the test settles by hand. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('LatestGate', () => {
  it('does not ask the same question twice in a row', async () => {
    const sent: string[] = [];
    const got: string[] = [];
    const gate = new LatestGate<string, string>(async (q) => (sent.push(q), q.toUpperCase()), (q) => q, (_q, a) => got.push(a));
    gate.ask('a');
    gate.ask('a');
    gate.ask('a');
    await flush();
    expect(sent).toEqual(['a']);
    expect(got).toEqual(['A']);
  });

  it('keeps one question in flight and sends only the newest of those asked meanwhile', async () => {
    const pending: Record<string, ReturnType<typeof deferred<string>>> = {};
    const sent: string[] = [];
    const got: string[] = [];
    const gate = new LatestGate<string, string>(
      (q) => {
        sent.push(q);
        pending[q] = deferred<string>();
        return pending[q].promise;
      },
      (q) => q,
      (q, a) => got.push(`${q}:${a}`),
    );
    gate.ask('a');
    gate.ask('b');
    gate.ask('c');
    gate.ask('d');
    expect(sent).toEqual(['a']);
    pending['a']?.resolve('1');
    await flush();
    // 'a' is stale by now, so its answer is dropped; only the newest question follows.
    expect(got).toEqual([]);
    expect(sent).toEqual(['a', 'd']);
    pending['d']?.resolve('4');
    await flush();
    expect(got).toEqual(['d:4']);
  });

  it('delivers the answer when nothing newer was asked', async () => {
    const d = deferred<string>();
    const got: string[] = [];
    const gate = new LatestGate<string, string>(() => d.promise, (q) => q, (_q, a) => got.push(a));
    gate.ask('a');
    d.resolve('ok');
    await flush();
    expect(got).toEqual(['ok']);
  });

  it('can ask the same question again after a reset, and drops answers from before it', async () => {
    const answers: ReturnType<typeof deferred<string>>[] = [];
    const got: string[] = [];
    const gate = new LatestGate<string, string>(
      () => {
        const d = deferred<string>();
        answers.push(d);
        return d.promise;
      },
      (q) => q,
      (_q, a) => got.push(a),
    );
    gate.ask('a');
    gate.reset();
    gate.ask('a');
    answers[0]?.resolve('old');
    await flush();
    expect(got).toEqual([]);
    answers[1]?.resolve('new');
    await flush();
    expect(got).toEqual(['new']);
  });

  it('reports a failed question and carries on', async () => {
    const errors: unknown[] = [];
    let calls = 0;
    const gate = new LatestGate<string, string>(
      () => (++calls === 1 ? Promise.reject(new Error('no')) : Promise.resolve('fine')),
      (q) => q,
      () => undefined,
      (e) => errors.push(e),
    );
    gate.ask('a');
    await flush();
    gate.ask('b');
    await flush();
    expect(errors).toHaveLength(1);
    expect(calls).toBe(2);
  });
});
