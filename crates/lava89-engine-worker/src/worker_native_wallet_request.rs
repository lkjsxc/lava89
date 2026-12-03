use super::super::*;
use lava89_core::engine::native_wallet as wallet;
use lava89_protocol::NostrEvent;

pub(in super::super) struct Request {
    pub id: String,
    pub base: Value,
    raw: Value,
}
impl Request {
    pub fn kind(&self) -> &'static str {
        match self.raw["type"].as_str() {
            Some("deposit") => "deposit",
            Some("send") => "send",
            Some("check") => "check",
            Some("retry") => "retry",
            _ => "redeem",
        }
    }
    pub fn event(&self) -> Option<&str> {
        match self.kind() {
            "redeem" => self.raw["event"].as_str(),
            "retry" => self.raw["operation"].as_str(),
            _ => None,
        }
    }
    pub fn checking(&self) -> Value {
        let mut state = self.base.clone();
        if (self.kind() == "check" && state["operations"][0]["quote"].is_object())
            || (self.kind() == "retry" && state["operations"][0]["journal"].is_object())
        {
            state["operations"][0]["id"] = json!(self.id);
            state["operations"][0]["phase"] = json!("checking");
        } else {
            let mut op =
                json!({"id":self.id,"type":self.kind(),"phase":"checking","retryable":false});
            if let Some(event) = self.event() {
                op["event"] = json!(event);
            }
            state["operations"] = json!([op]);
        }
        state
    }
    pub fn matches(&self, j: &journal::Journal) -> bool {
        match self.kind() {
            "check" => j.kind() == "deposit" && self.raw["operation"] == j.event,
            "retry" => self.raw["operation"] == j.event,
            "redeem" => j.kind() == "redeem" && self.raw["event"] == j.event,
            _ => false,
        }
    }
}
pub(in super::super) fn enqueue(h: &mut Host, client: u64, account: &str, req: &str, raw: &Value) {
    if h.native_wallet.job.is_some() {
        return;
    }
    let kind = raw["type"].as_str().unwrap_or("");
    if matches!(kind, "redeem" | "retry" | "check")
        && !raw[if kind == "redeem" {
            "event"
        } else {
            "operation"
        }]
        .as_str()
        .is_some_and(lava89_protocol::is_event_id)
    {
        return;
    }
    let base = h
        .native_wallet
        .state
        .clone()
        .unwrap_or_else(|| empty(Some(account), "loading", None));
    h.native_wallet.cancel();
    h.native_wallet.redeem_request = Some(Request {
        id: req.into(),
        base,
        raw: raw.clone(),
    });
    start(h, client, account);
}
pub(super) async fn prepare(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    events: &BTreeMap<String, NostrEvent>,
    req: &Request,
) -> Result<journal::Journal, &'static str> {
    if loaded.ledger.partial || loaded.info.phase != "ready" {
        return Err("conflict");
    }
    match req.kind() {
        "deposit" => deposit::prepare(host, job, loaded, &req.raw).await,
        "send" => send::prepare(host, job, loaded, &req.raw).await,
        "redeem" => {
            let id = req.raw["event"].as_str().ok_or("invalid-event")?;
            if super::redeemed(loaded).contains(id) {
                return Err("conflict");
            }
            let event = events.get(id).ok_or("invalid-event")?;
            let incoming =
                wallet::nutzap(event, &job.account, &loaded.info).ok_or("invalid-event")?;
            swap::prepare(
                job,
                incoming,
                loaded.key.as_ref().ok_or("conflict")?,
                super::writes(host, job, loaded)?,
            )
            .await
        }
        _ => Err("conflict"),
    }
}
pub(super) fn operation(
    id: &str,
    kind: &str,
    phase: &str,
    error: Option<&str>,
    pending: Option<&journal::Journal>,
    payment: Option<&str>,
) -> Value {
    let mut op = json!({"id":id,"type":kind,"phase":phase,"retryable":pending.is_some()});
    if let Some(error) = error {
        op["error"] = json!(error);
    }
    if let Some(j) = pending {
        op["journal"] = json!({"operation":j.event,"event":j.event,"mint":j.mint,"amount":j.amount(),
            "phase":if j.publication.is_some() {"publishing"} else if j.proofs.is_some() {"stored"} else {"prepared"}});
        if let journal::Action::Deposit { quote: Some(q) } = &j.action {
            op["invoice"] = json!(q.invoice);
            op["quote"] = json!({"operation":j.event,"mint":j.mint,"amount":j.amount(),"invoice":q.invoice,"expiresAt":q.expiry.saturating_mul(1000)});
        }
    }
    if let Some(event) = payment {
        op["paymentEvent"] = json!(event);
    }
    op
}

/// The mint confirmed the deposit is paid or issued. This is not a completion signal.
pub(in super::super) fn deposit_progress(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    j: &journal::Journal,
) {
    let state = {
        let h = host.borrow();
        h.native_wallet.state.clone()
    };
    if let Some(mut state) = state {
        let id = state["operations"][0]["id"]
            .as_str()
            .unwrap_or(&j.event)
            .to_owned();
        state["operations"] = json!([operation(&id, "deposit", "swapping", None, Some(j), None)]);
        setup_progress::report(host, job, &state);
    }
}
