// Loads the raw solver module (pkg/kmap_solver.wasm, about 20 KB, no glue
// code) and turns its packed output into plain objects. See src/wasm.rs.

export const VAR_NAMES = ['A', 'B', 'C', 'D', 'E', 'F'];
export const MAX_VARS = 6;

const WASM_URL = new URL('./pkg/kmap_solver.wasm', import.meta.url);

let instancePromise = null;

async function instantiate() {
    if (WebAssembly.instantiateStreaming) {
        try {
            return (await WebAssembly.instantiateStreaming(fetch(WASM_URL), {})).instance;
        } catch {
            // Some servers send the wrong MIME type; fall back to bytes below.
        }
    }
    const bytes = await (await fetch(WASM_URL)).arrayBuffer();
    return (await WebAssembly.instantiate(bytes, {})).instance;
}

/** Resolves once the module is ready; safe to call repeatedly. */
export function loadSolver() {
    instancePromise ??= instantiate().catch(err => {
        instancePromise = null;
        throw err;
    });
    return instancePromise;
}

let exportsRef = null;
loadSolver().then(inst => { exportsRef = inst.exports; }, () => {});

export const isSolverReady = () => exportsRef !== null;

/** Splits a minterm list into the two 32-bit halves of a 64-bit set. */
function halves(list) {
    let lo = 0, hi = 0;
    for (const m of list) {
        if (m < 32) lo |= 1 << m;
        else hi |= 1 << (m - 32);
    }
    return [lo >>> 0, hi >>> 0];
}

/** Every minterm a cube covers, ascending. */
export function cubeMinterms(mask, value, numVars) {
    const out = [];
    for (let m = 0; m < 1 << numVars; m++) {
        if ((m & mask) === value) out.push(m);
    }
    return out;
}

/** Literals of a cube in variable order: [{ name, negated }]. */
export function cubeLiterals(mask, value, numVars) {
    const lits = [];
    for (let k = 0; k < numVars; k++) {
        const bit = 1 << (numVars - 1 - k);
        if (mask & bit) lits.push({ name: VAR_NAMES[k], negated: !(value & bit) });
    }
    return lits;
}

export function cubeText(mask, value, numVars) {
    const lits = cubeLiterals(mask, value, numVars);
    return lits.length ? lits.map(l => l.name + (l.negated ? "'" : '')).join('') : '1';
}

function decodeCube(word, numVars) {
    const mask = word & 0xff;
    const value = (word >>> 8) & 0xff;
    return {
        mask,
        value,
        essential: ((word >>> 16) & 1) === 1,
        literals: cubeLiterals(mask, value, numVars),
        minterms: cubeMinterms(mask, value, numVars),
        text: cubeText(mask, value, numVars),
    };
}

/**
 * Minimises a function exactly. Throws if the module has not loaded or the
 * input is invalid (inputs are validated in JS first, so that is a bug).
 * @returns {{ numVars, terms, primes, expression, exact }}
 */
export function solve(numVars, minterms, dontCares = []) {
    if (!exportsRef) throw new Error('The solver is still loading.');
    const [onLo, onHi] = halves(minterms);
    const [dcLo, dcHi] = halves(dontCares);
    const ptr = exportsRef.kmap_solve(numVars, onLo, onHi, dcLo, dcHi);
    const head = new Uint32Array(exportsRef.memory.buffer, ptr, 4);
    if (head[0] !== 0) {
        throw new Error(head[0] === 1 ? `At most ${MAX_VARS} variables are supported.` : 'A minterm is out of range.');
    }
    const [, exact, coverLen, primeLen] = head;
    const words = new Uint32Array(exportsRef.memory.buffer, ptr + 16, coverLen + primeLen);
    const terms = Array.from(words.subarray(0, coverLen), w => decodeCube(w, numVars));
    const primes = Array.from(words.subarray(coverLen), w => decodeCube(w, numVars));
    // The cover is a subset of the primes; give it their essential flags.
    const essential = new Set(primes.filter(p => p.essential).map(p => `${p.mask}:${p.value}`));
    for (const t of terms) t.essential = essential.has(`${t.mask}:${t.value}`);
    return {
        numVars,
        terms,
        primes,
        exact: exact === 1,
        expression: terms.length ? terms.map(t => t.text).join(' + ') : '0',
    };
}
