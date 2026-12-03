//! Exactly one signed wallet rollover and encrypted history for a paid melt.
use super::*;
use lava89_core::engine::accounts::secret::SecretText;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};

pub(super) async fn signed(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    j: &journal::Journal,
) -> Result<Vec<NostrEvent>, &'static str> {
    let journal::Action::Withdraw {
        quote,
        deleted,
        fee: Some(fee),
        ..
    } = &j.action
    else {
        return Err("internal");
    };
    let make = |kind, tags, content| UnsignedNostrEvent {
        pubkey: job.account.clone(),
        created_at: crate::measure::epoch_now() / 1000,
        kind,
        tags,
        content,
    };
    let content = setup_signer::encrypt(host, job, &j.token()?).await?;
    let token = setup_signer::sign(host, job, make(7375, vec![], content)).await?;
    let mut del_tags = vec![vec!["k".into(), "7375".into()]];
    del_tags.extend(deleted.iter().map(|id| vec!["e".into(), id.clone()]));
    let deletion = setup_signer::sign(host, job, make(5, del_tags, String::new())).await?;
    let mut tags = vec![
        vec!["direction".into(), "out".into()],
        vec!["amount".into(), quote.amount.to_string()],
        vec!["unit".into(), "sat".into()],
        vec!["method".into(), "lightning".into()],
        vec!["fee".into(), fee.to_string()],
        vec![
            "e".into(),
            token.id.clone(),
            j.relays[0].clone(),
            "created".into(),
        ],
    ];
    tags.extend(deleted.iter().map(|id| {
        vec![
            "e".into(),
            id.clone(),
            j.relays[0].clone(),
            "destroyed".into(),
        ]
    }));
    let content =
        setup_signer::encrypt(host, job, &SecretText::new(json!(tags).to_string())).await?;
    let history = setup_signer::sign(host, job, make(7376, vec![], content)).await?;
    Ok(vec![token, deletion, history])
}
