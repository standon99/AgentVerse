/**
 * How free villagers share the work of open construction sites, the way workers organise in a
 * settlement game: carriers take what they hold to the site that needs it, some fetch from the
 * storehouses, some gather what the village is short of (no more of them than there are loads
 * still wanted), and some build sites whose materials are all there. Pure: the same input always
 * gives the same jobs, so it can be tested apart from the world.
 */

/** An open site as the allocator sees it, given in the order sites are worked. */
export interface WorkSite {
  readonly id: string;
  /** What the site still lacks, per material. Empty when it only needs building work. */
  readonly missing: Readonly<Record<string, number>>;
}

/** What a villager already on an autonomy task is doing for the sites. */
export type CurrentJob = { readonly kind: 'gather'; readonly item: string } | { readonly kind: 'site'; readonly siteId: string } | null;

/** A villager free for village work (not on the user's agent work, not held, not on a user's or director's order). */
export interface Worker {
  readonly id: string;
  readonly carrying: Readonly<Record<string, number>>;
  /** No task at all: the allocator may give it a job. */
  readonly idle: boolean;
  /** For a worker already busy with autonomy work: what that work is. */
  readonly job: CurrentJob;
}

export interface WorkInput {
  readonly sites: readonly WorkSite[];
  /** In a fixed order (by id), so the result never depends on map iteration. */
  readonly workers: readonly Worker[];
  /** What the storehouses hold, per material. */
  readonly stock: Readonly<Record<string, number>>;
  readonly carryLimit: (item: string) => number;
  /** Whether villagers can gather the material right now (a tree to chop, a mine or rock to dig). */
  readonly obtainable: (item: string) => boolean;
}

export type Job =
  /** Take what it carries to the site. */
  | { readonly kind: 'deliver'; readonly siteId: string }
  /** Fetch what the site lacks from a storehouse, then take it there. */
  | { readonly kind: 'fetch'; readonly siteId: string }
  /** Put in building work at a site that has all its materials. */
  | { readonly kind: 'build'; readonly siteId: string }
  /** Gather one load of a material. */
  | { readonly kind: 'gather'; readonly item: string };

/** Hands on one site while other work is waiting; with nothing else to do, everyone may build. */
export const BUILDERS_PER_SITE = 4;

/** Jobs for the idle workers, by worker id. Workers with nothing useful to do are left out. */
export function allocateSiteWork(input: WorkInput): Map<string, Job> {
  const jobs = new Map<string, Job>();
  const { sites, workers } = input;
  if (sites.length === 0) return jobs;
  const remaining = new Map(sites.map((site) => [site.id, { ...site.missing }]));
  const builders = new Map<string, number>();
  const stock = { ...input.stock };

  function reserve(site: WorkSite, available: Readonly<Record<string, number>>): Record<string, number> {
    const needs = remaining.get(site.id)!;
    const reserved: Record<string, number> = {};
    for (const [item, count] of Object.entries(needs)) {
      const amount = Math.min(count, available[item] ?? 0);
      if (amount <= 0) continue;
      needs[item] = count - amount;
      reserved[item] = amount;
    }
    return reserved;
  }

  function reserveStock(site: WorkSite, worker: Worker): boolean {
    const load = Object.fromEntries(Object.entries(stock).map(([item, count]) =>
      [item, Math.min(count, input.carryLimit(item) - (worker.carrying[item] ?? 0))]));
    const taken = Object.entries(reserve(site, load));
    for (const [item, amount] of taken) stock[item] = (stock[item] ?? 0) - amount;
    return taken.length > 0;
  }

  // Reserve deliveries already walking to the site before proposing new trips.
  for (const worker of workers) {
    const job = worker.job;
    if (job?.kind !== 'site') continue;
    const site = sites.find((candidate) => candidate.id === job.siteId);
    if (!site) continue;
    if (isReady(site)) builders.set(site.id, (builders.get(site.id) ?? 0) + 1);
    else if (Object.keys(reserve(site, worker.carrying)).length === 0 && !carriesAnyOf(worker, site)) reserveStock(site, worker);
  }

  const idle = workers.filter((worker) => worker.idle);
  for (const site of sites) {
    for (const worker of idle) {
      if (jobs.has(worker.id) || Object.keys(reserve(site, worker.carrying)).length === 0) continue;
      jobs.set(worker.id, { kind: 'deliver', siteId: site.id });
    }
  }
  // Existing stock and incoming loads count once, against the earliest site that needs them.
  const supply: Record<string, number> = {};
  for (const worker of workers) {
    if (worker.job?.kind === 'gather') supply[worker.job.item] = (supply[worker.job.item] ?? 0) + 1;
    if (worker.idle || worker.job?.kind === 'site') continue;
    for (const [item, amount] of Object.entries(worker.carrying)) supply[item] = (supply[item] ?? 0) + amount;
  }
  for (const site of sites) {
    for (const worker of idle) {
      if (jobs.has(worker.id)) continue;
      if (isReady(site)) {
        const hands = builders.get(site.id) ?? 0;
        if (hands >= BUILDERS_PER_SITE) break;
        builders.set(site.id, hands + 1);
        jobs.set(worker.id, { kind: 'build', siteId: site.id });
      } else if (reserveStock(site, worker)) {
        jobs.set(worker.id, { kind: 'fetch', siteId: site.id });
      }
    }
    reserveStockRemainder(site);
    for (const [item, amount] of Object.entries(reserve(site, supply))) supply[item] = (supply[item] ?? 0) - amount;
    const needs = remaining.get(site.id)!;
    for (const worker of idle) {
      if (jobs.has(worker.id)) continue;
      const item = Object.keys(needs).find((material) => (needs[material] ?? 0) > 0
        && (worker.carrying[material] ?? 0) < input.carryLimit(material)
        && input.obtainable(material));
      if (item === undefined) continue;
      needs[item] = (needs[item] ?? 0) - 1;
      jobs.set(worker.id, { kind: 'gather', item });
    }
  }

  // Any remaining hands can help with the first site that has its materials.
  const ready = sites.find(isReady);
  if (ready) for (const worker of idle) if (!jobs.has(worker.id)) jobs.set(worker.id, { kind: 'build', siteId: ready.id });
  return jobs;

  function reserveStockRemainder(site: WorkSite): void {
    for (const [item, amount] of Object.entries(reserve(site, stock))) stock[item] = (stock[item] ?? 0) - amount;
  }
}

function isReady(site: WorkSite): boolean {
  return Object.values(site.missing).every((n) => n <= 0);
}

function carriesAnyOf(w: Worker, site: WorkSite): boolean {
  return Object.entries(site.missing).some(([item, n]) => n > 0 && (w.carrying[item] ?? 0) > 0);
}

/**
 * Why a site cannot progress, in plain words, or null when it can: a material it lacks that the
 * village neither holds nor can gather. Stone with nowhere to dig asks for a mine.
 */
export function blockedReason(missing: Readonly<Record<string, number>>, held: Readonly<Record<string, number>>, obtainable: (item: string) => boolean, mineUnderway: boolean): string | null {
  for (const [item, n] of Object.entries(missing)) {
    if (n <= 0 || (held[item] ?? 0) >= n || obtainable(item)) continue;
    if (item === 'stone') return mineUnderway ? 'needs stone: waiting for the mine to be built' : 'needs stone: place a mine';
    if (item === 'wood') return 'needs wood: there are no trees left to cut';
    return `needs ${item}: there is none to be had`;
  }
  return null;
}

/** Sites in the order they are worked: mines first (stone comes from them), then in the order they were placed. */
export function workOrder<T extends { readonly id: string; readonly placementId: string; readonly isMine: boolean }>(sites: readonly T[]): T[] {
  const number = (id: string): number => {
    const n = Number(id.replace(/^\D+/, ''));
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
  };
  return [...sites].sort((a, b) => Number(b.isMine) - Number(a.isMine) || number(a.placementId) - number(b.placementId) || number(a.id) - number(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
