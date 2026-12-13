use super::{
    types::*,
    votes::{Note, Term, Votes},
};
use crate::store::compact::encode_id;
use std::cmp::Reverse;

#[derive(Default)]
pub(super) struct Rank {
    cursor: usize,
    tags: Vec<usize>,
    words: Vec<usize>,
    notes: Vec<usize>,
}
fn top<K: Ord>(rows: &mut Vec<usize>, i: usize, key: impl Fn(usize) -> K) {
    let candidate = key(i);
    let at = rows.partition_point(|&j| key(j) < candidate);
    if at < 32 {
        if rows.len() == 32 {
            rows.pop();
        }
        rows.insert(at, i);
    }
}

impl Rank {
    pub fn step(&mut self, votes: &Votes) -> bool {
        let i = self.cursor;
        self.cursor += 1;
        if let Some(((kind, _), count)) = votes.terms.get(i) {
            if *count >= 2 {
                let rows = if *kind == TermKind::Hashtag {
                    &mut self.tags
                } else {
                    &mut self.words
                };
                top(rows, i, |j| {
                    let ((kind, key), n) = &votes.terms[j];
                    (Reverse(*n), key.as_ref(), *kind)
                });
            }
        } else {
            let i = i - votes.terms.len();
            let Some(note) = votes.notes.get(i) else {
                return true;
            };
            if note.union > 0 {
                top(&mut self.notes, i, |j| {
                    let n = &votes.notes[j];
                    (Reverse(n.reaction), Reverse(n.repost), Reverse(n.at), n.id)
                });
            }
        }
        false
    }

    pub fn snapshot(&self, votes: &Votes, c: &mut Coverage) -> Snapshot {
        let terms = |indices: &[usize]| indices.iter().map(|&i| term(&votes.terms[i])).collect();
        let mut result = Snapshot {
            hashtags: terms(&self.tags),
            terms: terms(&self.words),
            notes: self.notes.iter().map(|&i| note(&votes.notes[i])).collect(),
        };
        // Reserve 2 KiB for envelope, coverage and all reasons. Subtract exact
        // JSON row bytes once, dropping the longest table's tail on overflow.
        let mut bytes = 2048 + serde_json::to_vec(&result).map_or(usize::MAX - 2048, |v| v.len());
        while bytes > 16384 {
            let n = result.notes.len();
            let t = result.terms.len();
            let h = result.hashtags.len();
            let removed = if n >= t && n >= h {
                result.notes.pop().map(length)
            } else if t >= h {
                result.terms.pop().map(length)
            } else {
                result.hashtags.pop().map(length)
            };
            let Some(size) = removed else { break };
            bytes -= size;
            c.resource_omitted += 1;
        }
        result
    }
}
fn length(row: impl serde::Serialize) -> usize {
    serde_json::to_vec(&row).map_or(0, |v| v.len())
}
fn term(((kind, key), count): &(Term, u32)) -> TermRow {
    TermRow {
        kind: *kind,
        key: key.to_string(),
        unique_authors: *count,
    }
}
fn note(n: &Note) -> NoteRow {
    NoteRow {
        id: encode_id(&n.id),
        author: encode_id(&n.author),
        created_at_s: n.at,
        reaction_authors: n.reaction,
        repost_authors: n.repost,
        engagement_authors: n.union,
    }
}
