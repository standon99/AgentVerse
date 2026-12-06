import { Container, Sprite, Texture } from 'pixi.js';
import type { TilePoint } from '@agent-village/protocol';
import { dirtyRegions, type CellRect, type TerrainGrid, type TerrainPainter } from '../art/terrain-painter.js';

/** Cells per side of a terrain chunk. 16 cells of 32 px is a 512 px canvas. */
export const CHUNK_CELLS = 16;

interface Chunk {
  readonly cx: number;
  readonly cy: number;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly texture: Texture;
}

/**
 * The ground and water, painted once into a few large canvases (one texture per 16 x 16 cells)
 * and drawn as plain sprites: a handful of draw calls for the whole map, and no per-frame work.
 * When water or ground changes (a dam goes in), only the cells within reach of the change are
 * repainted and only their chunks re-uploaded.
 */
export class TerrainLayer {
  readonly container = new Container();
  private chunks: Chunk[] = [];
  private chunksPerRow = 0;
  private grid: TerrainGrid | undefined;

  constructor(
    private readonly painter: TerrainPainter,
    private readonly sheets: ReadonlyMap<string, CanvasImageSource>,
    private readonly decals: ReadonlyMap<string, CanvasImageSource>,
  ) {}

  /** Paints the whole map from scratch. */
  build(grid: TerrainGrid): void {
    this.destroyChunks();
    this.grid = grid;
    const tile = this.painter.tileSize;
    this.chunksPerRow = Math.ceil(grid.width / CHUNK_CELLS);
    const rows = Math.ceil(grid.height / CHUNK_CELLS);
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < this.chunksPerRow; cx++) {
        const cells = { w: Math.min(CHUNK_CELLS, grid.width - cx * CHUNK_CELLS), h: Math.min(CHUNK_CELLS, grid.height - cy * CHUNK_CELLS) };
        const canvas = document.createElement('canvas');
        canvas.width = cells.w * tile;
        canvas.height = cells.h * tile;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('2D canvas is not available');
        context.imageSmoothingEnabled = false;
        const chunk: Chunk = { cx, cy, canvas, context, texture: Texture.from(canvas) };
        chunk.texture.source.scaleMode = 'nearest';
        this.paint(chunk, { x0: cx * CHUNK_CELLS, y0: cy * CHUNK_CELLS, x1: cx * CHUNK_CELLS + cells.w, y1: cy * CHUNK_CELLS + cells.h });
        const sprite = new Sprite(chunk.texture);
        sprite.position.set(cx * CHUNK_CELLS * tile, cy * CHUNK_CELLS * tile);
        this.container.addChild(sprite);
        this.chunks.push(chunk);
      }
    }
  }

  /** Repaints around tiles whose ground or water changed. */
  update(changed: readonly TilePoint[]): void {
    const grid = this.grid;
    if (!grid) return;
    const touched = new Set<Chunk>();
    for (const rect of dirtyRegions(changed, grid.width, grid.height, CHUNK_CELLS)) {
      const chunk = this.chunks[Math.floor(rect.y0 / CHUNK_CELLS) * this.chunksPerRow + Math.floor(rect.x0 / CHUNK_CELLS)];
      if (!chunk) continue;
      this.paint(chunk, rect);
      touched.add(chunk);
    }
    for (const chunk of touched) {
      chunk.texture.source.update();
    }
  }

  destroy(): void {
    this.destroyChunks();
    this.container.destroy({ children: true });
  }

  /**
   * Repaints `rect` (cells) of a chunk, clipped to it. Corner tiles straddle cell edges and decals
   * spill right and down, so the operations of one more cell to the left and above are included;
   * the clip keeps everything inside the rectangle.
   */
  private paint(chunk: Chunk, rect: CellRect): void {
    const grid = this.grid;
    if (!grid) return;
    const tile = this.painter.tileSize;
    const originX = chunk.cx * CHUNK_CELLS * tile;
    const originY = chunk.cy * CHUNK_CELLS * tile;
    const ctx = chunk.context;
    const left = rect.x0 * tile - originX;
    const top = rect.y0 * tile - originY;
    const width = (rect.x1 - rect.x0) * tile;
    const height = (rect.y1 - rect.y0) * tile;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, height);
    ctx.clip();
    ctx.clearRect(left, top, width, height);
    const expanded = { x0: Math.max(0, rect.x0 - 1), y0: Math.max(0, rect.y0 - 1), x1: rect.x1, y1: rect.y1 };
    for (const op of this.painter.ops(grid, expanded)) {
      if (op.kind === 'sheet') {
        const sheet = this.sheets.get(op.file);
        if (sheet) ctx.drawImage(sheet, op.sx, op.sy, op.w, op.h, op.x - originX, op.y - originY, op.w, op.h);
      } else {
        const decal = this.decals.get(op.file);
        if (decal) ctx.drawImage(decal, op.x - originX, op.y - originY);
      }
    }
    ctx.restore();
  }

  private destroyChunks(): void {
    for (const chunk of this.chunks) {
      chunk.texture.destroy(true);
    }
    this.chunks = [];
    this.container.removeChildren().forEach((child) => child.destroy());
  }
}
