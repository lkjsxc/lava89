use super::*;

fn raw(id: u64, actor: u64, kind: u64, tags: Vec<Vec<String>>) -> lava89_protocol::NostrEvent {
    // Store-level fixture intentionally bypasses signature verification.
    lava89_protocol::NostrEvent {
        id: format!("{id:064x}"),
        pubkey: format!("{actor:064x}"),
        created_at: id,
        kind,
        tags,
        content: "fixture".into(),
        sig: "00".repeat(64),
    }
}

#[test]
fn edges_read_keys_and_a_window_is_the_same_slice_of_every_row() {
    let mut e = Engine::new();
    let e_tag = |id: u64| vec![vec!["e".into(), format!("{id:064x}")]];
    for i in 1..=300 {
        let row = match i % 10 {
            0 => raw(i, 1, 6, e_tag(i - 5)), // the profile's own post, reposted
            3 => raw(i, 2, 1, vec![]),
            4 => raw(i, 1, 6, e_tag(i - 1)), // somebody else's post, reposted
            7 => raw(i, 1, 6, e_tag(i + 9000)), // a target nobody has
            _ => raw(i, 1, 1, vec![]),
        };
        e.store.insert(row, None);
    }
    let mut s = Session::default();
    let query = Query {
        source: "profile".into(),
        pubkey: Some(format!("{:064x}", 1)),
        account: Some(format!("{:064x}", 9)),
        ..Default::default()
    };
    s.queries.insert("p".into(), query);
    let (keys, placed) = s.project_source_placed("p", &e, false);
    assert_eq!(keys[0]["kind"], "profile");
    assert!(keys[1..].iter().all(|r| r.get("segments").is_none()));
    s.windows.insert("p".into(), (None, 0, 800));
    let (all, all_placed) = s.project_source_placed("p", &e, true);
    assert_eq!(placed, all_placed);
    assert_eq!(all.len(), keys.len());
    for (key, row) in keys.iter().zip(&all) {
        assert_eq!(
            (&key["kind"], &key["key"], &key["at"]),
            (&row["kind"], &row["key"], &row["at"])
        );
    }
    assert!(all[1..].iter().all(|r| r["segments"].is_array()));
    for (at, before, after) in [(0, 0, 40), (1, 0, 40), (100, 3, 7), (200, 0, 1)] {
        let key = all[at]["key"].as_str().map(str::to_owned);
        s.windows.insert("p".into(), (key, before, after));
        let (rows, _) = s.project_source_placed("p", &e, true);
        let start = (at - before).max(1);
        assert_eq!(rows[0], all[0]);
        assert_eq!(rows[1..], all[start..(at + after)], "at {at}");
    }
}
