use super::*;
use crate::engine::{
    action_window::{
        Request,
        edit::{Change, Edit},
    },
    protocol::Output,
};

fn home() -> Engine {
    let mut e = Engine::new();
    e.store.insert(event(1, 1, 3, vec![tag("p", 2)]), None);
    e.store.insert(event(10, 2, 1, vec![]), None);
    let query = Query {
        source: Source::Home,
        account: Some(id(1)),
        ..Default::default()
    };
    e.open_view("s".into(), query, true, None, false, 100_000);
    e.drain();
    e
}

// Check planning before dispatch and the actual render independently.
fn verify(e: &mut Engine, hit: bool) {
    let v = &e.views["s"];
    let old = v.window.clone().expect("window");
    let enabled = e.signed_out_global_filter;
    let read = current(&e.store, &e.network, v, enabled, &e.private_lists);
    assert_eq!(Rc::ptr_eq(&read, &old), hit);
    same(
        &read,
        &reference(&e.store, &e.network, v, enabled, &e.private_lists),
    );
    e.render("s", false);
    let new = e.views["s"].window.as_ref().expect("window");
    same(new, &read);
    assert_eq!(Rc::ptr_eq(new, &old), hit);
    let out = e.drain();
    assert!(out.iter().any(|o| matches!(o, Output::Fresh { .. })));
    assert!(out.iter().any(|o| matches!(o, Output::Visibility { .. })));
}

#[test]
fn selection_hits_still_refresh_projection_and_read_stamps() {
    let mut e = home();
    e.advance_visibility_clock(180_000);
    for n in 30..170 {
        e.insert_verified(event(n, 9, 1, vec![]), None);
        verify(&mut e, true);
    }
    assert_eq!(
        e.durable_retention_observation(180_000).events[&id(10)].minute,
        3
    );
    e.insert_verified(event(171, 9, 1, vec![tag("e", 10)]), None);
    verify(&mut e, true);
    assert_eq!(e.views["s"].rows[0].counts.replies, 1);
    e.insert_verified(event(172, 2, 0, vec![]), None);
    verify(&mut e, true);
    assert_eq!(e.views["s"].rows[0].author.name, "updated");
    assert!(e.store.note_seen(&id(10), "wss://local.test/"));
    verify(&mut e, true);
    e.insert_verified(event(173, 2, 1, vec![]), None);
    verify(&mut e, false);
    assert_eq!(e.views["s"].rows[0].id, id(173));
}

#[test]
fn absent_targets_and_anchors_outside_membership_invalidate_before_dispatch() {
    let mut e = home();
    e.insert_verified(event(22, 2, 6, vec![tag("e", 6)]), None);
    let v = e.views.get_mut("s").expect("view");
    v.history_horizon = Some(5);
    v.anchor = Some(id(4));
    verify(&mut e, false);
    e.insert_verified(event(8, 2, 1, vec![]), None);
    verify(&mut e, true);
    e.insert_verified(event(6, 9, 1, vec![]), None);
    verify(&mut e, false);
    assert_eq!(e.views["s"].rows[0].id, id(6));
    e.insert_verified(event(4, 9, 1, vec![]), None);
    verify(&mut e, false);
    assert!(e.views["s"].rows.is_empty());
}

#[test]
fn barriers_private_lists_previews_and_journal_gaps_never_hit() {
    let mut e = home();
    let rev = e.store.revision();
    e.invalidate();
    verify(&mut e, false);
    let request = Request {
        client: 1,
        req: "local".into(),
    };
    e.preview_action_window(
        request.clone(),
        Some(Edit {
            account: id(1),
            change: Change::Follow {
                pubkey: id(2),
                on: false,
            },
        }),
    );
    verify(&mut e, false);
    assert!(e.views["s"].rows.is_empty());
    e.preview_action_window(request, None);
    verify(&mut e, false);
    assert_eq!(e.store.revision(), rev);
    for n in 100..229 {
        e.insert_verified(event(n, 9, 1, vec![]), None);
    }
    verify(&mut e, false);
    e.insert_verified(
        event(230, 9, 1, (1..=65).map(|n| tag("e", n)).collect()),
        None,
    );
    verify(&mut e, false);
    e.insert_verified(event(232, 1, 10000, vec![]), None);
    verify(&mut e, false);
    e.private_lists.insert(id(232), vec![tag("p", 2)]);
    verify(&mut e, false);
    assert!(e.views["s"].rows[0].hidden_reason.is_some());
    e.private_lists.clear();
    verify(&mut e, false);
    assert!(e.views["s"].rows[0].hidden_reason.is_none());
    e.insert_verified(event(235, 2, 5, vec![tag("e", 10)]), None);
    verify(&mut e, false);
    assert!(e.views["s"].rows.is_empty());
}
