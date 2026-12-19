/**
 * Character Transformation Operations
 * Contains logic for flipping, rotating, and nudging character patterns.
 */

/**
 * Flips a pattern horizontally
 */
export function mirrorH(pat, width, height) {
  const newPat = [...pat];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < Math.floor(width / 2); x++) {
      const l = y * width + x;
      const r = y * width + (width - 1 - x);
      [newPat[l], newPat[r]] = [newPat[r], newPat[l]];
    }
  }
  return newPat;
}

/**
 * Flips a pattern vertically
 */
export function mirrorV(pat, width, height) {
  const newPat = [...pat];
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < Math.floor(height / 2); y++) {
      const t = y * width + x;
      const b = (height - 1 - y) * width + x;
      [newPat[t], newPat[b]] = [newPat[b], newPat[t]];
    }
  }
  return newPat;
}

/**
 * Rotates a pattern 90 degrees clockwise (requires square grid)
 */
export function rotate90CW(pat, width, height) {
  if (width !== height) return [...pat];
  const newPat = new Array(pat.length).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = width - 1 - y;
      const ny = x;
      newPat[ny * width + nx] = pat[y * width + x];
    }
  }
  return newPat;
}

/**
 * Rotates a pattern 90 degrees counter-clockwise (requires square grid)
 */
export function rotate90CCW(pat, width, height) {
  if (width !== height) return [...pat];
  const newPat = new Array(pat.length).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = y;
      const ny = width - 1 - x;
      newPat[ny * width + nx] = pat[y * width + x];
    }
  }
  return newPat;
}

/**
 * Nudges a pattern in a specified direction
 */
export function nudge(pat, width, height, direction, amount) {
  const newPat = new Array(width * height).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const val = pat[y * width + x];
      if (val !== 0 && val !== false) {
        let nx = x, ny = y;
        switch (direction) {
          case 'up':    ny -= amount; break;
          case 'down':  ny += amount; break;
          case 'left':  nx -= amount; break;
          case 'right': nx += amount; break;
        }
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          newPat[ny * width + nx] = val;
        }
      }
    }
  }
  return newPat;
}

/**
 * Automatically shifts pixels to the far left of the grid
 */
export function autoNudgeLeft(pat, width, height) {
  let minX = width;
  let hasPixels = false;
  
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pat[y * width + x] !== 0 && pat[y * width + x] !== false) {
        if (x < minX) minX = x;
        hasPixels = true;
      }
    }
  }

  if (!hasPixels || minX === 0) return [...pat];
  return nudge(pat, width, height, 'left', minX);
}