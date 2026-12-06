import { describe, expect, it } from 'vitest';
import type { AppSnapshot, VillagerActivity } from '@agent-village/protocol';
import { freeVillagers } from '@agent-village/director';
import { InMemoryDocumentStore, type Scheduler } from '../ports.js';
import { AgentWorldLink } from './agent-world-link.js';
import { WorldService } from './world-service.js';

class FakeTime implements Scheduler {
  now = 1_000_000;
  private queue: { at: number; callback: () => void; cancelled: boolean }[] = [];
  schedule(delayMs: number, callback: () => void): () => void {
    const entry = { at: this.now + Math.max(0, delayMs), callback, cancelled: false };
    this.queue.push(entry);
    return () => {
      entry.cancelled = true;
    };
  }
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      this.queue = this.queue.filter((e) => !e.cancelled);
      const next = this.queue.filter((e) => e.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.queue.splice(this.queue.indexOf(next), 1);
      this.now = next.at;
      next.callback();
    }
    this.now = end;
  }
}

function snapshot(id: string, activity: VillagerActivity): AppSnapshot {
  return {
    credentials: { hasApiKey: false, encryptionAvailable: true },
    villagers: [{ activity, journal: [], profile: { id, name: id, providerId: 'simulated', model: 'm', trust: 'ask-risky', workspaceDir: '/w', createdAt: '', lastActiveAt: '' } }],
  };
}

async function setup() {
  const time = new FakeTime();
  const world = new WorldService({ store: new InMemoryDocumentStore(), scheduler: time, now: () => time.now, newSeed: () => 7, reportError: () => {}, log: () => {} });
  await world.start();
  const sent: string[] = [];
  // The real world, with walk orders recorded so the work spot can be checked.
  const link = new AgentWorldLink({
    setBusy: (id, busy, reason) => world.setBusy(id, busy, reason),
    sendTo: (id, tile) => {
      sent.push(`${id}->${tile.x},${tile.y}`);
      world.sendTo(id, tile);
    },
    workSpot: (taken) => world.workSpot(taken),
  });
  const id = world.inhabitants()[0]?.id ?? '';
  const start = world.world.villager(id);
  if (!start) throw new Error('no villager');
  // A free tile a few steps from where it stands, and one with a tree on it.
  world.pickUp(id);
  const target = world.world.placeableNear(id, start.x + 6, start.y + 3, 6);
  world.drop(id, null);
  const tree = world.world.features().find((f) => f.kind === 'tree');
  if (!target || !tree) throw new Error('the seed needs open ground and a tree');
  return { time, world, link, id, target, tree, sent, start };
}

const at = (world: WorldService, id: string) => {
  const v = world.world.villager(id);
  return { x: v?.x, y: v?.y };
};

describe('dropping a villager, by conversation state', () => {
  it('while held, nobody can assign it and the director sees it as unavailable', async () => {
    const { world, id } = await setup();
    world.pickUp(id);
    expect(freeVillagers(world.world).map((v) => v.id)).not.toContain(id);
    expect(world.submit({ villagerId: id, actionId: 'rest' })).toMatchObject({ accepted: false });
    world.drop(id, null);
    expect(world.world.villager(id)?.busy).toBeNull();
  });

  it('idle: lands exactly on the tile and carries on with village life from there', async () => {
    const { world, link, id, target, time } = await setup();
    link.update(snapshot(id, 'idle'));
    world.pickUp(id);
    const reply = world.drop(id, target);
    link.placed(id, reply.at);
    expect(reply).toMatchObject({ outcome: 'placed', at: target });
    expect(at(world, id)).toEqual(target);
    let busyAgain = false;
    for (let i = 0; i < 60 && !busyAgain; i++) {
      time.advance(1000);
      busyAgain = world.world.villager(id)?.task !== null;
    }
    expect(busyAgain).toBe(true);
  });

  it('working: stays where it was put, and that becomes its work spot until the turn ends', async () => {
    const { world, link, id, target, time, sent } = await setup();
    link.update(snapshot(id, 'working'));
    time.advance(500);
    world.pickUp(id);
    const reply = world.drop(id, target);
    link.placed(id, reply.at);
    time.advance(30_000);
    expect(at(world, id)).toEqual(target);
    expect(world.world.villager(id)?.task).toBeNull();
    // After an approval it goes back to the spot it was given, not the automatic one.
    link.update(snapshot(id, 'waiting-approval'));
    link.update(snapshot(id, 'working'));
    expect(sent.at(-1)).toBe(`${id}->${target.x},${target.y}`);
    // When the turn ends the spot is forgotten.
    link.update(snapshot(id, 'idle'));
    link.update(snapshot(id, 'working'));
    expect(sent.at(-1)).not.toBe(`${id}->${target.x},${target.y}`);
  });

  it('waiting for the user: stays put in the world (the view anchors it near the cursor)', async () => {
    const { world, link, id, target, time } = await setup();
    link.update(snapshot(id, 'waiting-approval'));
    world.pickUp(id);
    link.placed(id, world.drop(id, target).at);
    time.advance(30_000);
    expect(at(world, id)).toEqual(target);
    expect(world.world.villager(id)?.busy).not.toBeNull();
  });

  it('dormant: keeps sleeping where it was put', async () => {
    const { world, link, id, target, time } = await setup();
    link.update(snapshot(id, 'dormant'));
    world.pickUp(id);
    link.placed(id, world.drop(id, target).at);
    time.advance(60_000);
    expect(at(world, id)).toEqual(target);
    expect(world.world.villager(id)?.busy).toEqual({ reason: 'asleep' });
  });

  it('on a tree it lands on the nearest free tile and says why; cancelling puts it back', async () => {
    const { world, id, tree } = await setup();
    world.pickUp(id);
    const reply = world.drop(id, { x: tree.x, y: tree.y });
    expect(reply.outcome).toBe('nearby');
    expect(reply.reason).toMatch(/cannot stand/);
    expect(Math.max(Math.abs(reply.at.x - tree.x), Math.abs(reply.at.y - tree.y))).toBeLessThanOrEqual(3);
    world.pickUp(id);
    const back = world.drop(id, null);
    expect(back).toMatchObject({ outcome: 'returned', at: reply.at });
  });

  it('reports who is near the drop, for sharing context later', async () => {
    const { world, id } = await setup();
    const other = world.inhabitants()[1]?.id ?? '';
    const there = world.world.villager(other);
    if (!there) throw new Error('no second villager');
    world.pickUp(id);
    const reply = world.drop(id, { x: there.x + 1, y: there.y });
    expect(reply.nearby).toContain(other);
  });
});
