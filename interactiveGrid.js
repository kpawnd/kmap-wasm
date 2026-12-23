// Click-to-edit K-map. Each click cycles a cell 0 → 1 → X → 0; Shift-click
// or right-click cycles backwards. State is one byte per minterm.

import { renderKMap, setCellValues } from './kmap.js';

export class InteractiveGrid {
    /**
     * @param {HTMLElement} container
     * @param {(state: {minterms: number[], dontCares: number[]}) => void} onChange
     */
    constructor(container, onChange) {
        this.container = container;
        this.onChange = onChange;
        this.numVars = 0;
        this.values = new Uint8Array(64);
        this.map = null;
    }

    /** Shows an editor for numVars variables, pre-filled from the given sets. */
    load(numVars, minterms = [], dontCares = []) {
        this.numVars = numVars;
        this.values = new Uint8Array(1 << numVars);
        for (const m of dontCares) this.values[m] = 2;
        for (const m of minterms) this.values[m] = 1;

        this.map = renderKMap({ numVars, value: m => this.values[m] });
        this.map.root.classList.add('kmap-editor');
        const step = (event, dir) => {
            const td = event.target.closest('td[data-minterm]');
            if (!td) return;
            event.preventDefault();
            const m = Number(td.dataset.minterm);
            this.values[m] = (this.values[m] + (dir < 0 || event.shiftKey ? 2 : 1)) % 3;
            setCellValues(this.map, v => this.values[v]);
            this.onChange(this.state());
        };
        this.map.root.addEventListener('click', e => step(e, 1));
        this.map.root.addEventListener('contextmenu', e => step(e, -1));
        this.container.replaceChildren(this.map.root);
    }

    state() {
        const minterms = [];
        const dontCares = [];
        this.values.forEach((v, m) => {
            if (v === 1) minterms.push(m);
            else if (v === 2) dontCares.push(m);
        });
        return { minterms, dontCares };
    }
}
