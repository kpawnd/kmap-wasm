// Shareable links: ?v=<variables>&m=<minterms>&d=<don't cares>, with
// minterms written compactly ("0-3, 8").

import { formatIndexList, parseIndexList } from './expressionParser.js';
import { MAX_VARS } from './solver.js';

export function stateURL({ numVars, minterms, dontCares }) {
    // Digits, commas and hyphens are URL-safe, so the query stays readable.
    const list = l => formatIndexList(l).replace(/\s/g, '');
    const query = `v=${numVars}&m=${list(minterms)}${dontCares.length ? `&d=${list(dontCares)}` : ''}`;
    return `${location.origin}${location.pathname}?${query}`;
}

/** The problem encoded in the current URL, or null if absent or invalid. */
export function readStateFromURL() {
    const params = new URLSearchParams(location.search);
    const numVars = Number(params.get('v'));
    if (!params.has('m') || !Number.isInteger(numVars) || numVars < 2 || numVars > MAX_VARS) return null;
    try {
        const minterms = parseIndexList(params.get('m'), numVars);
        const dontCares = parseIndexList(params.get('d') ?? '', numVars).filter(m => !minterms.includes(m));
        return { numVars, minterms, dontCares };
    } catch {
        return null;
    }
}

/** Mirrors the current problem in the address bar without adding history. */
export function writeStateToURL(problem) {
    history.replaceState(null, '', stateURL(problem));
}
