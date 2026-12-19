/**
 * Drawing Primitives for the Character Editor
 * Contains low-level pixel manipulation logic for lines and shapes.
 */

/**
 * Draws a single point (or brush stroke) on the pattern with various shapes
 */
export function drawPoint(x, y, color, size, pat, gridWidth, gridHeight, shape = 'round', crayonPattern = null, nibPattern = null, maskColor = null) {
  let startX, startY, endX, endY, r;
  if (shape === 'custom' && nibPattern) {
    startX = Math.floor(x - nibPattern.width / 2);
    startY = Math.floor(y - nibPattern.height / 2);
    endX = startX + nibPattern.width;
    endY = startY + nibPattern.height;
  } else {
    r = (size - 1) / 2;
    startX = Math.floor(x - r);
    startY = Math.floor(y - r);
    endX = Math.ceil(x + r);
    endY = Math.ceil(y + r);
  }

  for (let ny = startY; ny <= endY; ny++) {
    for (let nx = startX; nx <= endX; nx++) {
      if (nx >= 0 && nx < gridWidth && ny >= 0 && ny < gridHeight) {
        let inside = false;
        
        if (shape === 'round') {
          const dist = Math.sqrt(Math.pow(nx - x, 2) + Math.pow(ny - y, 2));
          inside = dist <= r + 0.1;
        } else if (shape === 'square') {
          inside = true;
        } else if (shape === 'diamond') {
          const dist = Math.abs(nx - x) + Math.abs(ny - y);
          inside = dist <= r + 0.1;
        } else if (shape === 'calligraphic') {
          // Angled stroke (45 degrees)
          const localX = nx - x;
          const localY = ny - y;
          const rotatedX = (localX - localY) / Math.sqrt(2);
          const rotatedY = (localX + localY) / Math.sqrt(2);
          inside = Math.abs(rotatedX) <= r + 0.1 && Math.abs(rotatedY) <= 0.6;
        } else if (shape === 'custom' && nibPattern) {
          const nx_rel = nx - startX, ny_rel = ny - startY;
          if (nx_rel >= 0 && nx_rel < nibPattern.width && ny_rel >= 0 && ny_rel < nibPattern.height) {
            inside = !!nibPattern.pixels[ny_rel * nibPattern.width + nx_rel];
          }
        }

        if (inside) {
          if (maskColor !== null) {
             const currentVal = pat[ny * gridWidth + nx];
             if (currentVal !== maskColor) {
               inside = false;
             }
          }
        }

        if (inside) {
          if (crayonPattern) {
            const px = nx % 4, py = ny % 4;
            if (crayonPattern[py * 4 + px]) {
              pat[ny * gridWidth + nx] = color;
            }
          } else {
            pat[ny * gridWidth + nx] = color;
          }
        }
      }
    }
  }
}

/**
 * Bresenham's line algorithm with brush size interpolation
 */
export function drawInterpolatedLine(x0, y0, x1, y1, color, size, pat, gridWidth, gridHeight, shape, mode, options = {}) {
  let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  let dy = Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = (dx > dy ? dx : -dy) / 2;
  
  while (true) {
    if (mode === 'drip' && options.drawDrip) {
      options.drawDrip(x0, y0, color, size, pat, gridWidth, gridHeight);
    } else if (mode === 'gradientBrush' && options.drawGradientPoint) {
      options.drawGradientPoint(x0, y0, size, pat, gridWidth, gridHeight);
    } else if (mode === 'noise' && options.drawNoise) {
      options.drawNoise(x0, y0, color, size, pat, gridWidth, gridHeight);
    } else if (mode === 'textureFill' && options.drawTexture) {
      options.drawTexture(x0, y0, size, pat, gridWidth, gridHeight);
    } else {
      drawPoint(x0, y0, color, size, pat, gridWidth, gridHeight, shape, mode === 'crayon' ? options.crayonPattern : null, options.nibPattern, options.maskColor);
    }
    
    if (x0 === x1 && y0 === y1) break;
    let e2 = err;
    if (e2 > -dx) { err -= dy; x0 += sx; }
    if (e2 < dy) { err += dx; y0 += sy; }
  }
}

/**
 * Standard line drawing
 */
export function drawLine(x0, y0, x1, y1, color, pat, gridWidth, gridHeight, width = 1, shape = 'round') {
  let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  let dy = Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = (dx > dy ? dx : -dy) / 2;
  while (true) {
    drawPoint(x0, y0, color, width, pat, gridWidth, gridHeight, shape);
    if (x0 === x1 && y0 === y1) break;
    let e2 = err;
    if (e2 > -dx) { err -= dy; x0 += sx; }
    if (e2 < dy) { err += dx; y0 += sy; }
  }
}

/**
 * Rectangle drawing with fill modes
 */
export function drawRect(x0, y0, x1, y1, color, pat, gridWidth, gridHeight, options = {}) {
  const { width = 1, mode = 'outline', secondaryColor = 0 } = options;
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
      
      const isHEdge = (y < minY + width) || (y > maxY - width);
      const isVEdge = (x < minX + width) || (x > maxX - width);
      const isEdge = isHEdge || isVEdge;
      
      if (mode === 'solid') {
        pat[y * gridWidth + x] = color;
      } else if (mode === 'both') {
        pat[y * gridWidth + x] = isEdge ? color : secondaryColor;
      } else if (isEdge) {
        pat[y * gridWidth + x] = color;
      }
    }
  }
}

/**
 * Circle drawing
 */
export function drawCircle(x0, y0, x1, y1, color, pat, gridWidth, gridHeight, options = {}) {
  const { width = 1, mode = 'outline', secondaryColor = 0 } = options;
  const dx = x1 - x0, dy = y1 - y0;
  const r = Math.sqrt(dx * dx + dy * dy);
  
  const minX = Math.floor(x0 - r), maxX = Math.ceil(x0 + r);
  const minY = Math.floor(y0 - r), maxY = Math.ceil(y0 + r);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
      const dist = Math.sqrt(Math.pow(x - x0, 2) + Math.pow(y - y0, 2));
      const isEdge = dist <= r + 0.5 && dist >= r - width + 0.5;
      const isInside = dist < r - width + 0.5;

      if (mode === 'solid') {
        if (dist <= r + 0.5) pat[y * gridWidth + x] = color;
      } else if (mode === 'both') {
        if (isEdge) pat[y * gridWidth + x] = color;
        else if (isInside) pat[y * gridWidth + x] = secondaryColor;
      } else if (isEdge) {
        pat[y * gridWidth + x] = color;
      }
    }
  }
}

/**
 * Oval drawing
 */
export function drawOval(x0, y0, x1, y1, color, pat, gridWidth, gridHeight, options = {}) {
  const { width = 1, mode = 'outline', secondaryColor = 0 } = options;
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  const rx = (maxX - minX) / 2, ry = (maxY - minY) / 2;
  const cx = minX + rx, cy = minY + ry;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
      const dx = x - cx, dy = y - cy;
      const dist = (dx * dx) / (rx * rx || 0.1) + (dy * dy) / (ry * ry || 0.1);
      
      const isInsideOuter = dist <= 1.05;
      const irx = Math.max(0.1, rx - width), iry = Math.max(0.1, ry - width);
      const idist = (dx * dx) / (irx * irx) + (dy * dy) / (iry * iry);
      const isInsideInner = idist <= 1.0;
      const isEdge = isInsideOuter && !isInsideInner;

      if (mode === 'solid') {
        if (isInsideOuter) pat[y * gridWidth + x] = color;
      } else if (mode === 'both') {
        if (isEdge) pat[y * gridWidth + x] = color;
        else if (isInsideInner) pat[y * gridWidth + x] = secondaryColor;
      } else if (isEdge) {
        pat[y * gridWidth + x] = color;
      }
    }
  }
}