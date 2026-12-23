// One K-map renderer for 2–6 variables, used by the main view, the grid
// editor and the tutorial.
//
// Layout: up to four variables form a single map with the first half of the
// variables on the rows and the rest on the columns, both in Gray-code order.
// Five and six variables become 2 or 2×2 such maps, selected by A (or AB).
// Adjacent maps differ in one variable, so a group that spans maps is drawn
// once in each.

import { VAR_NAMES } from './solver.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const GRAY = [[0], [0, 1], [0, 1, 3, 2]];

export const LOOP_COLORS = ['#e5484d', '#30a46c', '#0090ff', '#f76b15', '#8e4ec6', '#d6a100', '#e93d82', '#3e63dd', '#12a594', '#a18072'];

export function kmapLayout(numVars) {
    const subBits = Math.max(0, numVars - 4);
    const inner = numVars - subBits;
    const rowBits = inner >> 1;
    const colBits = inner - rowBits;
    return {
        numVars,
        subBits,
        inner,
        rowBits,
        colBits,
        rows: 1 << rowBits,
        cols: 1 << colBits,
        rowCodes: GRAY[rowBits],
        colCodes: GRAY[colBits],
        // Sub-map codes as they are arranged on screen.
        grid: subBits === 0 ? [[0]] : subBits === 1 ? [[0, 1]] : [[0, 1], [2, 3]],
    };
}

export function cellMinterm(L, sub, r, c) {
    return (sub << L.inner) | (L.rowCodes[r] << L.colBits) | L.colCodes[c];
}

function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
}

/** A Gray-code header label: literals with overlines, then the bit code. */
function codeLabel(names, code) {
    const frag = document.createDocumentFragment();
    const bits = names.length;
    names.forEach((name, i) => {
        const one = (code >> (bits - 1 - i)) & 1;
        frag.append(one ? name : el('span', 'overline', name));
    });
    frag.append(el('sub', null, code.toString(2).padStart(bits, '0')));
    return frag;
}

/**
 * Builds the map(s).
 * @param {object} o
 * @param {number} o.numVars
 * @param {(m: number) => 0|1|2} o.value  0, 1 or don't care (2)
 * @param {boolean} [o.blank]  hide cell values (tutorial step 1)
 * @param {boolean} [o.indices=true]  show the small minterm number in each cell
 * @returns {{ root: HTMLElement, layout, subs: {sub, container, table}[], cells: Map<number, HTMLTableCellElement> }}
 */
export function renderKMap({ numVars, value, blank = false, indices = true }) {
    const L = kmapLayout(numVars);
    const vars = VAR_NAMES.slice(0, numVars);
    const subVars = vars.slice(0, L.subBits);
    const rowVars = vars.slice(L.subBits, L.subBits + L.rowBits);
    const colVars = vars.slice(L.subBits + L.rowBits);

    const root = el('div', `kmap-maps kmap-n${numVars}`);
    root.style.gridTemplateColumns = `repeat(${L.grid[0].length}, auto)`;
    const subs = [];
    const cells = new Map();

    for (const sub of L.grid.flat()) {
        const figure = el('figure', 'kmap-sub');
        if (L.subBits) {
            const caption = el('figcaption', 'kmap-caption');
            caption.append(codeLabel(subVars, sub));
            figure.append(caption);
        }
        const container = el('div', 'kmap-container');
        const table = el('table', 'kmap-table');

        const head = table.createTHead().insertRow();
        const corner = el('th', 'kmap-corner');
        corner.append(el('span', 'kmap-corner-rows', rowVars.join('')), el('span', 'kmap-corner-cols', colVars.join('')));
        head.append(corner);
        for (const code of L.colCodes) {
            const th = el('th', 'kmap-col-label');
            th.append(codeLabel(colVars, code));
            head.append(th);
        }

        const body = table.createTBody();
        for (let r = 0; r < L.rows; r++) {
            const tr = body.insertRow();
            const th = el('th', 'kmap-row-label');
            th.scope = 'row';
            th.append(codeLabel(rowVars, L.rowCodes[r]));
            tr.append(th);
            for (let c = 0; c < L.cols; c++) {
                const m = cellMinterm(L, sub, r, c);
                const td = el('td');
                td.dataset.minterm = m;
                if (indices) td.append(el('span', 'cell-index', String(m)));
                td.append(el('span', 'cell-value'));
                tr.append(td);
                cells.set(m, td);
            }
        }
        container.append(table);
        figure.append(container);
        root.append(figure);
        subs.push({ sub, container, table });
    }

    const map = { root, layout: L, subs, cells };
    setCellValues(map, value, blank);
    return map;
}

const VALUE_CLASS = ['cell-zero', 'cell-one', 'cell-dontcare'];
const VALUE_TEXT = ['0', '1', 'X'];

export function setCellValues(map, value, blank = false) {
    for (const [m, td] of map.cells) {
        const v = value(m);
        td.classList.remove(...VALUE_CLASS);
        td.classList.add(VALUE_CLASS[v]);
        td.querySelector('.cell-value').textContent = blank ? '' : VALUE_TEXT[v];
        td.setAttribute('aria-label', `minterm ${m}: ${['0', '1', "don't care"][v]}`);
    }
}

/**
 * A cyclic run of indices (as a cube occupies along a Gray-coded axis)
 * split into straight segments. Wrap-around halves are "open" at the map
 * edge they continue through.
 */
function segments(indices, size) {
    if (indices.length === size) return [{ from: 0, to: size - 1, openStart: false, openEnd: false }];
    const gap = indices.findIndex((v, i) => i > 0 && v !== indices[i - 1] + 1);
    if (gap < 0) return [{ from: indices[0], to: indices.at(-1), openStart: false, openEnd: false }];
    return [
        { from: 0, to: indices[gap - 1], openStart: true, openEnd: false },
        { from: indices[gap], to: size - 1, openStart: false, openEnd: true },
    ];
}

/**
 * A rounded rectangle path with any sides left open. Open sides are not
 * drawn, so the loop visibly runs off the edge of the map.
 */
function loopPath(x, y, w, h, radius, open) {
    const r = Math.min(radius, w / 2, h / 2);
    const P = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const closed = [!open.top, !open.right, !open.bottom, !open.left]; // side i: P[i] → P[i+1]
    const toward = (a, b, d) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len];
    };
    const pt = p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    if (closed.every(Boolean)) {
        return `M${pt([x + r, y])}H${(x + w - r).toFixed(1)}Q${pt(P[1])} ${pt([x + w, y + r])}V${(y + h - r).toFixed(1)}Q${pt(P[2])} ${pt([x + w - r, y + h])}H${(x + r).toFixed(1)}Q${pt(P[3])} ${pt([x, y + h - r])}V${(y + r).toFixed(1)}Q${pt(P[0])} ${pt([x + r, y])}Z`;
    }
    let d = '';
    for (let s = 0; s < 4; s++) {
        if (!closed[s] || closed[(s + 3) % 4]) continue; // start each run after an open side
        d += `M${pt(P[s])}`;
        for (let i = s; closed[i]; i = (i + 1) % 4) {
            const corner = P[(i + 1) % 4];
            if (closed[(i + 1) % 4]) {
                d += `L${pt(toward(corner, P[i], r))}Q${pt(corner)} ${pt(toward(corner, P[(i + 2) % 4], r))}`;
            } else {
                d += `L${pt(corner)}`;
                break;
            }
        }
    }
    return d;
}

/** Which rows and columns of sub-map `sub` a cube occupies (empty if none). */
function cubeFootprint(L, cube, sub) {
    const subField = ((1 << L.subBits) - 1) << L.inner;
    if (((sub << L.inner) & cube.mask & subField) !== (cube.value & subField)) return null;
    const rowField = ((1 << L.rowBits) - 1) << L.colBits;
    const colField = (1 << L.colBits) - 1;
    const rows = [];
    const cols = [];
    L.rowCodes.forEach((code, r) => {
        if (((code << L.colBits) & cube.mask & rowField) === (cube.value & rowField)) rows.push(r);
    });
    L.colCodes.forEach((code, c) => {
        if ((code & cube.mask & colField) === (cube.value & colField)) cols.push(c);
    });
    return { rows, cols };
}

/**
 * Draws a loop per cube into every sub-map, replacing earlier loops. Works
 * mid-animation: positions are measured and then divided by the current scale.
 * @param {ReturnType<typeof renderKMap>} map
 * @param {{mask:number, value:number}[]} cubes
 * @param {object} [o]
 * @param {(index: number|null) => void} [o.onHover]
 * @param {number[]} [o.colorIndex]  palette index per cube (default: its position)
 */
export function drawLoops(map, cubes, { onHover, colorIndex } = {}) {
    const L = map.layout;
    for (const { sub, container, table } of map.subs) {
        container.querySelector(':scope > .loop-overlay')?.remove();
        if (!cubes.length) continue;
        const box = container.getBoundingClientRect();
        if (!box.width) continue; // not laid out (hidden)
        const scale = box.width / container.offsetWidth || 1;
        const rows = table.tBodies[0].rows;
        const cellBox = (r, c) => {
            const b = rows[r].cells[c + 1].getBoundingClientRect();
            return { x: (b.left - box.left) / scale, y: (b.top - box.top) / scale, w: b.width / scale, h: b.height / scale };
        };
        const unit = cellBox(0, 0).w;

        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.classList.add('loop-overlay');
        svg.setAttribute('aria-hidden', 'true');

        cubes.forEach((cube, idx) => {
            const fp = cubeFootprint(L, cube, sub);
            if (!fp) return;
            const g = document.createElementNS(SVG_NS, 'g');
            g.classList.add('loop');
            g.dataset.group = idx;
            g.style.setProperty('--loop-color', LOOP_COLORS[(colorIndex?.[idx] ?? idx) % LOOP_COLORS.length]);
            // Stagger insets so loops sharing an edge stay distinguishable.
            const inset = unit * (0.07 + 0.045 * (idx % 4));
            const overshoot = unit * 0.18;
            for (const rs of segments(fp.rows, L.rows)) {
                for (const cs of segments(fp.cols, L.cols)) {
                    const a = cellBox(rs.from, cs.from);
                    const b = cellBox(rs.to, cs.to);
                    const left = cs.openStart ? a.x - overshoot : a.x + inset;
                    const top = rs.openStart ? a.y - overshoot : a.y + inset;
                    const right = cs.openEnd ? b.x + b.w + overshoot : b.x + b.w - inset;
                    const bottom = rs.openEnd ? b.y + b.h + overshoot : b.y + b.h - inset;
                    const open = { top: rs.openStart, bottom: rs.openEnd, left: cs.openStart, right: cs.openEnd };
                    const path = document.createElementNS(SVG_NS, 'path');
                    path.setAttribute('d', loopPath(left, top, right - left, bottom - top, unit * 0.28, open));
                    g.append(path);
                }
            }
            if (onHover) {
                g.addEventListener('pointerenter', () => onHover(idx));
                g.addEventListener('pointerleave', () => onHover(null));
            }
            svg.append(g);
        });
        container.append(svg);
    }
}

/** Highlights one loop (and its cells), or clears with null. */
export function highlightLoop(map, cubes, index) {
    for (const { container } of map.subs) {
        container.querySelectorAll('.loop').forEach(g => g.classList.toggle('active', Number(g.dataset.group) === index));
        container.classList.toggle('has-active-loop', index !== null);
    }
    const members = index === null ? null : cubes[index];
    for (const [m, td] of map.cells) {
        td.classList.toggle('in-group', members !== null && (m & members.mask) === members.value);
    }
}
