use super::*;

pub(in crate::worker) fn pump(host: &Rc<RefCell<Host>>) {
    if host.borrow().wallets.pending.is_empty() {
        return;
    }
    let mut h = host.borrow_mut();
    let pending = std::mem::take(&mut h.wallets.pending);
    for (mut task, method) in pending {
        let data =
            h.db.clone()
                .zip(h.accounts.wallets.get(&task.owner.account).cloned())
                .filter(|_| valid(&h, &task.owner));
        let (Some((db, record)), Ok(controller)) = (data, AbortController::new()) else {
            failed(&mut h, &mut task, "wallet-unavailable");
            h.scope.direct(
                task.client,
                &Session::failure(task.req, "wallet-unavailable"),
            );
            continue;
        };
        let key = (task.client, task.req.clone());
        let signal = controller.signal();
        h.wallets
            .flights
            .insert(key.clone(), (task.owner.clone(), controller));
        let weak = Rc::downgrade(host);
        wasm_bindgen_futures::spawn_local(async move {
            let outcome = run(&db, &record, &task, method, &signal).await;
            if let Some(host) = weak.upgrade() {
                let mut h = host.borrow_mut();
                h.wallets.flights.remove(&key);
                if h.stopped || !h.sessions.contains_key(&task.client) {
                    return;
                }
                let outcome = if signal.aborted() || !valid(&h, &task.owner) {
                    Err("wallet-uncertain")
                } else {
                    outcome
                };
                let output = match outcome {
                    Ok(Reply::Balance(amount)) => {
                        h.wallets
                            .balances
                            .insert(task.owner.account, (task.owner.nonce, amount));
                        h.account_revision = u64::MAX;
                        h.wake();
                        Session::accepted(task.req)
                    }
                    Ok(Reply::Paid) => {
                        h.wallets.balances.remove(&task.owner.account);
                        h.account_revision = u64::MAX;
                        h.wake();
                        Session::accepted(task.req)
                    }
                    Ok(_) => Session::failure(task.req, "wallet-refused"),
                    Err(code) => {
                        failed(&mut h, &mut task, code);
                        Session::failure(task.req, code)
                    }
                };
                h.scope.direct(task.client, &output);
            }
        });
    }
}
async fn run(
    db: &IdbDatabase,
    record: &WalletRecord,
    task: &Task,
    method: Method,
    signal: &AbortSignal,
) -> Result<Reply, &'static str> {
    let uri = wallet_crypto::unseal(db, &task.owner.account, &record.ciphertext, &record.nonce)
        .await
        .map_err(|_| "wallet-unavailable")?;
    let session = Connection::parse(&uri).map_err(|_| "wallet-unavailable")?;
    drop(uri);
    let relay = session
        .relays
        .get(record.relay_index)
        .cloned()
        .ok_or("wallet-unavailable")?;
    wallet_relay::rpc(
        session,
        &relay,
        record.capabilities.scheme,
        method,
        task.expires,
        signal,
    )
    .await
}
