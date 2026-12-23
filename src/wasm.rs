//! Raw WebAssembly ABI, with no wasm-bindgen glue and no serialisation.
//!
//! `kmap_solve(num_vars, on_lo, on_hi, dc_lo, dc_hi)` takes the ON and
//! don't-care sets as 64-bit truth tables split into 32-bit halves. It
//! returns a pointer into linear memory to these `u32` words:
//!
//! ```text
//! [status, exact, cover_len, prime_len, cover[cover_len]..., primes[prime_len]...]
//! ```
//!
//! status: 0 ok, 1 too many variables, 2 a minterm out of range.
//! Each cube word is `mask | value << 8 | essential << 16`.
//!
//! The module is `no_std`. A panic (which would be a bug) traps, and memory
//! comes from a stack-ordered arena that is reset on every call. The solver
//! frees in reverse order of allocation, so freeing just pops the top.

use crate::cube::universe;
use crate::solver::{minimize, MAX_VARS};
use core::alloc::{GlobalAlloc, Layout};
use core::arch::wasm32;
use core::cell::{Cell, UnsafeCell};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    wasm32::unreachable()
}

const PAGE: usize = 65536;

struct Arena {
    base: Cell<usize>,
    top: Cell<usize>,
    end: Cell<usize>,
}

// SAFETY: wasm32-unknown-unknown is single-threaded.
unsafe impl Sync for Arena {}

extern "C" {
    static __heap_base: u8;
}

impl Arena {
    fn init(&self) {
        if self.base.get() == 0 {
            // The linker defines `__heap_base`; only its address is taken.
            let base = core::ptr::addr_of!(__heap_base) as usize;
            self.base.set(base);
            self.top.set(base);
            self.end.set(wasm32::memory_size(0) * PAGE);
        }
    }

    /// Frees everything; called at the start of each solve.
    fn reset(&self) {
        self.init();
        self.top.set(self.base.get());
    }

    /// Makes `[.., end)` addressable, growing linear memory if needed.
    fn reserve(&self, end: usize) -> bool {
        if end > self.end.get() {
            let pages = (end - self.end.get()).div_ceil(PAGE);
            if wasm32::memory_grow(0, pages) == usize::MAX {
                return false;
            }
            self.end.set(self.end.get() + pages * PAGE);
        }
        true
    }
}

unsafe impl GlobalAlloc for Arena {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        self.init();
        let start = (self.top.get() + layout.align() - 1) & !(layout.align() - 1);
        let end = start + layout.size();
        if !self.reserve(end) {
            return core::ptr::null_mut();
        }
        self.top.set(end);
        start as *mut u8
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if ptr as usize + layout.size() == self.top.get() {
            self.top.set(ptr as usize);
        }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // Grow or shrink the top allocation in place.
        if ptr as usize + layout.size() == self.top.get() {
            let end = ptr as usize + new_size;
            if !self.reserve(end) {
                return core::ptr::null_mut();
            }
            self.top.set(end);
            return ptr;
        }
        let new = self.alloc(Layout::from_size_align_unchecked(new_size, layout.align()));
        if !new.is_null() {
            core::ptr::copy_nonoverlapping(ptr, new, layout.size().min(new_size));
        }
        new
    }
}

#[global_allocator]
static ARENA: Arena = Arena { base: Cell::new(0), top: Cell::new(0), end: Cell::new(0) };

const HEADER: usize = 4;
const CAPACITY: usize = HEADER + 64 + 729;

struct Output(UnsafeCell<[u32; CAPACITY]>);

// SAFETY: wasm32-unknown-unknown is single-threaded, and the buffer is only
// borrowed for the length of one `kmap_solve` call.
unsafe impl Sync for Output {}

static OUTPUT: Output = Output(UnsafeCell::new([0; CAPACITY]));

#[no_mangle]
pub extern "C" fn kmap_solve(num_vars: u32, on_lo: u32, on_hi: u32, dc_lo: u32, dc_hi: u32) -> *const u32 {
    ARENA.reset();
    // SAFETY: see `Output`; no other reference to the buffer exists.
    let out = unsafe { &mut *OUTPUT.0.get() };
    out[..HEADER].fill(0);

    let on = u64::from(on_hi) << 32 | u64::from(on_lo);
    let dc = u64::from(dc_hi) << 32 | u64::from(dc_lo);
    if num_vars > MAX_VARS {
        out[0] = 1;
    } else if (on | dc) & !universe(num_vars) != 0 {
        out[0] = 2;
    } else {
        let sol = minimize(num_vars, on, dc);
        let word = |c: crate::Cube, essential: bool| c.mask | c.value << 8 | u32::from(essential) << 16;
        let mut i = HEADER;
        for &c in &sol.cover {
            out[i] = word(c, false);
            i += 1;
        }
        for p in &sol.primes {
            out[i] = word(p.cube, p.essential);
            i += 1;
        }
        out[1] = u32::from(sol.exact);
        out[2] = sol.cover.len() as u32;
        out[3] = sol.primes.len() as u32;
    }
    out.as_ptr()
}
