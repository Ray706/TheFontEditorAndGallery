/**
 * View Manager
 * Handles high-level UI states, modal visibility, and theme application.
 */
import { state } from '../core/state.js';
import { logError } from '../utils/security.js';

export const ViewManager = {
  /**
   * Shows the loading overlay with a message
   */
  showLoading(msg = 'Processing...') {
    const overlay = document.getElementById('loadingOverlay');
    const text = document.getElementById('loadingText');
    if (overlay && text) {
      text.textContent = msg;
      overlay.classList.add('show');
    }
  },

  /**
   * Hides the loading overlay
   */
  hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) overlay.classList.remove('show');
  },

  /**
   * Applies the UI theme (light, dark, system)
   */
  applyUiTheme(theme) {
    const root = document.documentElement;
    if (theme === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
  },

  /**
   * Closes all open modals
   */
  closeAllModals() {
    document.querySelectorAll('.modal').forEach(m => m.classList.remove('show'));
  },

  /**
   * Shows a specific modal by ID
   */
  showModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add('show');
  }
};