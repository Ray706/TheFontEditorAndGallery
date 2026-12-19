// Example: Store 8 pixels per byte
function packPattern(pattern) {
  const packed = new Uint8Array(Math.ceil(pattern.length / 8));
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i]) {
      packed[i >> 3] |= (1 << (i & 7));
    }
  }
  return packed;
}

// Extract to utility
function forEachCell(width, height, callback) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      callback(x, y, y * width + x);
    }
  }
}

