import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import type { VillagerId } from '@agent-village/protocol';
import type { FrameRef } from '../art/look-composer.js';
import type { SheetDirection } from '../art/manifest.js';
import {
  APPEAR_MS,
  GHOST_ALPHA,
  GHOST_GLOW_ALPHA,
  GHOST_GLOW_TINT,
  GHOST_SCALE,
  GHOST_TINT,
  MAX_DRAWN_GHOSTS,
  appearPose,
  bobOffset,
  drawnGhosts,
  easeToward,
  followTargets,
  ghostDepth,
  isSettled,
  mergePose,
  recordTrail,
  type GhostPose,
} from '../game/ghost-motion.js';
import { TILE_PX, VILLAGER_BODY, type Vec2 } from '../game/world-geometry.js';
import type { ViewBounds } from './tall-trees.js';

/** The villager a set of ghosts follows, as drawn this frame. */
export interface GhostOwner {
  readonly feet: Vec2;
  /** Pixels the villager is raised (while carried); its ghosts rise with it. */
  readonly lift: number;
  /** Drawn in front of everything (while carried); so are its ghosts. */
  readonly onTop: boolean;
  readonly facing: SheetDirection;
  /** The villager's picture without its ground shadow, which the ghost wears. */
  readonly frame: FrameRef | undefined;
}

/** A ghost under the pointer, and where its head is for placing a card over it. */
export interface GhostHit {
  readonly villagerId: VillagerId;
  readonly subagentId: string;
  readonly head: Vec2;
}

interface Ghost {
  readonly container: Container;
  readonly sprite: Sprite;
  /** The same picture again, added as light, so the ghost glows pale instead of looking like a dim villager. */
  readonly glow: Sprite;
  badge: Graphics | undefined;
  badgeCount: number;
  phase: 'appearing' | 'following' | 'merging';
  since: number;
  /** Where it floats when following, eased toward its spot. */
  at: Vec2;
  /** Where the hop into the villager starts. */
  from: Vec2;
  /** Put straight on its spot next time it is drawn (it was off screen). */
  snap: boolean;
  frame: FrameRef | undefined;
  readonly bobPhase: number;
  /** Feet and size as last drawn, for hit testing; undefined while hidden or merging. */
  shown: { readonly x: number; readonly y: number; readonly scale: number } | undefined;
}

interface Follower {
  feet: Vec2;
  lift: number;
  onTop: boolean;
  facing: SheetDirection;
  frame: FrameRef | undefined;
  running: readonly string[];
  /** Told about this frame; a villager no longer drawn loses its ghosts. */
  followed: boolean;
  readonly trail: Vec2[];
  readonly ghosts: Map<string, Ghost>;
}

/** Ghosts float this far above the ground, in world pixels, before bobbing. */
const HOVER_PX = 4;
/** The hop lands this far up the villager's body from its feet. */
const MERGE_INTO_PX = 14;
/** Ghosts of a villager this far outside the view (in world pixels) are not drawn or moved. */
const CULL_MARGIN = 2 * TILE_PX;

/** 3 by 5 pixel glyphs for the "+N" badge. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '+': ['000', '010', '111', '010', '000'],
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
};

/**
 * The ghosts of villagers' subagents: pale copies of the villager's own sprite that slip out of
 * it, float behind it and hop back in when their subagent is done. A view of agent state only:
 * nothing here touches the world simulation. Ghosts live in the scene's depth-sorted layer.
 */
export class Ghosts {
  private readonly followers = new Map<VillagerId, Follower>();
  private animating = false;

  constructor(
    private readonly layer: Container,
    private readonly texture: (frame: FrameRef) => Texture,
    /** The depth of a carried villager, which its ghosts sort around. */
    private readonly topDepth: number,
    private readonly colours: { readonly ink: string; readonly paper: string },
  ) {}

  /** True while a ghost is appearing, hopping in or catching up, when the view needs smooth frames. */
  get isAnimating(): boolean {
    return this.animating;
  }

  /** Whether a villager still has ghosts on the way (some may be hopping back in). */
  isFollowing(villagerId: VillagerId): boolean {
    return this.followers.has(villagerId);
  }

  /**
   * Tells the ghosts where their villager is and which subagents it is running, oldest first.
   * Call for every drawn villager each frame; it costs a map lookup for one with no ghosts.
   */
  follow(villagerId: VillagerId, running: readonly string[], owner: GhostOwner): void {
    let follower = this.followers.get(villagerId);
    if (!follower) {
      if (running.length === 0) return;
      follower = { feet: owner.feet, lift: 0, onTop: false, facing: owner.facing, frame: undefined, running, followed: true, trail: [], ghosts: new Map() };
      this.followers.set(villagerId, follower);
    }
    follower.feet = { x: owner.feet.x, y: owner.feet.y };
    follower.lift = owner.lift;
    follower.onTop = owner.onTop;
    follower.facing = owner.facing;
    follower.frame = owner.frame;
    follower.running = running;
    follower.followed = true;
  }

  /** Moves and draws every ghost for this frame. Ghosts of villagers off screen are skipped. */
  update(view: ViewBounds, nowMs: number, deltaMs: number, reducedMotion: boolean): void {
    this.animating = false;
    for (const [villagerId, follower] of this.followers) {
      if (!follower.followed) {
        for (const ghost of follower.ghosts.values()) ghost.container.destroy({ children: true });
        this.followers.delete(villagerId);
        continue;
      }
      follower.followed = false;
      const { drawn, extra } = drawnGhosts(follower.running);
      for (const [id, ghost] of follower.ghosts) {
        if (drawn.includes(id) || ghost.phase === 'merging') continue;
        if (reducedMotion || !ghost.shown) {
          this.remove(follower, id, ghost);
        } else {
          ghost.phase = 'merging';
          ghost.since = nowMs;
          ghost.from = { x: ghost.shown.x, y: ghost.shown.y + follower.lift };
          ghost.shown = undefined;
        }
      }
      for (const id of drawn) {
        if (!follower.ghosts.has(id)) follower.ghosts.set(id, this.create(follower, nowMs, reducedMotion));
      }
      if (follower.ghosts.size === 0) {
        if (follower.running.length === 0) this.followers.delete(villagerId);
        continue;
      }
      const { feet } = follower;
      if (feet.x < view.left - CULL_MARGIN || feet.x > view.right + CULL_MARGIN || feet.y < view.top - CULL_MARGIN || feet.y > view.bottom + CULL_MARGIN) {
        this.hide(follower);
        continue;
      }
      recordTrail(follower.trail, feet);
      const targets = followTargets(feet, follower.trail, follower.facing, drawn.length);
      const into = { x: feet.x, y: feet.y - MERGE_INTO_PX };
      for (const [id, ghost] of follower.ghosts) {
        const slot = drawn.indexOf(id);
        let pose: GhostPose | undefined;
        if (ghost.phase === 'merging') {
          pose = mergePose(ghost.from, into, nowMs - ghost.since, reducedMotion);
          if (!pose) {
            this.remove(follower, id, ghost);
            continue;
          }
          this.animating = true;
        } else {
          const target = targets[slot] ?? feet;
          ghost.at = ghost.snap ? target : easeToward(ghost.at, target, deltaMs, reducedMotion);
          ghost.snap = false;
          if (!isSettled(ghost.at, target)) this.animating = true;
          if (ghost.phase === 'appearing' && nowMs - ghost.since >= APPEAR_MS) ghost.phase = 'following';
          if (ghost.phase === 'appearing') this.animating = true;
          pose = ghost.phase === 'appearing' ? appearPose(feet, ghost.at, nowMs - ghost.since, reducedMotion) : { x: ghost.at.x, y: ghost.at.y, scale: 1, alpha: 1 };
        }
        this.draw(follower, ghost, pose, nowMs, reducedMotion, slot === MAX_DRAWN_GHOSTS - 1 ? extra : 0);
      }
    }
  }

  /** The front-most ghost under a world point. Ghosts hopping in cannot be hovered. */
  ghostAt(point: Vec2): GhostHit | undefined {
    let best: (GhostHit & { readonly depth: number }) | undefined;
    for (const [villagerId, follower] of this.followers) {
      for (const [subagentId, ghost] of follower.ghosts) {
        const shown = ghost.shown;
        if (!shown || (best && ghost.container.zIndex <= best.depth)) continue;
        const halfWidth = (VILLAGER_BODY.width / 2) * shown.scale;
        const top = shown.y - VILLAGER_BODY.height * shown.scale;
        if (point.x < shown.x - halfWidth || point.x > shown.x + halfWidth || point.y < top || point.y > shown.y) continue;
        best = { villagerId, subagentId, head: { x: shown.x, y: top }, depth: ghost.container.zIndex };
      }
    }
    return best ? { villagerId: best.villagerId, subagentId: best.subagentId, head: best.head } : undefined;
  }

  private create(follower: Follower, nowMs: number, reducedMotion: boolean): Ghost {
    const sprite = new Sprite();
    sprite.tint = GHOST_TINT;
    const glow = new Sprite();
    glow.tint = GHOST_GLOW_TINT;
    glow.blendMode = 'add';
    const container = new Container();
    container.addChild(sprite, glow);
    container.visible = false;
    this.layer.addChild(container);
    return {
      container,
      sprite,
      glow,
      badge: undefined,
      badgeCount: 0,
      phase: reducedMotion ? 'following' : 'appearing',
      since: nowMs,
      at: { x: follower.feet.x, y: follower.feet.y },
      from: follower.feet,
      // With reduced motion a ghost simply appears at its spot.
      snap: reducedMotion,
      frame: undefined,
      bobPhase: Math.floor(Math.random() * 1600),
      shown: undefined,
    };
  }

  private draw(follower: Follower, ghost: Ghost, pose: GhostPose, nowMs: number, reducedMotion: boolean, badgeCount: number): void {
    const { container, sprite, glow } = ghost;
    if (follower.frame !== ghost.frame) {
      ghost.frame = follower.frame;
      if (follower.frame) {
        for (const layer of [sprite, glow]) {
          layer.texture = this.texture(follower.frame);
          layer.anchor.set(follower.frame.footX / follower.frame.size, follower.frame.footY / follower.frame.size);
        }
      }
    }
    container.visible = follower.frame !== undefined;
    const merging = ghost.phase === 'merging';
    const float = merging ? 0 : HOVER_PX + bobOffset(nowMs, ghost.bobPhase, reducedMotion);
    const x = Math.round(pose.x);
    const y = Math.round(pose.y);
    container.position.set(x, y - follower.lift);
    const scale = GHOST_SCALE * pose.scale;
    for (const layer of [sprite, glow]) {
      layer.position.set(0, -float);
      layer.scale.set(scale);
    }
    sprite.alpha = GHOST_ALPHA * pose.alpha;
    glow.alpha = GHOST_GLOW_ALPHA * pose.alpha;
    // Hopping in, it is in front of the villager it enters.
    const depth = merging ? Math.round(follower.feet.y) + 0.5 : ghostDepth(y, follower.feet.y);
    const z = follower.onTop ? this.topDepth + Math.sign(depth - follower.feet.y) * 0.5 : depth;
    if (container.zIndex !== z) container.zIndex = z;
    ghost.shown = merging || !container.visible ? undefined : { x, y: y - follower.lift - float, scale };
    this.drawBadge(ghost, badgeCount, -float - Math.round(VILLAGER_BODY.height * scale));
  }

  /** A small dark "+N" tag at the ghost's shoulder, redrawn only when N changes. */
  private drawBadge(ghost: Ghost, count: number, top: number): void {
    if (count === 0) {
      if (ghost.badge) ghost.badge.visible = false;
      return;
    }
    const badge = ghost.badge ?? ghost.container.addChild(new Graphics());
    ghost.badge = badge;
    if (ghost.badgeCount !== count) {
      ghost.badgeCount = count;
      const text = `+${Math.min(count, 99)}`;
      badge.clear();
      badge.rect(0, 0, text.length * 4 + 3, 9).fill({ color: this.colours.ink });
      [...text].forEach((char, index) => {
        (GLYPHS[char] ?? []).forEach((row, ry) => [...row].forEach((on, rx) => on === '1' && badge.rect(2 + index * 4 + rx, 2 + ry, 1, 1)));
      });
      badge.fill({ color: this.colours.paper });
    }
    badge.visible = true;
    badge.position.set(4, top);
  }

  private hide(follower: Follower): void {
    for (const [id, ghost] of follower.ghosts) {
      if (ghost.phase === 'merging') {
        this.remove(follower, id, ghost);
        continue;
      }
      ghost.container.visible = false;
      ghost.shown = undefined;
      ghost.snap = true;
      ghost.phase = 'following';
    }
  }

  private remove(follower: Follower, id: string, ghost: Ghost): void {
    ghost.container.destroy({ children: true });
    follower.ghosts.delete(id);
  }
}
