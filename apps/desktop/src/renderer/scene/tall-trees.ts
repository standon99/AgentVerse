import type { Sprite } from 'pixi.js';
import { approach, hidesVillager, type Cover } from '../game/occlusion.js';
import type { Ambience } from '../game/performance.js';
import { swayPhase, swayReach, swayShift, swaySkew } from '../game/sway.js';
import type { Vec2 } from '../game/world-geometry.js';

export type ViewBounds = Omit<Cover, 'sortY'>;

interface Tree {
  readonly sprite: Sprite;
  readonly cover: Cover;
  readonly phase: number;
  lastSwayMs: number;
}

const FADE_RATE = 0.55 / 150;

/** Tracks tall trees separately so only their visible sprites need fade and sway updates. */
export class TallTrees {
  private readonly trees = new Map<string, Tree[]>();

  add(id: string, sprite: Sprite, depth: number, tileX: number, tileY: number): void {
    const { width, height } = sprite.texture;
    const left = sprite.x - sprite.anchor.x * width;
    const top = sprite.y - sprite.anchor.y * height;
    const cover = { left, top, right: left + width, bottom: top + height, sortY: depth };
    const trees = this.trees.get(id) ?? [];
    trees.push({ sprite, cover, phase: swayPhase(tileX, tileY), lastSwayMs: -Infinity });
    this.trees.set(id, trees);
  }

  remove(id: string): void {
    this.trees.delete(id);
  }

  lift(id: string): void {
    for (const tree of this.trees.get(id) ?? []) {
      tree.sprite.alpha = 1;
      tree.sprite.skew.x = 0;
      tree.lastSwayMs = -Infinity;
    }
  }

  update(view: ViewBounds, getFeet: () => readonly Vec2[], carriedId: string | undefined, nowMs: number, deltaMs: number, weather: string, ambience: Ambience): boolean {
    let fading = false;
    const sway = ambience.treeSway && !ambience.reducedMotion;
    const smoothFade = ambience.smoothTreeFade && !ambience.reducedMotion;
    const reach = sway ? swayReach(weather) : 0;
    let feet: readonly Vec2[] | undefined;
    for (const [id, trees] of this.trees) {
      if (id === carriedId) continue;
      for (const tree of trees) {
        const { cover, sprite } = tree;
        if (cover.left > view.right || cover.top > view.bottom || cover.right < view.left || cover.bottom < view.top) continue;
        feet ??= getFeet();
        const target = feet.some((point) => hidesVillager(cover, point)) ? 0.45 : 1;
        if (sprite.alpha !== target) {
          sprite.alpha = smoothFade ? approach(sprite.alpha, target, deltaMs, FADE_RATE) : target;
          if (sprite.alpha !== target) fading = true;
        }
        if (!sway) {
          if (sprite.skew.x !== 0) sprite.skew.x = 0;
          tree.lastSwayMs = -Infinity;
        } else if (nowMs < tree.lastSwayMs || nowMs - tree.lastSwayMs >= 100) {
          // Pixi's x component for the local y axis is sin(skew.x). The top is above the anchor.
          sprite.skew.x = -swaySkew(swayShift(reach, nowMs, tree.phase), cover.bottom - cover.top);
          tree.lastSwayMs = nowMs;
        }
      }
    }
    return fading;
  }
}
