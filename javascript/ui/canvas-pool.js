/**
 * Canvas Pooling Utility to reduce memory pressure and DOM thrashing
 */
export const CanvasPool = {
  pool: [],
  /**
   * Get a canvas from the pool or create a new one
   * @returns {HTMLCanvasElement}
   */
  get() {
    return this.pool.pop() || document.createElement('canvas');
  },
  /**
   * Release a canvas back to the pool
   * @param {HTMLCanvasElement} canvas 
   */
  release(canvas) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 1; canvas.height = 1; // Shrink memory usage
    this.pool.push(canvas);
  }
};