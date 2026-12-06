// Horizontal strips drawn over a building using its image-relative offset.
export function animationFrame(animation, timeMs) {
  const frame = Math.floor(timeMs / animation.frameMs) % animation.frames;
  return (frame + animation.frames) % animation.frames;
}

export function animationRect(animation, frameIndex) {
  const [w, h] = animation.frameSize;
  return { sx: frameIndex * w, sy: 0, w, h };
}
