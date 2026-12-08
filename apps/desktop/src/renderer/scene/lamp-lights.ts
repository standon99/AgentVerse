import { Container, Sprite, type Texture } from 'pixi.js';

/**
 * The warm glow of lamp posts at dusk and through the night: one small stepped-ring sprite each,
 * added to light, in world pixels. The whole layer is hidden by day, so it costs nothing then.
 */
export class LampLights {
  /** Placed like the world (same scale and position), above the sky's tint so the glow is not dimmed by it. */
  readonly container = new Container();
  private readonly glows = new Map<string, Sprite>();

  constructor(private readonly glow: Texture) {
    this.container.visible = false;
  }

  add(id: string, x: number, y: number, scaleX = 1, scaleY = scaleX): void {
    this.remove(id);
    const sprite = new Sprite(this.glow);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    sprite.position.set(x, y);
    sprite.scale.set(scaleX, scaleY);
    this.container.addChild(sprite);
    this.glows.set(id, sprite);
  }

  setGlow(id: string, level: number): void {
    const sprite = this.glows.get(id);
    if (!sprite) return;
    sprite.visible = level > 0;
    sprite.alpha = level;
  }

  remove(id: string): void {
    this.glows.get(id)?.destroy();
    this.glows.delete(id);
  }

  /** How brightly they glow, 0 (off) to 1, in steps. */
  setLevel(level: number): void {
    const visible = level > 0 && this.glows.size > 0;
    if (this.container.visible !== visible) this.container.visible = visible;
    if (this.container.alpha !== level) this.container.alpha = level;
  }
}
