//! Worst-case timing probe for six variables: `cargo run --release --example stress`.
use kmap_solver::minimize;
use std::time::Instant;

fn time(on: u64, dc: u64, reps: u32) -> (f64, bool) {
    let mut best = f64::MAX;
    let mut exact = true;
    for _ in 0..reps {
        let t = Instant::now();
        exact &= minimize(6, on, dc).exact;
        best = best.min(t.elapsed().as_nanos() as f64 / 1e3);
    }
    (best, exact)
}

fn main() {
    let mut x = 0x1234_5678_9ABC_DEF1u64;
    let mut rng = move || {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    };
    let mut cases = vec![(0x6996_9669_9669_6996u64, 0u64), (!0x6996_9669_9669_6996, 0)];
    for _ in 0..200_000 {
        let (a, b, c) = (rng(), rng(), rng());
        cases.extend([(a & !b, a & b & c), (a & b, c & !(a & b)), (a | b, 0)]);
    }
    let mut t: Vec<(f64, usize)> = Vec::with_capacity(cases.len());
    let mut inexact = 0;
    for (i, &(on, dc)) in cases.iter().enumerate() {
        let (us, exact) = time(on, dc, 1);
        inexact += usize::from(!exact);
        t.push((us, i));
    }
    t.sort_by(|a, b| a.0.total_cmp(&b.0));
    let pct = |p: f64| t[((t.len() - 1) as f64 * p) as usize].0;
    println!("{} cases, inexact {inexact}: p50 {:.1} us, p99 {:.1} us, p99.9 {:.1} us", t.len(), pct(0.5), pct(0.99), pct(0.999));
    // Re-time the slowest few in isolation to separate real cost from noise.
    let (worst, wi) = t.iter().rev().take(20).map(|&(_, i)| (time(cases[i].0, cases[i].1, 15).0, i)).fold((0.0, 0), |a, b| if b.0 > a.0 { b } else { a });
    println!("true worst (min of 15 runs over the 20 slowest): {worst:.1} us  on={:#x} dc={:#x}", cases[wi].0, cases[wi].1);
}
