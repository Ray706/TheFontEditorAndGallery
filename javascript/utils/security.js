/**
 * Security & Error Reporting Utilities
 */

export function sanitizeText(input, maxLen = 100) {
  try {
    if (typeof input !== 'string') return '';
    let s = input.trim().slice(0, maxLen);
    s = s.replace(/[\x00-\x1F\x7F]/g, '');
    return s;
  } catch (_) { return ''; }
}

export function parseSafeJSON(str) {
  try {
    const obj = JSON.parse(str);
    const dangerous = ['__proto__', 'constructor', 'prototype'];
    const check = (o, depth = 0) => {
      if (depth > 10) throw new Error('JSON too deep');
      for (const k in o) {
        if (dangerous.includes(k)) throw new Error('Malicious key');
        const v = o[k];
        if (v && typeof v === 'object') check(v, depth + 1);
      }
    };
    check(obj);
    return obj;
  } catch (e) {
    logError('parseSafeJSON', e);
    throw new Error('Invalid or unsafe JSON');
  }
}

export function showError(msg, error = null) {
  try {
    const toast = document.getElementById('errorToast');
    const span = document.getElementById('errorMsg');
    const detailsContainer = document.getElementById('errorDetailsContainer');
    const stackPre = document.getElementById('errorStack');
    if (!toast || !span || !detailsContainer || !stackPre) return;

    span.textContent = String(msg || 'Unknown error');

    if (error && error.stack) {
      stackPre.textContent = error.stack;
      detailsContainer.style.display = 'block';
    } else {
      detailsContainer.style.display = 'none';
    }

    toast.classList.add('show');
    window._lastErrorMsg = String(msg || 'Unknown error') + (error && error.stack ? `\n\n${error.stack}` : '');
  } catch (_) {}
}

export function hideError() {
  const toast = document.getElementById('errorToast');
  if (toast) toast.classList.remove('show');
}

export function logInfo(message, data) {
  console.log('[INFO]', message, data || '');
}

export function logError(context, error, show = true) {
  const msg = (error && error.message) ? error.message : String(error || 'Unknown error');
  const stack = (error && error.stack) ? error.stack : '';
  console.error('[ERROR]', context, msg, stack);
  if (show) showError(context + ': ' + msg);
  try {
    if (window.websim && window.websim.reportError) {
      window.websim.reportError({ type: context, message: msg, stack });
    }
  } catch (_) {}
}