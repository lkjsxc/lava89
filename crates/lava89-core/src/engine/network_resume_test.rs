#![allow(clippy::expect_used)]
use super::*;
#[path = "network_resume_fixture_test.rs"]
mod fixture;
use fixture::*;

#[test]
fn partial_replay_matches_uninterrupted_controls() {
    let notes = events();
    for family in [
        Family::Exact,
        Family::ExactFull,
        Family::Timeline,
        Family::Tag,
        Family::Time,
        Family::Truncated,
    ] {
        for backlog in [false, true] {
            let (control, _, _, _) = run(family, &notes, false, false, backlog);
            let (before, partial, bytes_before, time_before) =
                run(family, &notes, true, false, backlog);
            let (after, _, bytes_after, time_after) = run(family, &notes, true, true, backlog);
            assert_eq!(before, control, "{family:?} baseline");
            assert_eq!(after, control, "{family:?} candidate");
            let should_resume = matches!(family, Family::Exact | Family::ExactFull) && !backlog;
            assert_eq!(bytes_after < bytes_before, should_resume);
            assert_eq!(time_after < time_before, should_resume);
            eprintln!(
                "{family:?} backlog={backlog} partial_bytes={partial} replay={bytes_before}/{bytes_after} model_completion_ms={time_before}/{time_after}"
            );
        }
    }
}

#[test]
fn evicted_or_unverified_ids_and_changed_quota_force_full_replay() {
    let notes = events();
    let (mut n, mut store, _, first) = setup(Family::ExactFull, &notes);
    deliver(&mut n, &mut store, &first[1], &notes[0], true, NOW + 220);
    let r = n.requests.values().next().expect("request");
    let mut filter = r.filter.clone();
    let empty = Store::new(100);
    assert!(!r.resume_ids(&mut filter, 3, Some(&empty)));
    assert!(!r.resume_ids(&mut filter, 2, Some(&store)));
    assert_eq!(filter, r.filter);
    let mut prefix = filter.clone();
    prefix.ids.as_mut().expect("ids")[0] = "abc".into();
    assert!(!r.resume_ids(&mut prefix, 3, Some(&store)));
}
