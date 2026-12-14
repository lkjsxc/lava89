//! Hard counters complement the browser's soft monotonic time slice.
pub(super) const SCRATCH: usize = 8 * 1024 * 1024;
pub(super) const VISITS: u32 = 16384;
// Reserved for the act pass: a dense note pass cannot starve engagement.
pub(super) const ACT_VISITS: u32 = 4096;
// Per author, before a note takes a global slot: one author cannot fill the table.
pub(super) const AUTHOR_NOTES: u8 = 32;
pub(super) const NOTES: usize = 2048;
pub(super) const ACTS: usize = 4096;
pub(super) const TERMS: usize = 4096;
pub(super) const PAIRS: usize = 16384;
pub(super) const FOLLOWS: usize = 50000;
pub(super) const RULES: usize = 512;
pub(super) const TEXT: usize = 65536;
pub(super) const OPS: usize = 256;
pub(super) const BYTES: usize = 16384;

#[derive(Default, Clone, Copy, Debug)]
pub(super) struct Work {
    pub visits: usize,
    pub checks: usize,
    pub bytes: usize,
    pub comparisons: usize,
    pub operations: usize,
}
impl Work {
    pub fn charge(&mut self, bytes: usize, comparisons: usize) -> bool {
        if self.bytes + bytes > BYTES || self.comparisons + comparisons > TEXT {
            return false;
        }
        self.bytes += bytes;
        self.comparisons += comparisons;
        true
    }
    pub fn full(&self) -> bool {
        self.visits >= 128 || self.checks >= 16 || self.operations >= OPS
    }
}

// Hash tables are reserved once with trusted limits. Charge all buckets,
// including empty slots, control bytes and a margin for group alignment.
pub(super) fn table<T>(entries: usize) -> usize {
    if entries == 0 {
        return 0;
    }
    let buckets = match entries {
        1..=3 => 4,
        4..=7 => 8,
        _ => (entries * 8).div_ceil(7).next_power_of_two(),
    };
    buckets * (size_of::<T>() + 1) + 128
}
