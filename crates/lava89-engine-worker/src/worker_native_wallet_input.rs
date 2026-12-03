use super::*;
pub(in crate::worker) fn input(h: &mut Host, client: u64, input: &I) -> bool {
    match input {
        I::WalletWatch { req, account } => {
            reconcile(h);
            let key = (client, req.clone());
            if h.native_wallet.watches.contains_key(&key) {
                return true;
            }
            if req.len() > 64 || h.native_wallet.watches.len() >= 8 {
                reply(h, &key, empty(Some(account), "failed", Some("limit")));
                return true;
            }
            if authority(h, client, account).is_none() {
                let active = h.accounts.active.as_deref() == Some(account);
                reply(
                    h,
                    &key,
                    empty(
                        active.then_some(account),
                        if active { "failed" } else { "signed-out" },
                        active.then_some("unsupported"),
                    ),
                );
                return true;
            }
            h.native_wallet.watches.insert(key.clone(), account.clone());
            if let Some(state) = &h.native_wallet.state {
                reply(h, &key, state.clone());
                if h.native_wallet.job.is_none()
                    && state["operations"][0]["type"] == "withdraw"
                    && state["operations"][0]["journal"].is_object()
                {
                    start(h, client, account);
                }
            } else {
                start(h, client, account);
            }
        }
        I::WalletClose { req } => {
            h.native_wallet.watches.remove(&(client, req.clone()));
            reconcile(h);
        }
        I::WalletCommand {
            req,
            account,
            command,
        } => {
            reconcile(h);
            if req.len() > 64
                || authority(h, client, account).is_none()
                || !h
                    .native_wallet
                    .watches
                    .iter()
                    .any(|((c, _), a)| *c == client && a == account)
            {
                return true;
            }
            let kind = command["type"].as_str().unwrap_or("");
            if kind == "setup" {
                setup::enqueue(h, client, account, req, command);
            } else if matches!(
                kind,
                "redeem"
                    | "retry"
                    | "deposit"
                    | "check"
                    | "send"
                    | "nutzap-quote"
                    | "withdraw-quote"
                    | "withdraw-address"
                    | "withdraw-address-quote"
                    | "withdraw"
            ) {
                receive::enqueue(h, client, account, req, command);
            } else if kind == "refresh" && h.native_wallet.job.is_none() {
                h.native_wallet.cancel();
                h.native_wallet.refresh = Some(req.clone());
                start(h, client, account);
            } else if matches!(
                kind,
                "setup" | "receive" | "redeem" | "send" | "retry" | "refresh"
            ) {
                let mut state = h
                    .native_wallet
                    .state
                    .clone()
                    .unwrap_or_else(|| empty(Some(account), "loading", None));
                state["operations"] = json!([{"id":req,"type":kind,"phase":"unsupported","retryable":false,"error":"unsupported"}]);
                broadcast(h, &state);
            }
        }
        _ => return false,
    }
    true
}
