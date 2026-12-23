// Circuit simulator and truth table for the minimised expression. Both share
// one "probe" input: toggling inputs, clicking a truth-table row or clicking
// a K-map cell selects the same minterm everywhere.

import { VAR_NAMES } from './solver.js';

function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
}

/**
 * @param {HTMLElement} container  replaced with the simulator and table
 * @param {object} o
 * @param {{mask:number, value:number}[]} o.terms  the minimised cover
 * @param {number} o.numVars
 * @param {number[]} o.dontCares
 * @param {(m: number) => void} [o.onProbe]  called whenever the probe moves
 * @returns {{ probe(m: number): void }}
 */
export function renderCombinational(container, { terms, numVars, dontCares, onProbe }) {
    const size = 1 << numVars;
    const names = VAR_NAMES.slice(0, numVars);
    const output = new Uint8Array(size);
    for (let m = 0; m < size; m++) output[m] = terms.some(t => (m & t.mask) === t.value) ? 1 : 0;
    const dc = new Set(dontCares);
    let current = 0;

    // Simulator
    const sim = el('section', 'simulator');
    sim.append(el('h4', null, 'Simulator'));
    const toggles = el('div', 'sim-inputs');
    const buttons = names.map((name, k) => {
        const b = el('button', 'sim-toggle');
        b.type = 'button';
        b.addEventListener('click', () => probe(current ^ (1 << (numVars - 1 - k))));
        toggles.append(b);
        return b;
    });
    const out = el('div', 'sim-output');
    const outValue = el('span', 'sim-output-value');
    const outNote = el('span', 'sim-output-note');
    out.append(el('span', 'sim-output-label', 'F ='), outValue, outNote);
    sim.append(toggles, out);

    // Truth table
    const tableWrap = el('section', 'truth-table-wrap');
    tableWrap.append(el('h4', null, 'Truth table'));
    const scroller = el('div', 'truth-table-scroll');
    const table = el('table', 'truth-table');
    const headRow = table.createTHead().insertRow();
    for (const h of ['m', ...names, 'F']) headRow.append(el('th', null, h));
    const body = table.createTBody();
    const rows = [];
    for (let m = 0; m < size; m++) {
        const tr = body.insertRow();
        tr.append(el('td', 'tt-index', String(m)));
        for (let k = 0; k < numVars; k++) tr.append(el('td', null, String((m >> (numVars - 1 - k)) & 1)));
        const f = el('td', `tt-out tt-out-${output[m]}`, String(output[m]));
        if (dc.has(m)) {
            tr.classList.add('tt-dc');
            f.title = `Don't care: the minimised circuit outputs ${output[m]}`;
        }
        tr.append(f);
        tr.addEventListener('click', () => probe(m));
        rows.push(tr);
    }
    scroller.append(table);
    tableWrap.append(scroller);

    function probe(m, notify = true) {
        rows[current].classList.remove('current');
        current = m;
        buttons.forEach((b, k) => {
            const bit = (m >> (numVars - 1 - k)) & 1;
            b.textContent = `${names[k]} = ${bit}`;
            b.setAttribute('aria-pressed', String(bit === 1));
        });
        outValue.textContent = String(output[m]);
        outValue.className = `sim-output-value sim-output-${output[m]}`;
        outNote.textContent = dc.has(m) ? `minterm ${m} (don't care)` : `minterm ${m}`;
        rows[m].classList.add('current');
        if (notify) onProbe?.(m);
    }

    container.replaceChildren(sim, tableWrap);
    probe(0, false);
    return { probe };
}
