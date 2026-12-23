import { isSolverReady, loadSolver, solve } from './solver.js';
import { ParseError, formatIndexList, parseExpression, parseIndexList } from './expressionParser.js';
import { readStateFromURL, stateURL, writeStateToURL } from './urlState.js';
import { InteractiveGrid } from './interactiveGrid.js';
import { exportElementAsPNG, showNotification } from './imageExport.js';
import { LOOP_COLORS, drawLoops, highlightLoop, renderKMap } from './kmap.js';
import { renderCircuit } from './circuitGenerator.js';
import { renderCombinational } from './combinationalCircuit.js';
import { EducationalFeatures } from './educationalFeatures.js';

const $ = id => document.getElementById(id);
const SAVES_KEY = 'kmap_saves_v1';
const MAX_SAVES = 50;
const MODE_BUTTONS = { minterm: 'modeMinterm', expression: 'modeExpression', interactive: 'modeInteractive', learn: 'modeLearn' };
const MODE_PANELS = { minterm: 'mintermInputs', expression: 'expressionInput', interactive: 'interactiveInput', learn: 'learnInput' };

let mode = 'minterm';
let grid = null;
/** The solved problem on screen: { problem, result, map, sim, showPrimes }. */
let view = null;

const numVarsSelected = () => Number($('variables').value);

// ---------------------------------------------------------------- input

function showError(message) {
    const box = $('inputError');
    box.textContent = message;
    box.hidden = !message;
}

/** The problem described by the active input mode. @throws {ParseError} */
function readProblem() {
    const numVars = numVarsSelected();
    if (mode === 'expression') {
        return { numVars, minterms: parseExpression($('booleanExpr').value, numVars), dontCares: [] };
    }
    if (mode === 'interactive') return { numVars, ...grid.state() };
    const minterms = parseIndexList($('minterms').value, numVars, 'Minterm');
    const dontCares = parseIndexList($('dontcares').value, numVars, "Don't care");
    const both = dontCares.filter(m => minterms.includes(m));
    if (both.length) {
        throw new ParseError(`${formatIndexList(both)} ${both.length > 1 ? 'are' : 'is'} listed as both a minterm and a don't care.`);
    }
    return { numVars, minterms, dontCares };
}

/** Puts a problem into the minterm fields, so every mode sees the same data. */
function writeFields({ numVars, minterms, dontCares }) {
    $('variables').value = numVars;
    $('minterms').value = formatIndexList(minterms);
    $('dontcares').value = formatIndexList(dontCares);
}

/** The minterm fields, leniently: invalid or out-of-range entries dropped. */
function readFieldsLeniently(numVars) {
    const read = id => {
        try {
            return parseIndexList($(id).value, 6).filter(m => m < 1 << numVars);
        } catch {
            return [];
        }
    };
    const minterms = read('minterms');
    return { numVars, minterms, dontCares: read('dontcares').filter(m => !minterms.includes(m)) };
}

function switchInputMode(next) {
    mode = next;
    for (const [m, id] of Object.entries(MODE_BUTTONS)) {
        $(id).classList.toggle('active', m === next);
        $(id).setAttribute('aria-pressed', String(m === next));
    }
    for (const [m, id] of Object.entries(MODE_PANELS)) $(id).hidden = m !== next;
    $('solveBtn').hidden = next === 'learn';
    showError('');
    if (next === 'interactive') {
        const p = view?.problem.numVars === numVarsSelected() ? view.problem : readFieldsLeniently(numVarsSelected());
        grid.load(p.numVars, p.minterms, p.dontCares);
    }
}

function solveFromInputs() {
    showError('');
    if (!isSolverReady()) {
        showError('The solver is still loading…');
        loadSolver().then(solveFromInputs, () => {});
        return;
    }
    let problem;
    try {
        problem = readProblem();
    } catch (err) {
        if (err instanceof ParseError) return showError(err.message);
        throw err;
    }
    if (mode === 'minterm' && !problem.minterms.length && !$('dontcares').value.trim()) {
        return showError('Enter at least one minterm, e.g. 0, 2, 5-7.');
    }
    showSolution(problem);
}

// ---------------------------------------------------------------- output

function clearSolution() {
    view = null;
    $('resultSection').hidden = true;
    $('kmapSection').hidden = true;
    $('primeImplicantsList').replaceChildren();
    $('combinationalCircuitSection').hidden = true;
    $('circuitContainer').replaceChildren();
    $('emptyState').hidden = false;
}

/** A product term as DOM, complements drawn with an overline. */
function termNode(term) {
    const span = document.createElement('span');
    span.className = 'expr-term';
    if (!term.literals.length) span.textContent = '1';
    for (const l of term.literals) {
        if (l.negated) {
            const o = document.createElement('span');
            o.className = 'overline';
            o.textContent = l.name;
            span.append(o);
        } else {
            span.append(l.name);
        }
    }
    return span;
}

function shownCubes() {
    return view.showPrimes ? view.result.primes : view.result.terms;
}

function setActiveGroup(index) {
    if (!view) return;
    highlightLoop(view.map, shownCubes(), index);
    document.querySelectorAll('[data-group]').forEach(e => {
        if (!e.closest('svg')) e.classList.toggle('active', Number(e.dataset.group) === index);
    });
}

function renderExpression() {
    const { result } = view;
    const box = $('result');
    const expr = document.createElement('span');
    expr.className = 'expr';
    expr.append(Object.assign(document.createElement('span'), { className: 'expr-lhs', textContent: 'F = ' }));
    if (!result.terms.length) expr.append('0');
    result.terms.forEach((t, i) => {
        if (i) expr.append(' + ');
        const node = termNode(t);
        if (!view.showPrimes) {
            node.dataset.group = i;
            node.addEventListener('pointerenter', () => setActiveGroup(i));
            node.addEventListener('pointerleave', () => setActiveGroup(null));
        }
        expr.append(node);
    });
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'copy-btn';
    copy.title = 'Copy expression';
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => copyText(`F = ${result.expression}`, 'Expression copied!'));
    box.replaceChildren(expr, copy);
    $('resultSection').hidden = false;
}

function drawCurrentLoops() {
    if (!view) return;
    drawLoops(view.map, shownCubes(), { onHover: setActiveGroup });
}

function renderGroups() {
    const { result } = view;
    const container = $('primeImplicantsList');
    const cubes = shownCubes();
    const header = document.createElement('div');
    header.className = 'groups-header';
    const title = document.createElement('h3');
    const literals = result.terms.reduce((s, t) => s + t.literals.length, 0);
    title.textContent = view.showPrimes
        ? `All prime implicants: ${result.primes.length} (${result.primes.filter(p => p.essential).length} essential)`
        : `Minimal cover: ${result.terms.length} term${result.terms.length === 1 ? '' : 's'}, ${literals} literal${literals === 1 ? '' : 's'}`;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn btn-sm btn-outline';
    toggle.textContent = view.showPrimes ? 'Show cover' : 'Show all primes';
    toggle.disabled = !result.primes.length;
    toggle.addEventListener('click', () => {
        view.showPrimes = !view.showPrimes;
        renderExpression();
        renderGroups();
        drawCurrentLoops();
    });
    header.append(title, toggle);
    const items = cubes.map((cube, i) => {
        const item = document.createElement('div');
        item.className = 'prime-implicant-item';
        item.dataset.group = i;
        const dot = document.createElement('span');
        dot.className = 'color-indicator';
        dot.style.backgroundColor = LOOP_COLORS[i % LOOP_COLORS.length];
        const body = document.createElement('span');
        body.className = 'pi-body';
        body.append(termNode(cube), Object.assign(document.createElement('span'), { className: 'pi-minterms', textContent: `m(${formatIndexList(cube.minterms)})` }));
        item.append(dot, body);
        if (cube.essential) item.append(Object.assign(document.createElement('span'), { className: 'pi-badge', textContent: 'essential', title: 'The only prime implicant covering one of its minterms' }));
        item.addEventListener('pointerenter', () => setActiveGroup(i));
        item.addEventListener('pointerleave', () => setActiveGroup(null));
        return item;
    });
    container.replaceChildren(header, ...items);
    if (!result.exact) {
        const note = document.createElement('p');
        note.className = 'groups-note';
        note.textContent = 'The search limit was reached: this cover is valid but not proven minimal.';
        container.append(note);
    }
}

const loopResizer = new ResizeObserver(() => requestAnimationFrame(drawCurrentLoops));

function probeCell(m) {
    if (!view) return;
    view.map.root.querySelector('.cell-probe')?.classList.remove('cell-probe');
    view.map.cells.get(m)?.classList.add('cell-probe');
}

function showSolution(problem) {
    const result = solve(problem.numVars, problem.minterms, problem.dontCares);
    const on = new Set(problem.minterms);
    const dc = new Set(problem.dontCares);
    const map = renderKMap({ numVars: problem.numVars, value: m => (on.has(m) ? 1 : dc.has(m) ? 2 : 0) });
    view = { problem, result, map, sim: null, showPrimes: false };

    $('emptyState').hidden = true;
    $('kmap').replaceChildren(map.root);
    $('kmapSection').hidden = false;
    renderExpression();
    renderGroups();
    drawCurrentLoops();
    loopResizer.disconnect();
    loopResizer.observe(map.root);
    map.root.addEventListener('click', e => {
        const td = e.target.closest('td[data-minterm]');
        if (td) view.sim?.probe(Number(td.dataset.minterm));
    });

    renderCircuit($('circuitContainer'), result.terms, problem.numVars);
    view.sim = renderCombinational($('combinationalCircuitContainer'), {
        terms: result.terms,
        numVars: problem.numVars,
        dontCares: problem.dontCares,
        onProbe: probeCell,
    });
    $('combinationalCircuitSection').hidden = false;

    if (mode !== 'minterm') writeFields(problem);
    writeStateToURL(problem);
}

/** Loads a problem into the inputs (minterm mode) and solves it, or with
 * solveNow false only plots it (practice problems). */
function presentProblem(problem, { solveNow = true } = {}) {
    writeFields(problem);
    switchInputMode('minterm');
    if (solveNow) return solveFromInputs();
    clearSolution();
    const on = new Set(problem.minterms);
    const dc = new Set(problem.dontCares);
    $('kmap').replaceChildren(renderKMap({ numVars: problem.numVars, value: m => (on.has(m) ? 1 : dc.has(m) ? 2 : 0) }).root);
    $('emptyState').hidden = true;
    $('kmapSection').hidden = false;
}

// ---------------------------------------------------------------- saving & sharing

function isValidSave(s) {
    const okList = l => Array.isArray(l) && l.every(m => Number.isInteger(m) && m >= 0 && m < 1 << s.numVars);
    return s && Number.isInteger(s.numVars) && s.numVars >= 2 && s.numVars <= 6 && okList(s.minterms) && okList(s.dontCares);
}

function loadSaves() {
    try {
        const list = JSON.parse(localStorage.getItem(SAVES_KEY) ?? '[]');
        return Array.isArray(list) ? list.filter(isValidSave) : [];
    } catch {
        return [];
    }
}

function storeSaves(list) {
    try {
        localStorage.setItem(SAVES_KEY, JSON.stringify(list));
    } catch (err) {
        showNotification('Could not save (browser storage is full or blocked).', 'error');
    }
}

const saveKey = s => `${s.numVars}|${s.minterms}|${s.dontCares}`;

function renderSavedList() {
    const items = loadSaves().map(save => {
        const item = document.createElement('div');
        item.className = 'saved-item';
        const info = document.createElement('button');
        info.type = 'button';
        info.className = 'saved-item-info';
        info.append(
            Object.assign(document.createElement('span'), { className: 'saved-item-expr', textContent: `F = ${save.expression}` }),
            Object.assign(document.createElement('span'), {
                className: 'saved-item-meta',
                textContent: `${save.numVars} vars · m(${formatIndexList(save.minterms)})${save.dontCares.length ? ` d(${formatIndexList(save.dontCares)})` : ''}`,
            }),
        );
        info.addEventListener('click', () => presentProblem(save));
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'saved-item-delete';
        del.title = 'Delete';
        del.setAttribute('aria-label', `Delete saved map F = ${save.expression}`);
        del.textContent = '✕';
        del.addEventListener('click', () => {
            storeSaves(loadSaves().filter(s => saveKey(s) !== saveKey(save)));
            renderSavedList();
        });
        item.append(info, del);
        return item;
    });
    $('savedList').replaceChildren(...items);
}

function saveCurrent() {
    if (!view) return showNotification('Solve a K-map first.', 'warning');
    const { problem, result } = view;
    const entry = { ...problem, expression: result.expression, createdAt: new Date().toISOString() };
    const rest = loadSaves().filter(s => saveKey(s) !== saveKey(entry));
    storeSaves([entry, ...rest].slice(0, MAX_SAVES));
    renderSavedList();
    showNotification('K-map saved.');
}

async function copyText(text, done) {
    try {
        await navigator.clipboard.writeText(text);
        showNotification(done);
    } catch {
        window.prompt('Copy this:', text);
    }
}

function share() {
    if (!view) return showNotification('Solve a K-map first.', 'warning');
    copyText(stateURL(view.problem), 'Link copied!');
}

async function exportImage() {
    if (!view) return showNotification('Solve a K-map first.', 'warning');
    const button = $('exportImageBtn');
    button.disabled = true;
    try {
        await exportElementAsPNG(document.querySelector('.kmap-panel'), `kmap-${view.problem.numVars}var-${new Date().toISOString().slice(0, 10)}.png`);
        showNotification('Image exported.');
    } catch (err) {
        console.error(err);
        showNotification(err.message || 'Export failed.', 'error');
    } finally {
        button.disabled = false;
    }
}

// ---------------------------------------------------------------- startup

function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
        localStorage.setItem('theme', next);
    } catch {}
    if (view) renderCircuit($('circuitContainer'), view.result.terms, view.problem.numVars);
}

function init() {
    grid = new InteractiveGrid($('interactiveKmapContainer'), state => {
        if (!isSolverReady()) return;
        showError('');
        showSolution({ numVars: grid.numVars, ...state });
    });

    $('themeToggle').addEventListener('click', toggleTheme);
    $('solveBtn').addEventListener('click', solveFromInputs);
    for (const [m, id] of Object.entries(MODE_BUTTONS)) $(id).addEventListener('click', () => switchInputMode(m));
    for (const id of ['minterms', 'dontcares', 'booleanExpr']) {
        $(id).addEventListener('keydown', e => {
            if (e.key === 'Enter') solveFromInputs();
        });
    }
    $('variables').addEventListener('change', () => {
        showError('');
        if (mode === 'interactive') {
            const n = numVarsSelected();
            const s = grid.state();
            grid.load(n, s.minterms.filter(m => m < 1 << n), s.dontCares.filter(m => m < 1 << n));
        }
    });
    $('shareBtn').addEventListener('click', share);
    $('exportImageBtn').addEventListener('click', exportImage);
    $('saveCurrentBtn').addEventListener('click', saveCurrent);
    $('clearSavedBtn')?.addEventListener('click', () => {
        if (confirm('Delete all saved K-maps in this browser?')) {
            storeSaves([]);
            renderSavedList();
        }
    });

    new EducationalFeatures({ solve, presentProblem, showNotification });
    renderSavedList();

    const fromURL = readStateFromURL();
    if (fromURL) writeFields(fromURL);
    loadSolver().then(
        () => fromURL && showSolution(fromURL),
        err => {
            console.error(err);
            showError('The solver failed to load. Please refresh the page.');
        },
    );
}

init();
