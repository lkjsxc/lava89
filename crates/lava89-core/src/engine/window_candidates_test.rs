#![allow(clippy::expect_used)]
use super::*;

fn stored(e: &mut Engine, notes: u64) {
    e.store
        .insert(event(1, 1, 3, vec![tag("p", 2), tag("p", 3)]), None);
    for n in 10..10 + notes {
        let row = match n % 9 {
            // A repost of a stored note, of one not stored, and of one stored later.
            0 => event(n, 2, 6, vec![tag("e", n - 7)]),
            4 => event(n, 3, 6, vec![tag("e", 900_000 + n)]),
            7 => event(n, 9, 1, vec![]),
            _ => event(n, 2 + n % 2, 1, vec![]),
        };
        e.store.insert(row, None);
    }
}

fn open(source: Source, notes: u64) -> Engine {
    let mut e = Engine::new();
    stored(&mut e, notes);
    let query = Query {
        source,
        account: Some(id(1)),
        ..Default::default()
    };
    e.open_view("s".into(), query, true, None, false, 1_000_000);
    e.drain();
    e
}

fn walked(e: &Engine) -> usize {
    WALKED.set(0);
    let v = &e.views["s"];
    let window = candidates::select(&e.store, v, true, &e.private_lists).expect("eligible");
    same(
        &window,
        &reference(&e.store, &e.network, v, true, &e.private_lists),
    );
    WALKED.get()
}

#[test]
fn a_window_near_the_head_walks_the_same_rows_however_many_are_stored() {
    for source in [Source::Home, Source::Global] {
        let [few, many] = [600, 6000].map(|notes| {
            let mut e = open(source, notes);
            e.views.get_mut("s").expect("view").after = 40;
            walked(&e)
        });
        assert!(few <= many && many < 200, "{few} rows, then {many}");
    }
}

#[test]
fn deep_windows_match_the_decoded_selection() {
    for source in [Source::Home, Source::Global] {
        let mut e = open(source, 600);
        for horizon in [None, Some(100)] {
            for sought in [0, 12, 100, 301, 304, 555, 604, 609, 900_004, 999_999] {
                for (before, after, through) in [
                    (0, 0, false),
                    (30, 40, false),
                    (0, 40, true),
                    (800, 800, false),
                ] {
                    let v = e.views.get_mut("s").expect("view");
                    v.history_horizon = horizon;
                    v.anchor = (sought != 0).then(|| id(sought));
                    v.head_through = through.then(|| id(sought));
                    (v.before, v.after) = (before, after);
                    walked(&e);
                }
            }
        }
    }
}

#[test]
fn a_kept_window_stays_true_when_the_rows_past_its_walk_change() {
    let mut e = open(Source::Home, 600);
    e.views.get_mut("s").expect("view").after = 40;
    e.render("s", false);
    // Targets of reposts near the head and far below it, then notes at both ends.
    for n in [
        900_607, 900_004, 900_013, 900_301, 900_598, 700, 9, 701, 8, 702,
    ] {
        let mut row = event(n, if n > 900_000 { 9 } else { 2 }, 1, vec![]);
        row.created_at = row.created_at.min(400);
        e.insert_verified(row, None);
        check(&e, "s");
        e.render("s", false);
        check(&e, "s");
    }
}
