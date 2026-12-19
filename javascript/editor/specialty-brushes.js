/**
 * Specialty Brushes and Tools for the Character Editor
 * Contains Spray, Drip, Crayon, and Gradient Brush logic.
 */
import * as DrawingPrimitives from './drawing-primitives.js';

/**
 * Draws a spray can effect at (x, y)
 */
export function drawSpray(x, y, color, pat, radius, density, gridWidth, gridHeight) {
  for (let i = 0; i < density; i++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.random() * radius;
    const rx = Math.floor(x + Math.cos(angle) * dist);
    const ry = Math.floor(y + Math.sin(angle) * dist);
    if (rx >= 0 && rx < gridWidth && ry >= 0 && ry < gridHeight) {
      pat[ry * gridWidth + rx] = color;
    }
  }
}

/**
 * Draws a drip paint effect at (x, y)
 * Enhanced with horizontal pooling and gravity simulation.
 */
export function drawDrip(x, y, color, size, pat, gridWidth, gridHeight) {
  // Main drop
  DrawingPrimitives.drawPoint(x, y, color, size, pat, gridWidth, gridHeight, true);
  
  // Chance to spawn multiple drips from the same point for realism
  const dripCount = Math.random() < 0.15 ? 2 : 1;
  const chance = 0.45;

  for (let d = 0; d < dripCount; d++) {
    if (Math.random() < chance) {
      let dx = Math.floor(x + (Math.random() - 0.5) * (size * 0.8));
      let dy = y + 1;
      
      // Determine max fall distance
      let fallSteps = Math.floor(Math.random() * (gridHeight * 0.4)) + 2;
      
      while (fallSteps > 0 && dy < gridHeight) {
        if (dx >= 0 && dx < gridWidth) {
          // If we hit an existing pixel of the same color, we might "pool" horizontally
          if (pat[dy * gridWidth + dx] === color && Math.random() < 0.3) {
            const poolSide = Math.random() > 0.5 ? 1 : -1;
            if (dx + poolSide >= 0 && dx + poolSide < gridWidth) dx += poolSide;
          }
          
          pat[dy * gridWidth + dx] = color;
        }
        
        // Gravity logic: mostly down, occasional slight wobble
        if (Math.random() < 0.12) {
          dx += (Math.random() > 0.5 ? 1 : -1);
        }
        
        dy++;
        fallSteps--;
        
        // Chance to end drip early if it "runs out of paint"
        if (Math.random() < 0.05) break;
      }
      
      // Horizontal pool at the bottom of the drip
      if (dy < gridHeight && dx >= 0 && dx < gridWidth) {
        if (dx > 0) pat[dy * gridWidth + (dx - 1)] = color;
        if (dx < gridWidth - 1) pat[dy * gridWidth + (dx + 1)] = color;
      }
    }
  }
}

/**
 * Draws a single point of a gradient brush
 */
export function drawGradientPoint(x, y, size, pat, gridWidth, gridHeight, type, stops) {
  if (!stops || stops.length === 0) return;
  
  const r = (size - 1) / 2;
  const startX = Math.floor(x - r);
  const startY = Math.floor(y - r);
  const endX = Math.ceil(x + r);
  const endY = Math.ceil(y + r);

  for (let ny = startY; ny <= endY; ny++) {
    for (let nx = startX; nx <= endX; nx++) {
      if (nx >= 0 && nx < gridWidth && ny >= 0 && ny < gridHeight) {
        const dist = Math.sqrt(Math.pow(nx - x, 2) + Math.pow(ny - y, 2));
        if (dist <= r + 0.1) {
          let t = 0;
          if (type === 'linear-v') t = ny / (gridHeight - 1 || 1);
          else if (type === 'linear-h') t = nx / (gridWidth - 1 || 1);
          else if (type === 'radial') {
            const cx = gridWidth / 2, cy = gridHeight / 2;
            const d = Math.sqrt(Math.pow(nx - cx, 2) + Math.pow(ny - cy, 2));
            const maxD = Math.sqrt(Math.pow(gridWidth/2, 2) + Math.pow(gridHeight/2, 2));
            t = d / maxD;
          }
          t = Math.max(0, Math.min(1, t));
          const stopIndex = Math.min(stops.length - 1, Math.floor(t * stops.length));
          pat[ny * gridWidth + nx] = stops[stopIndex];
        }
      }
    }
  }
}

/**
 * Generates a random 4x4 crayon texture pattern
 */
export function generateCrayonPattern() {
  return Array.from({ length: 16 }, () => Math.random() > 0.5);
}

/**
 * Noise brush for dithered textures
 */
export function drawNoise(x, y, color, size, pat, gridWidth, gridHeight, density = 0.5) {
  const r = (size - 1) / 2;
  for (let ny = Math.floor(y - r); ny <= Math.ceil(y + r); ny++) {
    for (let nx = Math.floor(x - r); nx <= Math.ceil(x + r); nx++) {
      if (nx >= 0 && nx < gridWidth && ny >= 0 && ny < gridHeight) {
        const dist = Math.sqrt(Math.pow(nx - x, 2) + Math.pow(ny - y, 2));
        if (dist <= r + 0.1 && Math.random() < density) {
          pat[ny * gridWidth + nx] = color;
        }
      }
    }
  }
}