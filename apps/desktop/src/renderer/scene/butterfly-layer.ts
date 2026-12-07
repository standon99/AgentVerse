import type { WeatherName } from '@agentverse/protocol';
import { Sprite, type Container, type Texture } from 'pixi.js';
import {
  butterfliesFly, butterflySeed, butterflySlots, fillButterflyHomes, MAX_BUTTERFLIES, type ButterflyBounds,
} from '../game/butterfly-placement.js';
import type { WorldState } from '../game/world-state.js';
import { TILE_PX } from '../game/world-geometry.js';

const FADE_MS = 900;
const FLIGHT_RADIUS = 1.6 * TILE_PX;

export class ButterflyLayer {
  private readonly sprites: Sprite[];
  private readonly homes = butterflySlots();
  private readonly tiles: ButterflyBounds = { left: 0, top: 0, right: 0, bottom: 0 };
  private dirty = true;
  private cap = 0;
  private count = 0;
  private alpha = 0;

  constructor(private readonly state: WorldState, parent: Container, private readonly wings: readonly Texture[][]) {
    this.sprites = Array.from({ length: MAX_BUTTERFLIES }, () => {
      const sprite = new Sprite();
      sprite.anchor.set(0.5);
      sprite.visible = false;
      parent.addChild(sprite);
      return sprite;
    });
  }

  invalidate(): void {
    this.dirty = true;
  }

  update(left: number, top: number, right: number, bottom: number, now: number, delta: number, weather: WeatherName, cap: number): void {
    const active = butterfliesFly(this.state.dayPhase, weather);
    if (active) this.place(left, top, right, bottom, cap);
    this.alpha = Math.max(0, Math.min(1, this.alpha + (active ? delta : -delta) / FADE_MS));
    for (let index = 0; index < this.sprites.length; index++) {
      const sprite = this.sprites[index]!;
      sprite.visible = index < Math.min(this.count, cap) && this.alpha > 0;
      if (!sprite.visible) continue;
      const home = this.homes[index]!;
      const offset = home.random % 12_000;
      const time = now + offset;
      const phase = time * (0.0012 + (home.random % 17) * 0.000035);
      const stop = home.flower ? Math.min(1, Math.max(0, (Math.abs(time % 8500 - 1000) - 560) / 650)) : 1;
      sprite.x = Math.round((home.x + 0.5) * TILE_PX + Math.sin(phase) * FLIGHT_RADIUS * stop);
      sprite.y = Math.round((home.y + 0.5) * TILE_PX - 5 + stop * (Math.sin(phase * 2 + offset) * 25 - 7));
      sprite.alpha = this.alpha;
      const texture = this.wings[home.random % this.wings.length]?.[stop === 0 ? 1 : Math.floor(time / 110) % 2];
      if (texture && sprite.texture !== texture) sprite.texture = texture;
    }
  }

  private place(left: number, top: number, right: number, bottom: number, cap: number): void {
    const tiles = this.tiles;
    left = Math.floor(left / TILE_PX);
    top = Math.floor(top / TILE_PX);
    right = Math.ceil(right / TILE_PX);
    bottom = Math.ceil(bottom / TILE_PX);
    if (!this.dirty && left === tiles.left && top === tiles.top && right === tiles.right && bottom === tiles.bottom && cap === this.cap) return;
    tiles.left = left;
    tiles.top = top;
    tiles.right = right;
    tiles.bottom = bottom;
    this.cap = cap;
    this.dirty = false;
    this.count = fillButterflyHomes(this.state, tiles, butterflySeed(this.state.seed), cap, this.homes);
  }
}
