/**
 * History Manager for Undo/Redo functionality
 * Optimized with Diff-based storage and TypedArrays for memory efficiency.
 */
export class HistoryManager {
  constructor(maxSize = 100) {
    this.history = [];
    this.index = -1;
    this.maxSize = maxSize;
    this.onUpdate = () => {};
  }

  /**
   * Helper to deep clone or use typed arrays efficiently
   */
  _clone(state) {
    if (state === null || state === undefined) return null;
    if (state instanceof Uint8Array) return new Uint8Array(state);
    if (Array.isArray(state)) {
      // If it's a simple number/bool array (like pixel patterns)
      if (state.length > 0 && (typeof state[0] === 'number' || typeof state[0] === 'boolean')) {
        return new Uint8Array(state);
      }
      return JSON.parse(JSON.stringify(state));
    }
    if (typeof state === 'object') return JSON.parse(JSON.stringify(state));
    return state;
  }

  push(state, description = 'action') {
    if (this.index < this.history.length - 1) {
      this.history = this.history.slice(0, this.index + 1);
    }
    
    const currentState = this._clone(state);
    const prevState = this.getCurrentStateRaw();
    
    let entry = { description };

    // Diff-based optimization for Uint8Array (pixel data)
    if (currentState instanceof Uint8Array && prevState instanceof Uint8Array && currentState.length === prevState.length) {
      const diff = [];
      for (let i = 0; i < currentState.length; i++) {
        if (currentState[i] !== prevState[i]) {
          diff.push(i, currentState[i]); // Store [index, value, index, value...]
        }
      }
      
      // Only store diff if it's much smaller than the full array
      if (diff.length > 0 && diff.length < currentState.length * 0.4) {
        entry.diff = new Uint16Array(diff); // Supports indices up to 65535
      } else {
        entry.state = currentState;
      }
    } else {
      entry.state = currentState;
    }

    this.history.push(entry);

    if (this.history.length > this.maxSize) {
      this.history.shift();
      // Ensure the new base of history is always a full state
      if (this.history.length > 0 && this.history[0].diff && !this.history[0].state) {
        const full = this._resolveState(0);
        this.history[0].state = full;
        delete this.history[0].diff;
      }
    }
    
    this.index = this.history.length - 1;
    this.onUpdate();
  }

  _resolveState(idx) {
    if (idx < 0 || idx >= this.history.length) return null;
    const entry = this.history[idx];
    
    if (entry.state) {
        return this._clone(entry.state);
    }
    
    if (entry.diff) {
      const base = this._resolveState(idx - 1);
      if (!base) return null;
      
      const diff = entry.diff;
      for (let i = 0; i < diff.length; i += 2) {
        base[diff[i]] = diff[i + 1];
      }
      return base;
    }
    return null;
  }

  undo() {
    if (this.canUndo()) {
      this.index--;
      this.onUpdate();
      const res = this._resolveState(this.index);
      return (res instanceof Uint8Array) ? Array.from(res) : res;
    }
    return null;
  }

  redo() {
    if (this.canRedo()) {
      this.index++;
      this.onUpdate();
      const res = this._resolveState(this.index);
      return (res instanceof Uint8Array) ? Array.from(res) : res;
    }
    return null;
  }

  goTo(index) {
    if (index >= 0 && index < this.history.length) {
      this.index = index;
      this.onUpdate();
      const res = this._resolveState(this.index);
      return (res instanceof Uint8Array) ? Array.from(res) : res;
    }
    return null;
  }

  canUndo() { 
    return this.index > 0; 
  }

  canRedo() { 
    return this.index < this.history.length - 1; 
  }

  clear() { 
    this.history = []; 
    this.index = -1; 
    this.onUpdate(); 
  }

  getCurrentState() { 
    if (this.index === -1) return null;
    const res = this._resolveState(this.index);
    return (res instanceof Uint8Array) ? Array.from(res) : res;
  }

  getCurrentStateRaw() {
    if (this.index === -1) return null;
    return this._resolveState(this.index);
  }
}