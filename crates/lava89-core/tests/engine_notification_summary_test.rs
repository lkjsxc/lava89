#![allow(clippy::expect_used, clippy::panic)]
mod engine_review_support;
use engine_review_support::*;
use lava89_core::engine::{Engine, wire};
use serde_json::json;
use std::time::Instant;

fn fixture(groups: usize) -> (Engine, [String; 2]) {
    let accounts = ["aa".repeat(32), "bb".repeat(32)];
    let mut e = Engine::new();
    let template = event(
        1,
        1,
        "Retained note with a body and a https://example.test/link",
        vec![],
    );
    for (a, account) in accounts.iter().enumerate() {
        for i in 0..groups {
            let mut row = template.clone();
            row.id = format!("{:064x}", 1 + a * groups + i);
            row.created_at = 100 + i as u64;
            row.tags = vec![vec!["p".into(), account.clone()]];
            e.store.insert(row, None);
        }
    }
    (e, accounts)
}

#[test]
fn measure_notification_summary() {
    for groups in [250, 1000, 4000] {
        let (mut e, accounts) = fixture(groups);
        let t = Instant::now();
        for account in &accounts {
            assert_eq!(wire::unread_count(&e, account), groups);
        }
        let closed = t.elapsed().as_secs_f64() * 500.0;
        let mut sessions = [wire::Session::default(), wire::Session::default()];
        let t = Instant::now();
        for (i, s) in sessions.iter_mut().enumerate() {
            accept(
                s,
                &mut e,
                json!({"t":"open","sub":format!("news-{i}"),"query":{"source":"notifications","account":accounts[i]}}),
                0,
            );
            let _ = output(s, &mut e);
        }
        let open = t.elapsed().as_secs_f64() * 500.0;
        println!("groups={groups} badge_ms_per_account={closed:.3} open_ms_per_page={open:.3}");
        if groups == 1000 {
            assert!(
                closed < 100.0,
                "1000-group badge exceeded 100ms: {closed:.3}"
            );
        }
    }
}
