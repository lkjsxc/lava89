use lava89_core::{reactions, store::Store};
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

#[test]
fn reaction_chips_counts_and_ownership_follow_only_the_final_target() {
    let key = generate_secret_key();
    let sign = |kind, tags| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: 10,
                kind,
                tags,
                content: "+".into(),
            },
            &key,
        )
        .unwrap_or_else(|_| unreachable!("valid fixture"))
    };
    let ancestor = "a".repeat(64);
    let target = "b".repeat(64);
    let mut store = Store::new(100);
    let reaction = sign(
        7,
        vec![
            vec!["e".into(), ancestor.clone()],
            vec!["e".into(), target.clone()],
        ],
    );
    let me = reaction.pubkey.clone();
    store.insert(reaction.clone(), None);
    store.insert(sign(1, vec![vec!["q".into(), ancestor.clone()]]), None);
    assert_eq!(store.referencing(&ancestor).len(), 2);
    assert!(store.reactions(&ancestor).is_empty());
    assert!(reactions::chips(&store.reactions(&ancestor), Some(&me)).is_empty());
    assert_eq!(store.counts(&ancestor).2, 0);
    let chips = reactions::chips(&store.reactions(&target), Some(&me));
    assert_eq!(chips.len(), 1);
    assert_eq!(chips[0].own.as_deref(), Some(reaction.id.as_str()));
    assert_eq!(chips[0].count, 1);
}
