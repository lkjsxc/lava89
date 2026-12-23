use super::*;

const ME: &str = "me";
/// Days since this device first knew the account, as list times.
fn day(n: u64) -> u64 {
    1_800_000_000 + n * 86_400
}
/// A device that has known a list of `people` since day 0.
fn device(people: usize) -> Lists {
    let mut lists = Lists::default();
    lists.see(ME, "first".into(), day(0) - 500, people, false, day(0));
    lists
}
fn arrives(lists: &mut Lists, n: u64, people: usize) -> Option<Drop> {
    lists.see(ME, format!("list-{n}"), day(n), people, false, day(n));
    lists.drop_of(ME)
}

#[test]
fn real_losses_are_told_and_ordinary_unfollowing_is_not() {
    // Sizes from the measured sample.
    for (from, to) in [
        (20, 0),
        (690, 8),
        (163, 1),
        (752, 174),
        (205, 119),
        (450, 308),
    ] {
        assert_eq!(arrives(&mut device(from), 1, to), Some(Drop { from, to }));
    }
    for (from, to) in [
        (164, 136),
        (30, 25),
        (888, 743),
        (311, 292),
        (4, 0),
        (6, 2),
        (50, 90),
    ] {
        assert_eq!(arrives(&mut device(from), 1, to), None, "{from} to {to}");
    }
}

#[test]
fn a_first_load_or_slow_relay_is_not_a_loss() {
    let mut lists = Lists::default();
    // A stale relay answers first with an old long list, then the current one.
    lists.see(ME, "old".into(), day(0) - 900_000, 500, false, day(0));
    lists.see(ME, "now".into(), day(0) - 3_600, 40, false, day(0) + 45);
    assert_eq!(lists.drop_of(ME), None);
    // An older list seen later changes nothing.
    lists.see(ME, "older".into(), day(0) - 9_000, 3, false, day(1));
    assert_eq!(lists.known[ME].people, 40);
    // A loss after that is one.
    assert_eq!(arrives(&mut lists, 2, 2), Some(Drop { from: 40, to: 2 }));
}

#[test]
fn a_loss_while_the_device_was_away_is_told_even_through_a_middle_version() {
    let mut lists = device(400);
    lists.see(ME, "b".into(), day(10), 401, false, day(31));
    lists.see(ME, "c".into(), day(20), 2, false, day(31));
    assert_eq!(lists.drop_of(ME), Some(Drop { from: 401, to: 2 }));
}

#[test]
fn the_readers_own_edits_here_are_not_a_loss() {
    let mut lists = device(12);
    for (n, people) in (0..12).rev().enumerate() {
        let n = n as u64 + 1;
        lists.see(ME, format!("own-{n}"), day(n), people, true, day(n));
        assert_eq!(lists.drop_of(ME), None);
    }
}

#[test]
fn it_is_told_once_and_goes_when_the_list_is_whole_again() {
    let mut lists = device(100);
    assert!(arrives(&mut lists, 1, 3).is_some());
    // A follow made here, or a second loss, keeps the size there was before.
    lists.see(ME, "own".into(), day(2), 4, true, day(2));
    assert_eq!(lists.drop_of(ME), Some(Drop { from: 100, to: 3 }));
    // Survives a reload.
    let mut again = Lists::default();
    again.restore(&lists.merged(None));
    assert_eq!(again.drop_of(ME), Some(Drop { from: 100, to: 3 }));
    // Recovered: gone without a press.
    again.see(ME, "back".into(), day(3), 98, true, day(3));
    assert_eq!(again.drop_of(ME), None);
    // Told: never again for that loss.
    lists.told(ME);
    assert_eq!(arrives(&mut lists, 4, 4), None);
}

#[test]
fn two_workers_agree() {
    let mut new_tab = device(20);
    let saved = new_tab.merged(None);
    let mut old_tab = Lists::default();
    old_tab.restore(&saved);
    // Five unfollows made in one tab reach the other as one step.
    new_tab.see(ME, "own".into(), day(1), 15, true, day(1));
    let saved = new_tab.merged(Some(&saved));
    old_tab.see(ME, "own".into(), day(1), 15, false, day(1));
    assert!(old_tab.drop_of(ME).is_some());
    let saved = old_tab.merged(Some(&saved));
    assert_eq!(old_tab.drop_of(ME), None);
    // A real loss closed in one is closed in the other.
    for lists in [&mut new_tab, &mut old_tab] {
        assert!(arrives(lists, 2, 1).is_some());
    }
    new_tab.told(ME);
    let saved = new_tab.merged(Some(&saved));
    old_tab.merged(Some(&saved));
    assert_eq!(old_tab.drop_of(ME), None);
}

#[test]
fn a_loss_only_this_worker_saw_and_other_accounts_records_are_kept() {
    let mut lists = device(50);
    let saved = lists.merged(None).replace("me", "other");
    assert!(arrives(&mut lists, 1, 0).is_some());
    let saved = lists.merged(Some(&saved));
    assert!(lists.drop_of(ME).is_some());
    assert!(saved.contains("other") && saved.contains(ME));
    lists.removed.insert("other".into());
    assert!(!lists.merged(Some(&saved)).contains("other"));
}
