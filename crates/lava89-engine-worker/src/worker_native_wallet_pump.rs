use super::*;
pub(in crate::worker) fn pump(host: &Rc<RefCell<Host>>) {
    let next = {
        let mut h = host.borrow_mut();
        reconcile(&mut h);
        if h.native_wallet.state.is_none()
            && let Some(((client, _), account)) = h.native_wallet.watches.first_key_value()
        {
            let (client, account) = (*client, account.clone());
            start(&mut h, client, &account);
        }
        if h.native_wallet.job.is_none()
            && h.native_wallet
                .poll_at
                .is_some_and(|at| at <= crate::measure::epoch_now())
        {
            h.native_wallet.poll_at = None;
            if let Some(((client, _), account)) = h.native_wallet.watches.first_key_value() {
                let (client, account) = (*client, account.clone());
                h.native_wallet.polls += 1;
                start(&mut h, client, &account);
            }
        }
        h.native_wallet.ready.take().map(|job| {
            (
                job,
                h.native_wallet.setup_request.take(),
                h.native_wallet.redeem_request.take(),
            )
        })
    };
    if let Some((job, request, redeem)) = next {
        let weak = Rc::downgrade(host);
        wasm_bindgen_futures::spawn_local(async move {
            let Some(host) = weak.upgrade() else { return };
            if let Some(request) = request {
                let (state, approval) = setup::run(&host, &job, request).await;
                let mut h = host.borrow_mut();
                if check(&h, &job).is_ok() {
                    h.native_wallet.job = None;
                    h.native_wallet.approval = approval;
                    h.native_wallet.state = Some(state.clone());
                    broadcast(&h, &state);
                }
                return;
            }
            let result = receive::execute(&host, &job, redeem).await;
            let mut h = host.borrow_mut();
            if check(&h, &job).is_err() {
                return;
            }
            let mut state = result.unwrap_or_else(|error| {
                empty(
                    Some(&job.account),
                    "failed",
                    Some(match error {
                        "signer-refused" | "signer-missing" | "signer-timeout" | "unsupported"
                        | "offline" => error,
                        _ => "network",
                    }),
                )
            });
            if let Some(id) = h.native_wallet.refresh.take()
                && state["operations"]
                    .as_array()
                    .is_none_or(|ops| ops.is_empty())
            {
                let failed = state["phase"] == "failed";
                state["operations"] = json!([{"id":id,"type":"refresh","phase":if failed {"failed"} else {"complete"},"retryable":false}]);
            }
            h.native_wallet.job = None;
            if h.native_wallet.polls < 6
                && state["operations"].as_array().is_some_and(|ops| {
                    ops.iter()
                        .any(|op| op["phase"] == "awaiting-payment" || op["phase"] == "pending")
                })
            {
                let delay = (2000u64 << h.native_wallet.polls).min(30_000);
                h.native_wallet.poll_at = Some(crate::measure::epoch_now() + delay);
            } else {
                h.native_wallet.poll_at = None;
            }
            h.native_wallet.state = Some(state.clone());
            broadcast(&h, &state);
        });
    }
}
