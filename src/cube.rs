//! Product terms ("cubes") and 64-bit truth-table primitives.
//!
//! Minterm `m` of an `n`-variable function has variable A as its most
//! significant bit: bit `n-1-k` of `m` is variable `k` (A, B, C, ...).
//! With at most six variables a whole truth table fits in one `u64`, so every
//! set of minterms in this crate is a `u64` bitset (bit `m` = minterm `m`).

use alloc::{string::String, vec::Vec};
use core::fmt;

/// Variable names, indexed by position (A is the most significant bit).
pub const VAR_NAMES: [char; 6] = ['A', 'B', 'C', 'D', 'E', 'F'];

/// `VAR_BIT[i]` is the set of minterms whose bit `i` is 1.
pub const VAR_BIT: [u64; 6] = [
    0xAAAA_AAAA_AAAA_AAAA,
    0xCCCC_CCCC_CCCC_CCCC,
    0xF0F0_F0F0_F0F0_F0F0,
    0xFF00_FF00_FF00_FF00,
    0xFFFF_0000_FFFF_0000,
    0xFFFF_FFFF_0000_0000,
];

/// The set of every minterm of an `n`-variable function (`n <= 6`).
#[inline]
pub const fn universe(n: u32) -> u64 {
    if n >= 6 { u64::MAX } else { (1u64 << (1u32 << n)) - 1 }
}

/// Iterates the indices of the set bits of `set`, lowest first.
#[inline]
pub fn bits(mut set: u64) -> impl Iterator<Item = u32> {
    core::iter::from_fn(move || {
        if set == 0 {
            return None;
        }
        let i = set.trailing_zeros();
        set &= set - 1;
        Some(i)
    })
}

/// A product term. `mask` holds the minterm bits that appear as literals and
/// `value` their polarity (`value & !mask == 0`, so `value` is also the
/// smallest minterm the cube covers).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Cube {
    pub mask: u32,
    pub value: u32,
}

impl Cube {
    #[inline]
    pub const fn new(mask: u32, value: u32) -> Self {
        Self { mask, value: value & mask }
    }

    /// The cube of a single minterm.
    #[inline]
    pub const fn minterm(m: u32, num_vars: u32) -> Self {
        Self::new((1 << num_vars) - 1, m)
    }

    #[inline]
    pub const fn covers(&self, minterm: u32) -> bool {
        minterm & self.mask == self.value
    }

    #[inline]
    pub const fn literal_count(&self) -> u32 {
        self.mask.count_ones()
    }

    /// Every minterm the cube covers, as a bitset: start from its lowest
    /// minterm and double the set once per free variable.
    #[inline]
    pub fn set(&self, num_vars: u32) -> u64 {
        let mut s = 1u64 << self.value;
        for i in bits(u64::from(!self.mask & ((1 << num_vars) - 1))) {
            s |= s << (1u32 << i);
        }
        s
    }

    pub fn minterms(&self, num_vars: u32) -> Vec<u32> {
        bits(self.set(num_vars)).collect()
    }

    /// The cube as a pattern over A..: `1` true, `0` complemented, `-` absent.
    pub fn pattern(&self, num_vars: u32) -> String {
        (0..num_vars)
            .rev()
            .map(|i| match (self.mask >> i & 1, self.value >> i & 1) {
                (0, _) => '-',
                (_, 1) => '1',
                _ => '0',
            })
            .collect()
    }

    /// Displays the cube as a product such as `AB'C`, or `1` for no literals.
    pub fn display(&self, num_vars: u32) -> impl fmt::Display + '_ {
        Term { cube: *self, num_vars }
    }
}

struct Term {
    cube: Cube,
    num_vars: u32,
}

impl fmt::Display for Term {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Cube { mask, value } = self.cube;
        if mask == 0 {
            return f.write_str("1");
        }
        for k in 0..self.num_vars {
            let bit = self.num_vars - 1 - k;
            if mask >> bit & 1 == 1 {
                write!(f, "{}", VAR_NAMES[k as usize])?;
                if value >> bit & 1 == 0 {
                    f.write_str("'")?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::{string::ToString, vec};

    #[test]
    fn var_bit_tables_match_definition() {
        for (i, &t) in VAR_BIT.iter().enumerate() {
            for m in 0..64u32 {
                assert_eq!(t >> m & 1, u64::from(m >> i & 1), "bit {i} minterm {m}");
            }
        }
    }

    #[test]
    fn cube_set_and_display() {
        // B'D' in four variables: minterms 0, 2, 8, 10.
        let c = Cube::new(0b0101, 0b0000);
        assert_eq!(c.minterms(4), vec![0, 2, 8, 10]);
        assert_eq!(c.display(4).to_string(), "B'D'");
        assert_eq!(c.pattern(4), "-0-0");
        assert_eq!(Cube::new(0, 0).display(3).to_string(), "1");
        assert_eq!(Cube::minterm(5, 3).display(3).to_string(), "AB'C");
        assert_eq!(universe(6), u64::MAX);
        assert_eq!(universe(3), 0xFF);
    }
}
