/**
 * Nib Editor Module
 * Allows users to define custom pixel patterns for brushes.
 */
import { state } from '../core/state.js';

export function renderNibGrid() {
    const grid = document.getElementById('nibGrid');
    if (!grid) return;
    const nib = state.editor.nibPattern;
    grid.style.setProperty('--grid-size', nib.width);
    grid.innerHTML = '';
    
    const containerSize = 250;
    const cellSize = Math.floor(containerSize / nib.width);
    grid.style.width = `${nib.width * cellSize}px`;
    grid.style.height = `${nib.height * cellSize}px`;

    for (let i = 0; i < nib.pixels.length; i++) {
        const cell = document.createElement('div');
        cell.className = 'editor-pixel';
        cell.style.background = nib.pixels[i] ? '#000' : '#fff';
        cell.style.border = '1px solid #eee';
        cell.onclick = () => {
            nib.pixels[i] = nib.pixels[i] ? 0 : 1;
            renderNibGrid();
        };
        grid.appendChild(cell);
    }
}

export function open() {
    document.getElementById('nibSizeInput').value = state.editor.nibPattern.width;
    renderNibGrid();
    document.getElementById('nibModal').classList.add('show');
}

export function setSize() {
    const s = parseInt(document.getElementById('nibSizeInput').value) || 3;
    const size = Math.max(1, Math.min(8, s));
    const old = state.editor.nibPattern;
    const next = new Array(size * size).fill(0);
    for (let y = 0; y < Math.min(size, old.height); y++) {
        for (let x = 0; x < Math.min(size, old.width); x++) {
            next[y * size + x] = old.pixels[y * old.width + x];
        }
    }
    state.editor.nibPattern = { width: size, height: size, pixels: next };
    renderNibGrid();
}