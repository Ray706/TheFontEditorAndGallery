/**
 * Filling Algorithms for the Character Editor
 * Contains flood fill, pattern fill, and gradient fill logic.
 */

/**
 * Standard flood fill
 */
export function floodFill(startX, startY, color, pat, gridWidth, gridHeight) {
  const idx = (x, y) => y * gridWidth + x;
  const targetColor = pat[idx(startX, startY)];
  if (targetColor === color) return;
  
  const stack = [[startX, startY]];
  const visited = new Set();
  
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
    
    const currentIdx = idx(x, y);
    if (visited.has(currentIdx)) continue;
    
    if (pat[currentIdx] === targetColor) {
      visited.add(currentIdx);
      pat[currentIdx] = color;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }
}

/**
 * Multi-color Pattern-based flood fill
 */
export function floodFillPattern(startX, startY, pat, gridWidth, gridHeight, fillPattern) {
  const idx = (x, y) => y * gridWidth + x;
  const targetColor = pat[idx(startX, startY)];
  
  const stack = [[startX, startY]];
  const visited = new Set();
  
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
    
    const curIdx = idx(x, y);
    if (visited.has(curIdx)) continue;
    
    if (pat[curIdx] === targetColor) {
      visited.add(curIdx);
      const px = x % fillPattern.width;
      const py = y % fillPattern.height;
      pat[curIdx] = fillPattern.pixels[py * fillPattern.width + px];
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }
}

/**
 * Procedural Texture Fill
 */
export function floodFillTexture(startX, startY, pat, gridWidth, gridHeight, type, stops) {
    const idx = (x, y) => y * gridWidth + x;
    const targetColor = pat[idx(startX, startY)];
    if (!stops || stops.length === 0) return;

    const stack = [[startX, startY]];
    const filledIndices = new Set();
    const visited = new Set();

    while (stack.length > 0) {
        const [x, y] = stack.pop();
        if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
        const currentIdx = idx(x, y);
        if (visited.has(currentIdx)) continue;
        visited.add(currentIdx);
        if (pat[currentIdx] === targetColor) {
            filledIndices.add(currentIdx);
            stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
        }
    }

    const getTextureVal = (x, y) => {
        let t = 0;
        if (type === 'marble') {
            t = (Math.sin(x * 0.3 + Math.sin(y * 0.5) * 3) + 1) / 2;
        } else if (type === 'wood') {
            const dx = x - gridWidth / 2, dy = y - gridHeight / 2;
            const dist = Math.sqrt(dx * dx + dy * dy);
            t = (Math.sin(dist * 0.8 + Math.atan2(dy, dx) * 0.5) + 1) / 2;
        } else if (type === 'hatch') {
            t = (x + y) % 4 === 0 ? 0 : 1;
        } else if (type === 'check') {
            t = (Math.floor(x/2) + Math.floor(y/2)) % 2 === 0 ? 0 : 1;
        } else if (type === 'b2') {
            t = [0, 2, 3, 1][(y % 2) * 2 + (x % 2)] / 4;
        } else if (type === 'b4') {
            const b4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
            t = b4[(y % 4) * 4 + (x % 4)] / 16;
        }
        const sIdx = Math.min(stops.length - 1, Math.floor(t * stops.length));
        return stops[sIdx];
    };

    for (const index of filledIndices) {
        pat[index] = getTextureVal(index % gridWidth, Math.floor(index / gridWidth));
    }
}

export function drawTextureAt(x, y, size, pat, gridWidth, gridHeight, type, stops) {
    const r = (size - 1) / 2;
    for (let ny = Math.floor(y - r); ny <= Math.ceil(y + r); ny++) {
        for (let nx = Math.floor(x - r); nx <= Math.ceil(x + r); nx++) {
            if (nx >= 0 && nx < gridWidth && ny >= 0 && ny < gridHeight) {
                const dist = Math.sqrt(Math.pow(nx - x, 2) + Math.pow(ny - y, 2));
                if (dist <= r + 0.1) {
                    let t = 0;
                    if (type === 'marble') t = (Math.sin(nx * 0.3 + Math.sin(ny * 0.5) * 3) + 1) / 2;
                    else if (type === 'wood') {
                        const dx = nx - gridWidth/2, dy = ny - gridHeight/2;
                        t = (Math.sin(Math.sqrt(dx*dx+dy*dy) * 0.8) + 1) / 2;
                    } else if (type === 'hatch') t = (nx + ny) % 4 === 0 ? 0 : 1;
                    else if (type === 'check') t = (Math.floor(nx/2) + Math.floor(ny/2)) % 2 === 0 ? 0 : 1;
                    else if (type === 'b2') t = [0, 2, 3, 1][(ny % 2) * 2 + (nx % 2)] / 4;
                    else if (type === 'b4') t = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][(ny % 4) * 4 + (nx % 4)] / 16;

                    const sIdx = Math.min(stops.length - 1, Math.floor(t * stops.length));
                    pat[ny * gridWidth + nx] = stops[sIdx];
                }
            }
        }
    }
}

/**
 * Gradient flood fill
 */
export function floodFillGradient(startX, startY, pat, gridWidth, gridHeight, gradientType, stops) {
  const idx = (x, y) => y * gridWidth + x;
  const targetColor = pat[idx(startX, startY)];

  if (!stops || stops.length < 1) return;
  if (stops.length === 1) {
    floodFill(startX, startY, stops[0], pat, gridWidth, gridHeight);
    return;
  }
  
  const stack = [[startX, startY]];
  const filledIndices = new Set();
  const visited = new Set();
  
  let minX = startX, maxX = startX, minY = startY, maxY = startY;

  // First pass: find connected area and its bounds
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) continue;
    
    const currentIdx = idx(x, y);
    if (visited.has(currentIdx)) continue;
    visited.add(currentIdx);
    
    if (pat[currentIdx] === targetColor) {
      filledIndices.add(currentIdx);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }

  // Second pass: apply gradient based on bounds
  const rangeX = (maxX - minX) || 1;
  const rangeY = (maxY - minY) || 1;
  const centerX = minX + rangeX / 2;
  const centerY = minY + rangeY / 2;
  const maxDist = Math.sqrt(Math.pow(rangeX/2, 2) + Math.pow(rangeY/2, 2)) || 1;

  for (const index of filledIndices) {
    const x = index % gridWidth;
    const y = Math.floor(index / gridWidth);
    let t = 0;

    if (gradientType === 'linear-v') t = (y - minY) / rangeY;
    else if (gradientType === 'linear-h') t = (x - minX) / rangeX;
    else if (gradientType === 'radial') {
      const dist = Math.sqrt(Math.pow(x - centerX, 2) + Math.pow(y - centerY, 2));
      t = Math.min(1, dist / maxDist);
    }
    
    t = Math.max(0, Math.min(1, t));

    const stopIndex = Math.min(stops.length - 1, Math.floor(t * stops.length));
    pat[index] = stops[stopIndex];
  }
}