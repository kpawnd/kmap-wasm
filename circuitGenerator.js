// Two-level gate diagram (NOT → AND → OR) for a minimised SOP, drawn with
// Mermaid. Mermaid weighs ~1 MB, so it is imported only when the first
// circuit is drawn rather than with the page.

import { VAR_NAMES } from './solver.js';

const MERMAID_URL = 'https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.esm.min.mjs';
let mermaidPromise = null;
let renderSeq = 0;

/** The Mermaid flowchart source for `terms`, or null for a constant. */
export function circuitDefinition(terms, numVars) {
    if (!terms.length || terms.some(t => t.literals.length === 0)) return null;
    const names = VAR_NAMES.slice(0, numVars);
    const used = new Set();
    const negated = new Set();
    for (const t of terms) {
        for (const l of t.literals) {
            used.add(l.name);
            if (l.negated) negated.add(l.name);
        }
    }
    const lines = ['flowchart LR'];
    for (const v of names.filter(n => used.has(n))) lines.push(`  in${v}(["${v}"])`);
    for (const v of names.filter(n => negated.has(n))) lines.push(`  not${v}{{"NOT"}}`, `  in${v} --> not${v}`);
    const source = l => (l.negated ? `not${l.name}` : `in${l.name}`);

    // A one-literal term needs no AND gate; a one-term sum needs no OR gate.
    const outputs = terms.map((t, i) => {
        if (t.literals.length === 1) return source(t.literals[0]);
        lines.push(`  and${i}["AND<br/>${t.text}"]`);
        for (const l of t.literals) lines.push(`  ${source(l)} --> and${i}`);
        return `and${i}`;
    });
    lines.push('  out(["F"])');
    if (outputs.length === 1) {
        lines.push(`  ${outputs[0]} --> out`);
    } else {
        lines.push('  or(("OR"))');
        for (const o of outputs) lines.push(`  ${o} --> or`);
        lines.push('  or --> out');
    }
    return lines.join('\n');
}

function themeConfig() {
    const css = getComputedStyle(document.documentElement);
    const v = name => css.getPropertyValue(name).trim();
    return {
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        flowchart: { curve: 'basis', padding: 12 },
        themeVariables: {
            fontFamily: getComputedStyle(document.body).fontFamily,
            fontSize: '13px',
            primaryColor: v('--color-bg'),
            primaryTextColor: v('--color-text'),
            primaryBorderColor: v('--color-primary'),
            lineColor: v('--color-primary'),
        },
    };
}

function message(container, text, className = 'circuit-message') {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    container.replaceChildren(p);
}

/**
 * Renders the circuit into `container`, replacing its contents. A newer
 * call supersedes a pending one. Picks up the current theme's colours.
 */
export async function renderCircuit(container, terms, numVars) {
    const seq = ++renderSeq;
    const def = circuitDefinition(terms, numVars);
    if (def === null) {
        message(container, `F = ${terms.length ? 1 : 0} (constant, no gates needed)`);
        return;
    }
    if (!container.querySelector('svg')) message(container, 'Drawing circuit…');
    try {
        mermaidPromise ??= import(MERMAID_URL).then(m => m.default);
        const mermaid = await mermaidPromise;
        if (seq !== renderSeq) return;
        mermaid.initialize(themeConfig());
        const { svg } = await mermaid.render(`circuit-svg-${seq}`, def);
        if (seq !== renderSeq) return;
        container.innerHTML = svg; // Mermaid output from our own definition (strict mode)
    } catch (err) {
        mermaidPromise = null;
        if (seq !== renderSeq) return;
        console.error('Circuit rendering failed:', err);
        message(container, 'The circuit diagram could not be loaded (offline?). The expression and truth table are unaffected.', 'circuit-message error');
    }
}
