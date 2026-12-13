//! Track expected FIFO order independently of the engine's 500-pointer view.
use super::batch_fixture::{BATCH, BYTES, COUNT};
use lava89_core::engine::Engine;
use std::collections::{BTreeSet, VecDeque};

#[derive(Default)]
pub struct Trace {
    expected: VecDeque<(String, usize)>,
    committed: BTreeSet<String>,
    ticks: u64,
}

impl Trace {
    pub fn expect(&mut self, id: &str, bytes: usize) {
        self.expected.push_back((id.into(), bytes));
    }

    pub fn tick(&mut self, e: &mut Engine) {
        self.ticks += 1;
        e.tick(10_000 + self.ticks);
    }

    pub fn check(&self, e: &Engine) {
        assert!(e.pending.len() <= COUNT && e.pending.payload_bytes() <= BYTES);
        assert!(e.store.len() < 16_000 && e.store.managed_bytes() < BYTES);
        assert_eq!(e.pending.len(), self.expected.len());
        assert_eq!(
            e.pending.payload_bytes(),
            self.expected.iter().map(|row| row.1).sum::<usize>()
        );
    }

    pub fn commit(&mut self, e: &mut Engine) -> usize {
        self.check(e);
        let batch = e.pending.batch();
        assert_eq!(batch.len(), self.expected.len().min(BATCH));
        for row in &batch {
            let (id, bytes) = self.expected.pop_front().expect("queued row");
            assert_eq!(row.id_hex(), id, "cache writes must keep FIFO order");
            assert_eq!(row.managed_bytes(), bytes);
            assert!(self.committed.insert(id), "each ID commits once");
        }
        e.pending.committed(&batch);
        self.check(e);
        batch.len()
    }

    pub fn acknowledged(&self, id: &str) -> bool {
        self.committed.contains(id)
    }
}
