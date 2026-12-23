// Boolean expression and minterm-list parsing.
//
// Expressions compile straight to truth tables: every sub-expression becomes
// a BigInt bitset over all 2^n minterms (bit m = value at minterm m), so AND
// is &, OR is |, NOT is XOR with the full table, and parsing *is* evaluation.
//
// Grammar, loosest binding first:
//   or    := xor  (('+' | '|' | '∨') xor)*
//   xor   := and  (('^' | '⊕') and)*
//   and   := unary (('*' | '·' | '.' | '&' | '∧')? unary)*   juxtaposition is AND
//   unary := ('~' | '!' | '¬') unary | atom ("'" | '’' | '′' | U+0305)*
//   atom  := A–F | '0' | '1' | '(' or ')'

import { VAR_NAMES } from './solver.js';

export class ParseError extends Error {}

const OR = new Set(['+', '|', '∨']);
const XOR = new Set(['^', '⊕']);
const AND = new Set(['*', '·', '⋅', '.', '&', '∧']);
const NOT = new Set(['~', '!', '¬']);
const PRIME = new Set(["'", '’', '′', '\u0305']);

const tableCache = new Map();

/** Truth tables of each variable for n variables (A is the MSB). */
function variableTables(n) {
    if (!tableCache.has(n)) {
        const size = 1 << n;
        const tables = Array.from({ length: n }, (_, k) => {
            let t = 0n;
            for (let m = 0; m < size; m++) {
                if ((m >> (n - 1 - k)) & 1) t |= 1n << BigInt(m);
            }
            return t;
        });
        tableCache.set(n, { tables, full: (1n << BigInt(size)) - 1n });
    }
    return tableCache.get(n);
}

function bitsetToList(t) {
    const out = [];
    for (let m = 0; t; m++, t >>= 1n) {
        if (t & 1n) out.push(m);
    }
    return out;
}

/**
 * Parses a Boolean expression and returns its ON-set as ascending minterms.
 * @throws {ParseError} with a message pointing at the offending character.
 */
export function parseExpression(source, numVars) {
    const { tables, full } = variableTables(numVars);
    const chars = Array.from(source);
    let pos = 0;

    const skip = () => {
        while (pos < chars.length && /\s/.test(chars[pos])) pos++;
    };
    const peek = () => (skip(), chars[pos]);
    const fail = msg => {
        throw new ParseError(`${msg} (at position ${pos + 1})`);
    };
    const startsAtom = c => c !== undefined && (c === '(' || c === '0' || c === '1' || NOT.has(c) || /[a-z]/i.test(c));

    function or() {
        let v = xor();
        while (OR.has(peek())) {
            pos++;
            v |= xor();
        }
        return v;
    }
    function xor() {
        let v = and();
        while (XOR.has(peek())) {
            pos++;
            v ^= and();
        }
        return v;
    }
    function and() {
        let v = unary();
        for (;;) {
            const c = peek();
            if (AND.has(c)) {
                pos++;
                v &= unary();
            } else if (startsAtom(c)) {
                v &= unary();
            } else {
                return v;
            }
        }
    }
    function unary() {
        if (NOT.has(peek())) {
            pos++;
            return unary() ^ full;
        }
        let v = atom();
        while (pos < chars.length && PRIME.has(chars[pos])) {
            pos++;
            v ^= full;
        }
        return v;
    }
    function atom() {
        const c = peek();
        if (c === undefined) fail('Expression ends unexpectedly');
        if (c === '(') {
            pos++;
            const v = or();
            if (peek() !== ')') fail("Missing ')'");
            pos++;
            return v;
        }
        if (c === '0' || c === '1') {
            pos++;
            return c === '1' ? full : 0n;
        }
        const k = VAR_NAMES.indexOf(c.toUpperCase());
        if (k >= 0) {
            if (k >= numVars) {
                fail(`Variable ${c.toUpperCase()} is not available with ${numVars} variables (use ${VAR_NAMES[0]}–${VAR_NAMES[numVars - 1]})`);
            }
            pos++;
            return tables[k];
        }
        fail(`Unexpected '${c}'`);
    }

    if (peek() === undefined) throw new ParseError('Enter an expression.');
    const table = or();
    if (peek() !== undefined) fail(`Unexpected '${chars[pos]}'`);
    return bitsetToList(table);
}

/**
 * Parses a minterm list such as "0, 2, 5-7", "1 3 4" or "Σm(1,2,3)".
 * @returns {number[]} sorted, without duplicates
 * @throws {ParseError}
 */
export function parseIndexList(text, numVars, what = 'Minterm') {
    const max = (1 << numVars) - 1;
    const body = text
        .trim()
        .replace(/^(?:Σ|sum)?\s*[md]?\s*\(([^)]*)\)$/i, '$1')
        .replace(/\s*[-–]\s*/g, '-');
    const out = new Set();
    for (const token of body.split(/[\s,;]+/).filter(Boolean)) {
        const range = /^(\d+)(?:-(\d+))?$/.exec(token);
        if (!range) throw new ParseError(`'${token}' is not a number or range.`);
        const from = Number(range[1]);
        const to = range[2] === undefined ? from : Number(range[2]);
        if (from > to) throw new ParseError(`Range ${token} runs backwards.`);
        if (to > max) {
            throw new ParseError(`${what} ${to} is out of range: ${numVars} variables allow 0–${max}.`);
        }
        for (let m = from; m <= to; m++) out.add(m);
    }
    return [...out].sort((a, b) => a - b);
}

/** Formats ascending minterms compactly, folding runs: [0,1,2,5] → "0-2, 5". */
export function formatIndexList(list) {
    const parts = [];
    for (let i = 0; i < list.length; ) {
        let j = i;
        while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
        parts.push(j - i >= 2 ? `${list[i]}-${list[j]}` : list.slice(i, j + 1).join(', '));
        i = j + 1;
    }
    return parts.join(', ');
}

// Kept for callers of the old object-style API.
export const ExpressionParser = { parseExpression, parseIndexList, formatIndexList };
