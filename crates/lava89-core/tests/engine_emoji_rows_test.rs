#![allow(clippy::expect_used)]
//! The picker lists every custom emoji of a large list and says when its row bound is reached.
mod engine_emoji_support;
use engine_emoji_support::{emoji, rows, signed, tag};
use lava89_core::engine::Engine;
use lava89_protocol::generate_secret_key;
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn picker(sets: &[usize], direct: usize) -> serde_json::Value {
    let mut engine = Engine::new();
    let mut list = Vec::new();
    for n in 0..direct {
        list.push(emoji(
            &format!("d{n}"),
            &format!("https://images.test/d{n}.png"),
        ));
    }
    for (index, size) in sets.iter().enumerate() {
        let identifier = format!("set{index}");
        let mut tags = vec![tag(&["d", &identifier])];
        for n in 0..*size {
            tags.push(emoji(
                &format!("s{index}_{n}"),
                &format!("https://images.test/{index}/{n}.png"),
            ));
        }
        let set = signed(&generate_secret_key(), 20, 30030, tags);
        list.push(tag(&["a", &format!("30030:{}:{identifier}", set.pubkey)]));
        engine.store.insert(set, None);
    }
    let owner = signed(&generate_secret_key(), 20, 10030, list);
    let account = owner.pubkey.clone();
    engine.store.insert(owner, None);
    rows(&mut engine, Some(&account))
}

#[test]
fn several_sets_past_the_old_four_hundred_rows_all_reach_the_picker() -> Result {
    let out = picker(&[300, 300, 300], 100);
    let rows = out["rows"].as_array().ok_or("rows")?;
    assert_eq!(rows.len(), 1000);
    assert_eq!(rows[0]["code"], "d0");
    assert_eq!(rows[999]["code"], "s2_299");
    assert_eq!(out["atBottom"], true);
    Ok(())
}

#[test]
fn one_full_set_fits_and_the_bound_stays_unfinished() -> Result {
    let out = picker(&[4000, 200], 0);
    let rows = out["rows"].as_array().ok_or("rows")?;
    assert_eq!(rows.len(), 4096, "the bound holds");
    assert_eq!(rows[3999]["code"], "s0_3999", "the first set is whole");
    assert_eq!(
        out["atBottom"], false,
        "a cut list is never reported complete"
    );
    Ok(())
}
