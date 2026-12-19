/**
 * State Observer Utility
 * Provides a pub/sub mechanism to decouple state changes from UI rendering.
 */
export const StateObserver = {
  listeners: {},

  /**
   * Subscribe to a specific state event
   * @param {string} event - 'font-update', 'palette-update', 'dimensions-update', etc.
   * @param {Function} callback 
   * @returns {Function} Unsubscribe function
   */
  subscribe(event, callback) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(callback);
    return () => {
      this.listeners[event] = this.listeners[event].filter(cb => cb !== callback);
    };
  },

  /**
   * Notify all subscribers of an event
   */
  notify(event, data) {
    if (this.listeners[event]) {
      this.listeners[event].forEach(cb => {
        try { cb(data); } catch (e) { console.error(`Observer error [${event}]:`, e); }
      });
    }
  }
};