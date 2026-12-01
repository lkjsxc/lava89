use super::*;
use lkjstr_core::engine::accounts::Accounts;

pub(in crate::worker) async fn connect(
    accounts: &mut Accounts,
    db: &IdbDatabase,
    account: &str,
    uri: &str,
    signal: &AbortSignal,
) -> Result<(), &'static str> {
    accounts.require_signer(account)?;
    if accounts.active.as_deref() != Some(account) || accounts.wallets.contains_key(account) {
        return Err("rejected");
    }
    let session = Connection::parse(uri).map_err(|_| "rejected")?;
    let (relay_index, capabilities) = wallet_relay::discover(&session, signal).await?;
    let relay = &session.relays[relay_index];
    let mut name = session.relay_name(relay_index).ok_or("rejected")?;
    if capabilities.info {
        let until = js_sys::Date::now() as u64 / 1000 + 6;
        if let Ok(Reply::Name(Some(alias))) = wallet_relay::rpc(
            session.clone(),
            relay,
            capabilities.scheme,
            Method::Info,
            until,
            signal,
        )
        .await
            && !alias.trim().is_empty()
        {
            name = alias;
        }
    }
    if signal.aborted() {
        return Err("wallet-unavailable");
    }
    let nonce = crate::browser::random_bytes()?;
    let ciphertext = wallet_crypto::seal(db, account, uri.trim(), &nonce).await?;
    if signal.aborted() {
        return Err("wallet-unavailable");
    }
    accounts.set_wallet(
        account,
        Some(WalletRecord {
            nonce,
            ciphertext,
            name,
            relay_index,
            capabilities,
        }),
    )
}
