import { Container, Graphics, GraphicsContext } from 'pixi.js';
import type { VillagerId } from '@agent-village/protocol';
import type { Vec2 } from '../game/world-geometry.js';

const ARROW = [
  '..ooooo..',
  '..oAAAo..',
  '..oAAAo..',
  '..oAAAo..',
  '..oAAAo..',
  'oooAAAooo',
  'oAAAAAAAo',
  '.oAAAAAo.',
  '..oAAAo..',
  '...oAo...',
  '....o....',
];

const RING = [
  '...ooooooooooooooo...',
  '.oooAAAAAAAAAAAAAooo.',
  'ooAAA...........AAAoo',
  'oAA...............AAo',
  'ooAAA...........AAAoo',
  '.oooAAAAAAAAAAAAAooo.',
  '...ooooooooooooooo...',
];

/** The arrow is drawn at twice the art's pixel size so it can be picked out across the whole village. */
const ARROW_SIZE = 2;

export function arrowBob(nowMs: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : Math.round(1 - Math.cos(nowMs * Math.PI / 500));
}

export function arrowTop(headY: number, overlayTop: number | undefined, zoom: number, bob: number): number {
  return Math.floor(Math.min(headY, overlayTop ?? headY) - (ARROW.length * ARROW_SIZE + 3 + bob) * zoom);
}

interface Marker {
  readonly arrow: Graphics;
  readonly ring: Graphics;
}

export interface SearchMarkerPosition {
  readonly head: Vec2;
  readonly feet: Vec2;
  readonly overlayTop: number | undefined;
}

export class SearchMarkers {
  readonly container = new Container();
  private readonly arrows = new Container();
  private readonly rings = new Container();
  private readonly markers = new Map<VillagerId, Marker>();
  private readonly arrow: GraphicsContext;
  private readonly ring: GraphicsContext;

  constructor(style: CSSStyleDeclaration) {
    const ink = style.getPropertyValue('--c-ink').trim();
    const accent = style.getPropertyValue('--c-gold-hi').trim();
    this.arrow = pixels(ARROW, ink, accent);
    this.ring = pixels(RING, ink, accent);
    this.container.addChild(this.rings, this.arrows);
  }

  draw(
    matches: ReadonlySet<VillagerId>,
    hovered: VillagerId | undefined,
    selected: VillagerId | undefined,
    zoom: number,
    nowMs: number,
    reducedMotion: boolean,
    locate: (id: VillagerId) => SearchMarkerPosition | undefined,
  ): void {
    for (const [id, marker] of this.markers) {
      if (matches.has(id)) continue;
      marker.arrow.destroy();
      marker.ring.destroy();
      this.markers.delete(id);
    }
    const scale = Math.max(1, Math.round(zoom));
    const bob = arrowBob(nowMs, reducedMotion);
    for (const id of matches) {
      const position = locate(id);
      let marker = this.markers.get(id);
      if (!position) {
        if (marker) marker.arrow.visible = marker.ring.visible = false;
        continue;
      }
      if (!marker) {
        marker = { arrow: new Graphics(this.arrow), ring: new Graphics(this.ring) };
        this.arrows.addChild(marker.arrow);
        this.rings.addChild(marker.ring);
        this.markers.set(id, marker);
      }
      marker.arrow.visible = true;
      marker.arrow.scale.set(scale * ARROW_SIZE);
      marker.arrow.position.set(Math.round(position.head.x - 4.5 * scale * ARROW_SIZE), arrowTop(position.head.y, position.overlayTop, scale, bob));
      marker.ring.visible = id === hovered || id === selected;
      marker.ring.alpha = reducedMotion ? 1 : 0.9 + 0.1 * Math.cos(nowMs * Math.PI / 500);
      marker.ring.scale.set(scale);
      marker.ring.position.set(Math.round(position.feet.x - 10.5 * scale), Math.round(position.feet.y - 2 * scale));
    }
  }
}

function pixels(rows: readonly string[], ink: string, accent: string): GraphicsContext {
  const context = new GraphicsContext();
  for (const [pixel, color] of [['o', ink], ['A', accent]] as const) {
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] === pixel) context.rect(x, y, 1, 1);
      }
    });
    context.fill(color);
  }
  return context;
}
