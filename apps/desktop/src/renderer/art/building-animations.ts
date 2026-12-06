/** Chooses a looping frame, including for times before the start of the clock. */
export function animationFrame(animation: { readonly frames: number; readonly frameMs: number }, timeMs: number): number {
  const frame = Math.floor(timeMs / animation.frameMs) % animation.frames;
  return (frame + animation.frames) % animation.frames;
}

/** Finds one frame in a horizontal building strip. */
export function animationRect(animation: { readonly frameSize: readonly [number, number] }, frameIndex: number): { sx: number; sy: number; w: number; h: number } {
  const [w, h] = animation.frameSize;
  return { sx: frameIndex * w, sy: 0, w, h };
}

/** Gives each feature and animation pair a stable starting frame. */
export function animationPhase(featureId: string, animationId: string, frames: number): number {
  let hash = 2166136261;
  for (const character of JSON.stringify([featureId, animationId])) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 16777619);
  }
  return (hash >>> 0) % frames;
}
