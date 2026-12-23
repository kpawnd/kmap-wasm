// Learn mode: step-by-step tutorials, practice problems with answer checking,
// and quizzes. Tutorial text and quiz answers are computed by the solver, so
// they cannot drift from what the solver actually does.

import { VAR_NAMES, cubeMinterms, cubeText } from './solver.js';
import { ParseError, formatIndexList, parseExpression } from './expressionParser.js';
import { drawLoops, kmapLayout, renderKMap } from './kmap.js';

const $ = id => document.getElementById(id);

const TUTORIALS = {
    simple: { numVars: 2, minterms: [0, 1], dontCares: [] },
    medium: { numVars: 3, minterms: [0, 2, 4, 5, 6], dontCares: [] },
    complex: { numVars: 4, minterms: [0, 2, 5, 7, 8, 10, 13, 15], dontCares: [] },
    dontcare: { numVars: 4, minterms: [1, 3, 7, 11, 15], dontCares: [0, 2, 5] },
};

const PRACTICE = { easy: 2, medium: 3, hard: 4 };
const QUIZ_LENGTH = 5;

const randInt = n => Math.floor(Math.random() * n);

function shuffle(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
        const j = randInt(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/** "F(A,B,C) = Σm(0, 2) + d(5)" */
function problemText({ numVars, minterms, dontCares }) {
    const dc = dontCares.length ? ` + d(${formatIndexList(dontCares)})` : '';
    return `F(${VAR_NAMES.slice(0, numVars).join(',')}) = Σm(${formatIndexList(minterms)})${dc}`;
}

/** A random problem whose answer is not a constant. */
function randomProblem(numVars, { dcRate = 0, density = 0.45 } = {}) {
    const size = 1 << numVars;
    for (;;) {
        const minterms = [];
        const dontCares = [];
        for (let m = 0; m < size; m++) {
            const r = Math.random();
            if (r < density) minterms.push(m);
            else if (r < density + dcRate) dontCares.push(m);
        }
        if (minterms.length >= 2 && minterms.length + dontCares.length < size) return { numVars, minterms, dontCares };
    }
}

/** How a cube reads off the map: which variables stay fixed. */
function explainTerm(cube, numVars) {
    const fixed = cube.literals.map(l => `${l.name} = ${l.negated ? 0 : 1}`);
    const free = VAR_NAMES.slice(0, numVars).filter(v => !cube.literals.some(l => l.name === v));
    const cells = cube.minterms.length;
    const changing = free.length ? `${free.join(', ')} change${free.length === 1 ? 's' : ''}` : 'nothing changes';
    return `Group m(${formatIndexList(cube.minterms)}), ${cells} cell${cells === 1 ? '' : 's'}: ${fixed.join(', ') || 'no variable'} stay${fixed.length === 1 ? 's' : ''} fixed while ${changing}, giving ${cube.text}.`;
}

export class EducationalFeatures {
    /**
     * @param {object} o
     * @param {(n: number, on: number[], dc: number[]) => object} o.solve
     * @param {(problem: object, opts?: {solveNow?: boolean}) => void} o.presentProblem
     * @param {(msg: string, type?: string) => void} o.showNotification
     */
    constructor({ solve, presentProblem, showNotification }) {
        this.solve = solve;
        this.presentProblem = presentProblem;
        this.notify = showNotification;
        this.tutorial = null;
        this.practice = null;
        this.quiz = null;
        this.bindEvents();
    }

    bindEvents() {
        const panels = { learnTutorial: 'tutorialControls', learnPractice: 'practiceControls', learnQuiz: 'quizControls' };
        for (const [button, panel] of Object.entries(panels)) {
            $(button).addEventListener('click', () => {
                for (const [b, p] of Object.entries(panels)) {
                    $(b).classList.toggle('active', b === button);
                    $(p).hidden = b !== button;
                }
            });
        }
        $('startTutorial').addEventListener('click', () => this.startTutorial());
        $('prevStep').addEventListener('click', () => this.stepTutorial(-1));
        $('nextStep').addEventListener('click', () => this.stepTutorial(1));
        $('closeTutorial').addEventListener('click', () => this.closeModal('tutorialModal'));

        $('generatePractice').addEventListener('click', () => this.newPractice());
        $('checkPractice').addEventListener('click', () => this.checkPractice());
        $('practiceAnswer').addEventListener('keydown', e => {
            if (e.key === 'Enter') this.checkPractice();
        });
        $('showPractice').addEventListener('click', () => {
            if (this.practice) this.presentProblem(this.practice.problem);
        });

        $('startQuiz').addEventListener('click', () => this.startQuiz());
        $('retakeQuiz').addEventListener('click', () => this.startQuiz());
        $('quizNext').addEventListener('click', () => this.nextQuestion());
        $('closeQuiz').addEventListener('click', () => this.closeModal('quizModal'));
        document.querySelectorAll('.quiz-answer-btn').forEach((btn, i) => btn.addEventListener('click', () => this.answer(i)));

        // Close modals with Escape or a click on the backdrop.
        for (const id of ['tutorialModal', 'quizModal']) {
            $(id).addEventListener('click', e => {
                if (e.target.id === id) this.closeModal(id);
            });
        }
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            for (const id of ['tutorialModal', 'quizModal']) if (!$(id).hidden) this.closeModal(id);
        });
        window.addEventListener('resize', () => {
            if (this.tutorial && !$('tutorialModal').hidden) this.renderStep();
        });
    }

    openModal(id) {
        $(id).hidden = false;
        $(id).querySelector('.modal-close').focus();
    }

    closeModal(id) {
        $(id).hidden = true;
    }

    // ------------------------------------------------------------ tutorial

    startTutorial() {
        const problem = TUTORIALS[$('tutorialProblem').value];
        const result = this.solve(problem.numVars, problem.minterms, problem.dontCares);
        this.tutorial = { problem, result, steps: this.tutorialSteps(problem, result), index: 0 };
        this.openModal('tutorialModal');
        this.renderStep();
    }

    tutorialSteps(problem, result) {
        const { numVars, dontCares } = problem;
        const L = kmapLayout(numVars);
        const vars = VAR_NAMES.slice(0, numVars);
        const rowVars = vars.slice(L.subBits, L.subBits + L.rowBits).join('');
        const colVars = vars.slice(L.subBits + L.rowBits).join('');
        const essentials = result.primes.filter(p => p.essential);
        const chosenRest = result.terms.filter(t => !t.essential);

        // For each essential prime, a minterm nothing else covers.
        const coverCount = new Map();
        for (const p of result.primes) for (const m of p.minterms) if (problem.minterms.includes(m)) coverCount.set(m, (coverCount.get(m) ?? 0) + 1);
        const reason = p => p.minterms.find(m => coverCount.get(m) === 1);

        const steps = [
            {
                title: 'The problem',
                text: `We will minimise ${problemText(problem)}. Rows are labelled by ${rowVars} and columns by ${colVars}, both in Gray-code order (00, 01, 11, 10), so neighbouring cells, including those across the wrap-around edges, differ in exactly one variable. The small number in each cell is its minterm index.`,
                blank: true,
            },
            {
                title: 'Plot the function',
                text: `Write 1 in each minterm cell and 0 elsewhere.${dontCares.length ? ` Cells ${formatIndexList(dontCares)} are don't cares (X): we may treat each as 1 or 0, whichever gives larger groups.` : ''}`,
            },
            {
                title: 'Find the prime implicants',
                text: `A prime implicant is a largest-possible rectangle of 1s (and Xs) whose size is a power of two (1, 2, 4, 8…), where groups may wrap around the edges. This map has ${result.primes.length}: ${result.primes.map(p => p.text).join(', ')}.`,
                loops: result.primes,
            },
            {
                title: 'Take the essential prime implicants',
                text: essentials.length
                    ? `A prime implicant is essential when it is the only one covering some 1. ${essentials.map(p => `${p.text} is the only group covering minterm ${reason(p)}`).join('; ')}. Every minimal answer must contain these.`
                    : 'No prime implicant is essential here: every 1 is covered by at least two groups, so we must choose among them.',
                loops: essentials,
            },
        ];
        if (chosenRest.length) {
            steps.push({
                title: 'Cover the remaining 1s',
                text: `${essentials.length ? 'Some 1s are still uncovered. ' : ''}The fewest extra groups that cover them, using the fewest literals, are ${chosenRest.map(t => t.text).join(', ')}.`,
                loops: result.terms,
            });
        }
        steps.push(
            {
                title: 'Read off each group',
                text: result.terms.map(t => explainTerm(t, numVars)).join(' '),
                loops: result.terms,
            },
            {
                title: 'The minimal expression',
                text: `OR the terms together: F = ${result.expression}. This uses ${result.terms.length} term${result.terms.length === 1 ? '' : 's'} and ${result.terms.reduce((s, t) => s + t.literals.length, 0)} literals, the minimum possible.`,
                loops: result.terms,
            },
        );
        return steps;
    }

    stepTutorial(delta) {
        const t = this.tutorial;
        if (!t) return;
        if (t.index + delta >= t.steps.length) {
            this.closeModal('tutorialModal');
            this.notify('Tutorial complete. Try a practice problem next!');
            return;
        }
        t.index = Math.max(0, t.index + delta);
        this.renderStep();
    }

    renderStep() {
        const { problem, steps, index } = this.tutorial;
        const step = steps[index];
        $('stepTitle').textContent = `Step ${index + 1}: ${step.title}`;
        $('stepDescription').textContent = step.text;
        $('currentStep').textContent = index + 1;
        $('totalSteps').textContent = steps.length;
        $('prevStep').disabled = index === 0;
        $('nextStep').textContent = index === steps.length - 1 ? 'Finish' : 'Next';

        const on = new Set(problem.minterms);
        const dc = new Set(problem.dontCares);
        const map = renderKMap({ numVars: problem.numVars, value: m => (on.has(m) ? 1 : dc.has(m) ? 2 : 0), blank: !!step.blank });
        $('stepVisualization').replaceChildren(map.root);
        if (step.loops?.length) drawLoops(map, step.loops);
    }

    // ------------------------------------------------------------ practice

    newPractice() {
        const numVars = PRACTICE[$('practiceDifficulty').value];
        const problem = randomProblem(numVars, { dcRate: numVars > 2 ? 0.1 : 0 });
        const result = this.solve(numVars, problem.minterms, problem.dontCares);
        this.practice = { problem, result };
        this.presentProblem(problem, { solveNow: false });
        // presentProblem switches to minterm mode; come back to the practice panel.
        $('modeLearn').click();
        $('learnPractice').click();
        $('practicePrompt').textContent = `Minimise ${problemText(problem)}. The map is loaded in the minterm fields; work it out, then type your answer.`;
        $('practiceAnswer').value = '';
        $('practiceAnswer').focus();
        $('practiceFeedback').textContent = '';
        $('practiceFeedback').className = 'practice-feedback';
        $('practiceWork').hidden = false;
    }

    checkPractice() {
        if (!this.practice) return;
        const { problem, result } = this.practice;
        const feedback = $('practiceFeedback');
        const say = (text, kind) => {
            feedback.textContent = text;
            feedback.className = `practice-feedback ${kind}`;
        };
        const input = $('practiceAnswer').value.replace(/^\s*F\s*=\s*/i, '');
        let yours;
        try {
            yours = new Set(parseExpression(input, problem.numVars));
        } catch (err) {
            if (err instanceof ParseError) return say(err.message, 'error');
            throw err;
        }
        const on = new Set(problem.minterms);
        const dc = new Set(problem.dontCares);
        const wrong = [];
        for (let m = 0; m < 1 << problem.numVars; m++) {
            if (!dc.has(m) && yours.has(m) !== on.has(m)) wrong.push(m);
        }
        if (wrong.length) {
            return say(`Not quite: your expression is wrong at minterm${wrong.length > 1 ? 's' : ''} ${formatIndexList(wrong.slice(0, 8))}${wrong.length > 8 ? '…' : ''}.`, 'error');
        }
        // Equivalent. Minimality is only judged for a plain sum of products.
        const best = result.terms.reduce((s, t) => s + t.literals.length, 0);
        if (!/^[\sa-f'’′!~¬+*·.&]*$/i.test(input)) {
            return say(`Correct! As a sum of products the minimum is F = ${result.expression}.`, 'success');
        }
        const terms = input.split('+').map(t => t.trim()).filter(Boolean);
        const literals = (input.match(/[a-f]/gi) ?? []).length;
        if (terms.length <= result.terms.length && literals <= best) {
            say(`Correct, and minimal! F = ${result.expression}`, 'success');
        } else {
            say(`Correct, but not minimal. The minimum is ${result.terms.length} term${result.terms.length === 1 ? '' : 's'} with ${best} literals: can you find larger groups?`, 'warning');
        }
    }

    // ------------------------------------------------------------ quiz

    startQuiz() {
        const level = $('quizDifficulty').value;
        // One question of each kind before any kind repeats.
        const makers = this.questionMakers(level);
        const seen = new Set();
        const questions = [];
        let deck = [];
        for (let tries = 0; questions.length < QUIZ_LENGTH && tries < 100; tries++) {
            if (!deck.length) deck = shuffle(makers);
            const q = deck.pop()();
            if (!seen.has(q.question)) {
                seen.add(q.question);
                questions.push(q);
            }
        }
        this.quiz = { questions, index: 0, score: 0 };
        $('quizContent').hidden = false;
        $('quizResults').hidden = true;
        this.openModal('quizModal');
        this.showQuestion();
    }

    /** Builds a question from the correct answer and distinct wrong ones. */
    static question(question, correct, wrong, explanation, problem = null) {
        const choices = shuffle([correct, ...wrong.filter((w, i, a) => w !== correct && a.indexOf(w) === i).slice(0, 3)]);
        return { question, choices, correct: choices.indexOf(correct), explanation, problem };
    }

    minimalSOPQuestion(numVars, dontCares) {
        const problem = randomProblem(numVars, { dcRate: dontCares ? 0.12 : 0 });
        const right = this.solve(numVars, problem.minterms, problem.dontCares);
        // Wrong answers: the minimal forms of functions one cell away.
        const wrong = new Set();
        for (let tries = 0; wrong.size < 3 && tries < 50; tries++) {
            const flip = randInt(1 << numVars);
            if (problem.dontCares.includes(flip)) continue;
            const on = problem.minterms.includes(flip) ? problem.minterms.filter(m => m !== flip) : [...problem.minterms, flip];
            const expr = this.solve(numVars, on, problem.dontCares).expression;
            if (expr !== right.expression) wrong.add(expr);
        }
        return EducationalFeatures.question(
            `What is the minimal sum of products for ${problemText(problem)}?`,
            right.expression,
            [...wrong],
            `Grouping gives F = ${right.expression}. ${right.terms.map(t => `${t.text} covers m(${formatIndexList(t.minterms)})`).join('; ')}.`,
            problem,
        );
    }

    primeCountQuestion(numVars) {
        const problem = randomProblem(numVars);
        const r = this.solve(numVars, problem.minterms, problem.dontCares);
        const n = r.primes.length;
        return EducationalFeatures.question(
            `How many prime implicants does ${problemText(problem)} have?`,
            String(n),
            [n + 1, n - 1, n + 2, n - 2].filter(k => k >= 1).map(String),
            `The prime implicants are ${r.primes.map(p => p.text).join(', ')}.`,
            problem,
        );
    }

    termQuestion(numVars) {
        // A random cube with one or two free variables (and at least one literal).
        const full = (1 << numVars) - 1;
        let mask;
        do mask = full & ~((1 << randInt(numVars)) | (Math.random() < 0.5 ? 1 << randInt(numVars) : 0));
        while (mask === 0);
        const value = randInt(1 << numVars) & mask;
        const right = cubeText(mask, value, numVars);
        // Wrong answers: the same variables with other polarities, then
        // cubes over other variables.
        const wrong = [];
        for (let v = 0; v <= full; v++) if ((v & mask) === v && v !== value) wrong.push(cubeText(mask, v, numVars));
        for (let other = 1; other <= full; other++) {
            if (other !== mask) wrong.push(cubeText(other, value & other, numVars));
        }
        const ms = cubeMinterms(mask, value, numVars);
        return EducationalFeatures.question(
            `In a ${numVars}-variable K-map, which product term is the group of cells m(${formatIndexList(ms)})?`,
            right,
            [...shuffle(wrong.slice(0, (1 << mask.toString(2).replace(/0/g, '').length) - 1)), ...shuffle(wrong)],
            `Across those cells only ${right}'s variables stay constant; the others take every value.`,
        );
    }

    questionMakers(level) {
        const cellsQ = () => {
            const n = 2 + randInt(4);
            const cells = 2 ** n;
            return EducationalFeatures.question(
                `How many cells does a ${n}-variable K-map have?`,
                String(cells),
                [cells * 2, cells / 2, n * n + 1, 2 * n + 1, n].map(String),
                `Each cell is one row of the truth table: 2^${n} = ${cells}.`,
            );
        };
        const beginner = [
            cellsQ,
            () => EducationalFeatures.question(
                'Which of these is a valid K-map group?',
                '4 cells forming a 2×2 square',
                ['3 cells in an L shape', '2 diagonally touching cells', '6 cells in a 2×3 block'],
                'A group must be a rectangle (wrap-around allowed) with a power-of-two number of cells: 1, 2, 4, 8, …',
            ),
            () => EducationalFeatures.question(
                "What does a don't care (X) cell mean?",
                'The output may be 0 or 1, whichever simplifies more',
                ['The input is invalid', 'The output must be 0', 'The cell must be grouped alone'],
                "Don't cares mark inputs that never occur or whose output is irrelevant, so you may include them in groups or not.",
            ),
            () => EducationalFeatures.question(
                'Why are K-map rows and columns in Gray-code order (00, 01, 11, 10)?',
                'So neighbouring cells differ in exactly one variable',
                ['So minterms appear in numerical order', 'To make the map square', 'So each row has the same number of 1s'],
                'Adjacent cells differing in one variable is what lets a pair of 1s merge, eliminating that variable.',
            ),
            () => this.termQuestion(2 + randInt(2)),
        ];
        const intermediate = [
            () => EducationalFeatures.question(
                'Which sequence is the 2-bit Gray code?',
                '00 → 01 → 11 → 10',
                ['00 → 01 → 10 → 11', '00 → 10 → 01 → 11', '00 → 11 → 01 → 10'],
                'Each step changes exactly one bit: 00 → 01 → 11 → 10 (and back to 00).',
            ),
            () => {
                const n = 2 + randInt(3);
                const free = 1 + randInt(n - 1);
                return EducationalFeatures.question(
                    `In a ${n}-variable K-map, how many literals does a group of ${2 ** free} cells have?`,
                    String(n - free),
                    [n, n - free + 1, free, Math.max(0, n - free - 1)].map(String),
                    `A group of 2^${free} cells lets ${free} variable${free > 1 ? 's' : ''} vary, leaving ${n} − ${free} = ${n - free} literal${n - free === 1 ? '' : 's'}.`,
                );
            },
            () => this.minimalSOPQuestion(3, false),
            () => this.termQuestion(3 + randInt(2)),
            () => this.primeCountQuestion(3),
        ];
        const advanced = [
            () => this.minimalSOPQuestion(4, false),
            () => this.minimalSOPQuestion(4, true),
            () => this.primeCountQuestion(4),
            () => EducationalFeatures.question(
                'What makes a prime implicant essential?',
                'It is the only prime implicant covering some minterm',
                ['It is the largest group', 'It covers the most minterms', 'It has the fewest literals'],
                'If a minterm is covered by just one prime implicant, every cover must use that implicant.',
            ),
            () => EducationalFeatures.question(
                'How does the worst-case work of exact two-level minimisation grow with the number of variables?',
                'Exponentially',
                ['Linearly', 'Quadratically', 'It is constant'],
                'A function can have on the order of 3^n / n prime implicants, and choosing a minimum cover is NP-hard.',
            ),
        ];
        return { beginner, intermediate, advanced }[level];
    }

    showQuestion() {
        const { questions, index } = this.quiz;
        const q = questions[index];
        $('quizQuestion').textContent = `Question ${index + 1} of ${questions.length}: ${q.question}`;
        const box = $('quizProblem');
        if (q.problem) {
            const on = new Set(q.problem.minterms);
            const dc = new Set(q.problem.dontCares);
            box.replaceChildren(renderKMap({ numVars: q.problem.numVars, value: m => (on.has(m) ? 1 : dc.has(m) ? 2 : 0) }).root);
            box.hidden = false;
        } else {
            box.replaceChildren();
            box.hidden = true;
        }
        document.querySelectorAll('.quiz-answer-btn').forEach((btn, i) => {
            btn.textContent = `${'ABCD'[i]}) ${q.choices[i] ?? ''}`;
            btn.hidden = q.choices[i] === undefined;
            btn.className = 'quiz-answer-btn';
            btn.disabled = false;
        });
        $('quizExplanation').hidden = true;
        $('quizNext').hidden = true;
    }

    answer(choice) {
        const q = this.quiz.questions[this.quiz.index];
        const right = choice === q.correct;
        if (right) this.quiz.score++;
        document.querySelectorAll('.quiz-answer-btn').forEach((btn, i) => {
            btn.disabled = true;
            if (i === q.correct) btn.classList.add('correct');
            else if (i === choice) btn.classList.add('incorrect');
        });
        const ex = $('quizExplanation');
        ex.textContent = `${right ? 'Correct!' : 'Not quite.'} ${q.explanation}`;
        ex.className = `quiz-explanation ${right ? 'success' : 'error'}`;
        ex.hidden = false;
        $('quizNext').textContent = this.quiz.index + 1 < this.quiz.questions.length ? 'Next question' : 'See results';
        $('quizNext').hidden = false;
        $('quizNext').focus();
    }

    nextQuestion() {
        this.quiz.index++;
        if (this.quiz.index < this.quiz.questions.length) return this.showQuestion();
        const { score, questions } = this.quiz;
        $('quizContent').hidden = true;
        $('quizResults').hidden = false;
        $('quizScore').textContent = score;
        $('quizTotal').textContent = questions.length;
        const pct = score / questions.length;
        $('quizFeedback').textContent =
            pct >= 0.8 ? 'Excellent! You have a strong grasp of K-maps.' : pct >= 0.6 ? 'Good job! Review the ones you missed and try again.' : 'Keep practising: the tutorial walks through every step.';
    }
}
