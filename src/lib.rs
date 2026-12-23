//! Exact Karnaugh-map / two-level logic minimisation for up to six variables.
//!
//! The WebAssembly build is `no_std` (see `wasm.rs`): it has no formatting,
//! no panic machinery and a few-line arena allocator, which keeps the module
//! small. Native builds use `std` as usual.

#![cfg_attr(target_arch = "wasm32", no_std)]

extern crate alloc;

pub mod cube;
pub mod solver;

#[cfg(target_arch = "wasm32")]
mod wasm;

pub use cube::Cube;
pub use solver::{minimize, prime_implicants, KmapSolver, Prime, Solution, MAX_VARS};
