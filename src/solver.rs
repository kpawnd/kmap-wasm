//! Exact two-level (sum-of-products) minimisation for up to six variables.
//!
//! 1. **Prime implicants** come from truth-table algebra rather than
//!    Quine–McCluskey's pairwise merging. For each set `S` of free variables,
//!    `imp[S]` is the bitset of base minterms `b` whose cube `b × S` lies
//!    inside ON ∪ DC. Adding one free variable is a single shift-and-AND, so
//!    all `2^n` (at most 64) sets cost one `u64` operation each. A cube is
//!    prime when no cube with one more free variable contains it.
//! 2. **Minimum cover** is an exact branch and bound over `u64` coverage sets.
//!    It removes dominated primes up front, branches on the hardest ON
//!    minterm, starts from a greedy upper bound and prunes with an
//!    independent-set lower bound. The cost is lexicographic: fewest terms
//!    first, then fewest literals.

use crate::cube::{bits, universe, Cube, VAR_BIT};
use alloc::{
    string::{String, ToString},
    vec,
    vec::Vec,
};

/// The most variables the solver accepts (one `u64` truth table).
pub const MAX_VARS: u32 = 6;

/// Search nodes allowed before settling for the best cover found so far.
/// Real inputs finish in far fewer; the cap only bounds the worst case.
const NODE_BUDGET: u32 = 2_000_000;

/// One term costs more than any possible literal total (at most 6 × 64), so
/// summed costs compare as (terms, literals).
const TERM_COST: u32 = 1 << 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Prime {
    pub cube: Cube,
    /// It is the only prime implicant covering some ON minterm.
    pub essential: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Solution {
    pub num_vars: u32,
    /// Prime implicants that cover at least one ON minterm, sorted.
    pub primes: Vec<Prime>,
    /// The chosen cover, sorted by lowest minterm.
    pub cover: Vec<Cube>,
    /// The cover is proven minimal (false only if the node budget ran out).
    pub exact: bool,
}

impl Solution {
    /// The cover as a sum of products, `0` when empty.
    pub fn expression(&self) -> String {
        if self.cover.is_empty() {
            return "0".to_string();
        }
        self.cover
            .iter()
            .map(|c| c.display(self.num_vars).to_string())
            .collect::<Vec<_>>()
            .join(" + ")
    }
}

/// All prime implicants of ON ∪ DC, unsorted.
pub fn prime_implicants(num_vars: u32, on: u64, dc: u64) -> Vec<Cube> {
    assert!(num_vars <= MAX_VARS, "at most {MAX_VARS} variables are supported");
    let n = num_vars as usize;
    let f = (on | dc) & universe(num_vars);
    let all = (1usize << n) - 1;

    // imp[s]: base minterms b (b & s == 0) whose cube with free set s ⊆ f.
    let mut imp = [0u64; 64];
    imp[0] = f;
    for s in 1..=all {
        let i = s.trailing_zeros();
        let prev = imp[s & (s - 1)];
        imp[s] = prev & (prev >> (1u32 << i)) & !VAR_BIT[i as usize];
    }

    let mut primes = Vec::new();
    for s in 0..=all {
        if imp[s] == 0 {
            continue;
        }
        // Bases whose cube sits inside a cube with one more free variable.
        let mut absorbed = 0u64;
        for i in bits((all & !s) as u64) {
            let up = imp[s | 1 << i];
            absorbed |= up | up << (1u32 << i);
        }
        let mask = (all & !s) as u32;
        primes.extend(bits(imp[s] & !absorbed).map(|b| Cube::new(mask, b)));
    }
    primes
}

/// Minimises the function with ON-set `on` and don't-care set `dc` (bitsets
/// over minterms). A minterm in both sets counts as ON.
pub fn minimize(num_vars: u32, on: u64, dc: u64) -> Solution {
    let full = universe(num_vars);
    let on = on & full;
    let dc = dc & full & !on;

    let mut primes: Vec<(Cube, u64)> = prime_implicants(num_vars, on, dc)
        .into_iter()
        .map(|c| (c, c.set(num_vars) & on))
        .filter(|&(_, s)| s != 0)
        .collect();
    sort_by_key(&mut primes, |&(c, _)| sort_key(c));

    // Essential primes: some ON minterm is covered by nothing else.
    let (mut once, mut twice) = (0u64, 0u64);
    for &(_, s) in &primes {
        twice |= once & s;
        once |= s;
    }
    let sole = once & !twice;
    let annotated = primes
        .iter()
        .map(|&(cube, s)| Prime { cube, essential: s & sole != 0 })
        .collect();

    let (mut cover, exact) = Cover::solve(on, &primes);
    sort_by_key(&mut cover, |&c| sort_key(c));
    Solution { num_vars, primes: annotated, cover, exact }
}

/// Insertion sort. Every list here is short (tens of items, 729 at most),
/// where it beats a general sort, and it compiles to a few hundred bytes of
/// WebAssembly instead of several kilobytes per instantiation.
fn sort_by_key<T: Copy, K: Ord>(v: &mut [T], key: impl Fn(&T) -> K) {
    for i in 1..v.len() {
        let x = v[i];
        let kx = key(&x);
        let mut j = i;
        while j > 0 && key(&v[j - 1]) > kx {
            v[j] = v[j - 1];
            j -= 1;
        }
        v[j] = x;
    }
}

/// Lowest minterm first, then larger cubes first.
#[inline]
fn sort_key(c: Cube) -> (u32, u32, u32) {
    (c.value, c.literal_count(), c.mask)
}

/// A bitset over at most 3^6 = 729 candidate primes.
#[derive(Clone, Copy)]
struct Excluded([u64; 12]);

impl Excluded {
    #[inline]
    fn has(&self, i: usize) -> bool {
        self.0[i >> 6] >> (i & 63) & 1 == 1
    }
    #[inline]
    fn insert(&mut self, i: usize) {
        self.0[i >> 6] |= 1 << (i & 63);
    }
}

struct Cover {
    /// ON minterms each candidate covers. Candidates are indexed in order
    /// of ascending cost.
    sets: Vec<u64>,
    cost: Vec<u32>,
    /// Scratch space for the per-node counting sort (each node is done with
    /// it before recursing, so one buffer serves every depth).
    scratch: Vec<(u16, u64)>,
    best_cost: u32,
    best: Vec<u16>,
    picked: Vec<u16>,
    nodes: u32,
}

impl Cover {
    fn solve(on: u64, primes: &[(Cube, u64)]) -> (Vec<Cube>, bool) {
        if on == 0 {
            return (Vec::new(), true);
        }
        let mut order: Vec<usize> = (0..primes.len()).collect();
        sort_by_key(&mut order, |&i| primes[i].0.literal_count());
        let mut search = Cover {
            sets: order.iter().map(|&i| primes[i].1).collect(),
            cost: order.iter().map(|&i| TERM_COST + primes[i].0.literal_count()).collect(),
            scratch: vec![(0, 0); primes.len()],
            best_cost: u32::MAX,
            best: Vec::new(),
            picked: Vec::new(),
            nodes: 0,
        };
        search.greedy(on);
        search.branch(on, Excluded([0; 12]), 0);
        let exact = search.nodes <= NODE_BUDGET;
        let cover = search.best.iter().map(|&p| primes[order[p as usize]].0).collect();
        (cover, exact)
    }

    /// Upper bound: repeatedly take the prime covering the most remaining ON
    /// minterms per unit of cost.
    fn greedy(&mut self, mut uncovered: u64) {
        let mut picked = Vec::new();
        let mut total = 0;
        while uncovered != 0 {
            let (p, _) = (0..self.sets.len())
                .map(|p| (p, (self.sets[p] & uncovered).count_ones()))
                .filter(|&(_, gain)| gain > 0)
                .max_by(|&(a, ga), &(b, gb)| {
                    // ga / cost[a] vs gb / cost[b], cross-multiplied.
                    (u64::from(ga) * u64::from(self.cost[b]))
                        .cmp(&(u64::from(gb) * u64::from(self.cost[a])))
                })
                .expect("every ON minterm lies in some prime implicant");
            picked.push(p as u16);
            total += self.cost[p];
            uncovered &= !self.sets[p];
        }
        self.best_cost = total;
        self.best = picked;
    }

    /// Searches covers of `uncovered` that use none of `excluded`, having
    /// already spent `spent` on `self.picked`.
    fn branch(&mut self, uncovered: u64, excluded: Excluded, spent: u32) {
        let depth = self.picked.len();
        self.reduce_and_branch(uncovered, excluded, spent);
        self.picked.truncate(depth);
    }

    fn reduce_and_branch(&mut self, mut uncovered: u64, mut excluded: Excluded, mut spent: u32) {
        let mut avail: Vec<(u16, u64)> = Vec::new();
        loop {
            if uncovered == 0 {
                if spent < self.best_cost {
                    self.best_cost = spent;
                    self.best.clone_from(&self.picked);
                }
                return;
            }
            self.nodes += 1;
            if spent >= self.best_cost || self.nodes > NODE_BUDGET {
                return;
            }

            // Candidates still useful here, restricted to what is uncovered.
            avail.clear();
            avail.extend(
                (0..self.sets.len())
                    .filter(|&p| !excluded.has(p))
                    .map(|p| (p as u16, self.sets[p] & uncovered))
                    .filter(|&(_, r)| r != 0),
            );
            // Order by coverage, largest first, with a stable counting sort:
            // ties keep index order, which is cost order.
            let mut start = [0usize; 65];
            for &(_, r) in &avail {
                start[64 - r.count_ones() as usize + 1] += 1;
            }
            for k in 1..65 {
                start[k] += start[k - 1];
            }
            for &(p, r) in &avail {
                let k = 64 - r.count_ones() as usize;
                self.scratch[start[k]] = (p, r);
                start[k] += 1;
            }
            let n = avail.len();
            avail.copy_from_slice(&self.scratch[..n]);

            // Row dominance: drop p when some q covers everything p does
            // here at no greater cost. In this order a dominator always
            // comes first, and checking against survivors suffices because
            // dominance is transitive.
            let cost = &self.cost;
            let mut kept = 0;
            for i in 0..avail.len() {
                let (p, rp) = avail[i];
                let cp = cost[p as usize];
                if !avail[..kept].iter().any(|&(q, rq)| rp & !rq == 0 && cost[q as usize] <= cp) {
                    avail[kept] = (p, rp);
                    kept += 1;
                }
            }
            avail.truncate(kept);

            // Minterms covered by exactly one candidate force that candidate.
            let (mut once, mut twice) = (0u64, 0u64);
            for &(_, r) in &avail {
                twice |= once & r;
                once |= r;
            }
            if once != uncovered {
                return; // some minterm can no longer be covered
            }
            let sole = once & !twice;
            if sole != 0 {
                for &(p, r) in &avail {
                    if r & sole != 0 {
                        self.picked.push(p);
                        spent += self.cost[p as usize];
                        uncovered &= !r;
                    }
                }
                continue;
            }

            // Lower bound: ON minterms that no single candidate covers
            // together each need their own term (greedy independent set,
            // fewest conflicts first).
            let mut neighbours = [0u64; 64];
            let mut count = [0u8; 64];
            let mut cheapest = [u32::MAX; 64];
            for &(p, r) in &avail {
                let c = self.cost[p as usize];
                for m in bits(r) {
                    let m = m as usize;
                    neighbours[m] |= r;
                    count[m] += 1;
                    cheapest[m] = cheapest[m].min(c);
                }
            }
            let mut bound = 0;
            let mut rest = uncovered;
            while rest != 0 {
                let m = bits(rest)
                    .min_by_key(|&m| (neighbours[m as usize] & rest).count_ones())
                    .unwrap() as usize;
                bound += cheapest[m];
                rest &= !neighbours[m];
            }
            if spent + bound >= self.best_cost {
                return;
            }

            // Branch on the minterm with the fewest candidates, trying those
            // covering the most first. Once a candidate's branch is done every
            // cover using it has been seen, so later branches exclude it.
            let target = bits(uncovered).min_by_key(|&m| count[m as usize]).unwrap();
            let options: Vec<(u16, u64)> =
                avail.iter().copied().filter(|&(_, r)| r >> target & 1 == 1).collect();
            for (p, r) in options {
                let pi = p as usize;
                self.picked.push(p);
                self.branch(uncovered & !r, excluded, spent + self.cost[pi]);
                self.picked.pop();
                if self.nodes > NODE_BUDGET {
                    return;
                }
                excluded.insert(pi);
            }
            return;
        }
    }
}

/// Builder-style front end kept for library users.
#[derive(Clone, Debug, Default)]
pub struct KmapSolver {
    num_vars: u32,
    on: u64,
    dc: u64,
}

impl KmapSolver {
    pub fn new(num_vars: u32) -> Self {
        assert!(num_vars <= MAX_VARS, "at most {MAX_VARS} variables are supported");
        Self { num_vars, on: 0, dc: 0 }
    }

    pub fn from_truth_table(truth_table: &[bool]) -> Self {
        let len = truth_table.len();
        assert!(len.is_power_of_two() && len <= 64, "truth table length must be 1, 2, 4, ... or 64");
        let mut solver = Self::new(len.trailing_zeros());
        for (m, _) in truth_table.iter().enumerate().filter(|&(_, &v)| v) {
            solver.on |= 1 << m;
        }
        solver
    }

    pub fn add_minterm(&mut self, minterm: u32) {
        assert!(minterm < 1 << self.num_vars, "minterm out of range");
        self.on |= 1 << minterm;
    }

    pub fn add_dont_care(&mut self, dont_care: u32) {
        assert!(dont_care < 1 << self.num_vars, "don't care out of range");
        self.dc |= 1 << dont_care;
    }

    pub fn solution(&self) -> Solution {
        minimize(self.num_vars, self.on, self.dc)
    }

    /// The minimal sum of products, e.g. `B'D' + BD`.
    pub fn solve(&self) -> String {
        self.solution().expression()
    }

    pub fn num_vars(&self) -> u32 {
        self.num_vars
    }

    pub fn minterms(&self) -> Vec<u32> {
        bits(self.on).collect()
    }

    /// Don't cares that are not also minterms.
    pub fn dont_cares(&self) -> Vec<u32> {
        bits(self.dc & !self.on).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(ms: &[u32]) -> u64 {
        ms.iter().fold(0, |s, &m| s | 1 << m)
    }

    fn expr(n: u32, on: &[u32], dc: &[u32]) -> String {
        minimize(n, set(on), set(dc)).expression()
    }

    /// Small deterministic PRNG (xorshift64*), so the tests need no crates.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 >> 12;
            self.0 ^= self.0 << 25;
            self.0 ^= self.0 >> 27;
            self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
        }
    }

    /// Every cube in n variables, by brute force.
    fn all_cubes(n: u32) -> impl Iterator<Item = Cube> {
        (0u32..1 << n).flat_map(move |mask| {
            (0u32..1 << n).filter(move |v| v & !mask == 0).map(move |v| Cube::new(mask, v))
        })
    }

    fn brute_primes(n: u32, on: u64, dc: u64) -> Vec<Cube> {
        let f = on | dc;
        let imps: Vec<Cube> = all_cubes(n).filter(|c| c.set(n) & !f == 0).collect();
        let mut primes: Vec<Cube> = imps
            .iter()
            .copied()
            .filter(|c| !imps.iter().any(|d| d != c && c.set(n) & !d.set(n) == 0))
            .collect();
        primes.sort();
        primes
    }

    /// Exhaustive optimum over subsets of the primes (small n only).
    fn brute_cost(n: u32, on: u64, primes: &[Cube]) -> u32 {
        let useful: Vec<Cube> = primes.iter().copied().filter(|c| c.set(n) & on != 0).collect();
        assert!(useful.len() <= 20, "too many primes for brute force");
        (0u32..1 << useful.len())
            .filter_map(|pick| {
                let (mut cov, mut cost) = (0u64, 0u32);
                for (_, c) in useful.iter().enumerate().filter(|(i, _)| pick >> i & 1 == 1) {
                    cov |= c.set(n);
                    cost += TERM_COST + c.literal_count();
                }
                (cov & on == on).then_some(cost)
            })
            .min()
            .unwrap_or(0)
    }

    fn cost(cover: &[Cube]) -> u32 {
        cover.iter().map(|c| TERM_COST + c.literal_count()).sum()
    }

    fn check_valid(n: u32, on: u64, dc: u64, sol: &Solution) {
        let covered = sol.cover.iter().fold(0, |s, c| s | c.set(n));
        assert_eq!(covered & on, on, "cover misses an ON minterm");
        assert_eq!(covered & !(on | dc), 0, "cover includes an OFF minterm");
    }

    #[test]
    fn known_functions() {
        assert_eq!(expr(2, &[0, 1], &[]), "A'");
        assert_eq!(expr(3, &[0, 2, 4, 5, 6], &[]), "C' + AB'");
        assert_eq!(expr(4, &[0, 2, 5, 7, 8, 10, 13, 15], &[]), "B'D' + BD");
        assert_eq!(expr(4, &[0, 1, 2, 3, 8, 9, 10, 11], &[]), "B'");
        assert_eq!(expr(3, &[], &[1, 2]), "0");
        assert_eq!(expr(3, &[0, 1, 2, 3, 4, 5, 6, 7], &[]), "1");
        assert_eq!(expr(2, &[0, 1, 2], &[3]), "1");
        // Single minterm with an adjacent don't care: the old solver printed A'B'.
        assert_eq!(expr(2, &[0], &[1]), "A'");
        // Minterm also listed as a don't care stays a minterm.
        assert_eq!(expr(2, &[3], &[3]), "AB");
        // Classic cyclic core: no essential primes, two equal optima.
        let sol = minimize(3, set(&[0, 1, 2, 5, 6, 7]), 0);
        assert_eq!(sol.cover.len(), 3);
        assert!(sol.primes.iter().all(|p| !p.essential));
        assert_eq!(expr(6, &(0..64).step_by(2).collect::<Vec<_>>(), &[]), "F'");
    }

    #[test]
    fn primes_match_brute_force() {
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        for n in 1..=5 {
            for _ in 0..300 {
                let (a, b) = (rng.next() & universe(n), rng.next() & universe(n));
                let (on, dc) = (a & !b, a & b & rng.next());
                let mut fast = prime_implicants(n, on, dc);
                fast.sort();
                assert_eq!(fast, brute_primes(n, on, dc), "n={n} on={on:#x} dc={dc:#x}");
            }
        }
    }

    /// Every 3-variable function with every don't-care pattern (3^8 cases),
    /// checked against exhaustive search.
    #[test]
    fn exhaustive_three_variables() {
        for code in 0..3u32.pow(8) {
            let (mut on, mut dc, mut c) = (0u64, 0u64, code);
            for m in 0..8 {
                match c % 3 {
                    1 => on |= 1 << m,
                    2 => dc |= 1 << m,
                    _ => {}
                }
                c /= 3;
            }
            let sol = minimize(3, on, dc);
            assert!(sol.exact);
            check_valid(3, on, dc, &sol);
            let primes: Vec<Cube> = sol.primes.iter().map(|p| p.cube).collect();
            assert_eq!(cost(&sol.cover), brute_cost(3, on, &primes), "on={on:#x} dc={dc:#x}");
        }
    }

    #[test]
    fn random_four_variables_are_optimal() {
        let mut rng = Rng(42);
        for _ in 0..3000 {
            let (a, b) = (rng.next() & 0xFFFF, rng.next() & 0xFFFF);
            let (on, dc) = (a & !b, a & b & rng.next());
            let sol = minimize(4, on, dc);
            check_valid(4, on, dc, &sol);
            let primes: Vec<Cube> = sol.primes.iter().map(|p| p.cube).collect();
            if primes.len() <= 16 {
                assert_eq!(cost(&sol.cover), brute_cost(4, on, &primes), "on={on:#x} dc={dc:#x}");
            }
        }
    }

    #[test]
    fn every_four_variable_function_is_covered_exactly() {
        for on in 0..=0xFFFFu64 {
            let sol = minimize(4, on, 0);
            assert!(sol.exact);
            check_valid(4, on, 0, &sol);
        }
    }

    #[test]
    fn six_variables_stay_exact_and_valid() {
        let mut rng = Rng(7);
        for _ in 0..2000 {
            let (a, b) = (rng.next(), rng.next());
            let (on, dc) = (a & !b, a & b & rng.next());
            let sol = minimize(6, on, dc);
            assert!(sol.exact, "budget exhausted for on={on:#x} dc={dc:#x}");
            check_valid(6, on, dc, &sol);
        }
    }

    #[test]
    fn essential_flags() {
        // B'D' and BD are both essential for this function.
        let sol = minimize(4, set(&[0, 2, 5, 7, 8, 10, 13, 15]), 0);
        assert!(sol.primes.iter().all(|p| p.essential));
    }

    #[test]
    fn builder_api() {
        let mut s = KmapSolver::new(3);
        for m in [1, 3, 5, 7] {
            s.add_minterm(m);
        }
        s.add_dont_care(3);
        assert_eq!(s.solve(), "C");
        assert_eq!(s.minterms(), vec![1, 3, 5, 7]);
        assert!(s.dont_cares().is_empty());
        assert_eq!(KmapSolver::from_truth_table(&[false, true, false, true]).solve(), "B");
    }
}
