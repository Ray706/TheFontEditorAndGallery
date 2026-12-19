/**
 * Common Utility Helpers
 */

export function forEachCell(width, height, callback) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      callback(x, y, y * width + x);
    }
  }
}

export function uint8ArrayToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}