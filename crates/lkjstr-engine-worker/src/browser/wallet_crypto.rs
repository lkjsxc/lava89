//! AES-GCM envelope with a nonextractable, structured-cloned device key.
use js_sys::{Array, Object, Reflect, Uint8Array};
use lkjstr_core::engine::accounts::secret::SecretText;
use wasm_bindgen::{JsCast, JsValue};
use web_sys::{CryptoKey, IdbDatabase, SubtleCrypto, WorkerGlobalScope};

const KEY: &str = "wallet-sealing-key-v1";

fn crypt() -> Result<SubtleCrypto, &'static str> {
    let scope: WorkerGlobalScope = js_sys::global().unchecked_into();
    Ok(scope.crypto().map_err(|_| "internal")?.subtle())
}
fn params(account: &str, nonce: &[u8; 12]) -> Result<Object, &'static str> {
    let params = Object::new();
    for (field, value) in [
        ("name", "AES-GCM".into()),
        ("iv", Uint8Array::from(nonce.as_slice()).into()),
        (
            "additionalData",
            Uint8Array::from(account.as_bytes()).into(),
        ),
    ] {
        Reflect::set(&params, &field.into(), &value).map_err(|_| "internal")?;
    }
    Ok(params)
}
async fn read_key(db: &IdbDatabase) -> Result<Option<CryptoKey>, &'static str> {
    let tx = db.transaction_with_str("kv").map_err(|_| "internal")?;
    let request = tx
        .object_store("kv")
        .and_then(|store| store.get(&KEY.into()))
        .map_err(|_| "internal")?;
    let (promise, _handlers) = super::idb::settle(&request);
    let value = super::promise::bounded(promise, 10, "Wallet storage timeout", move || {
        let _ = tx.abort();
    })
    .await
    .map_err(|_| "internal")?;
    if value.is_undefined() {
        return Ok(None);
    }
    let key = value.dyn_into::<CryptoKey>().map_err(|_| "internal")?;
    if key.extractable() {
        return Err("internal");
    }
    Ok(Some(key))
}
async fn create_key(db: &IdbDatabase) -> Result<CryptoKey, &'static str> {
    let algorithm = Object::new();
    Reflect::set(&algorithm, &"name".into(), &"AES-GCM".into()).map_err(|_| "internal")?;
    Reflect::set(&algorithm, &"length".into(), &JsValue::from_f64(256.0))
        .map_err(|_| "internal")?;
    let usage = Array::of2(&"encrypt".into(), &"decrypt".into());
    let promise = crypt()?
        .generate_key_with_object(&algorithm, false, &usage)
        .map_err(|_| "internal")?;
    let key = super::promise::bounded(promise, 10, "Wallet key timeout", || {})
        .await
        .and_then(|value| value.dyn_into::<CryptoKey>())
        .map_err(|_| "internal")?;
    if super::idb_commit::commit(db, "kv", |tx| {
        tx.object_store("kv")?
            .add_with_key(key.as_ref(), &KEY.into())?;
        Ok(())
    })
    .await
    .is_ok()
    {
        return Ok(key);
    }
    // A concurrent store may have committed the device key. Never overwrite it.
    read_key(db).await?.ok_or("internal")
}
pub async fn seal(
    db: &IdbDatabase,
    account: &str,
    uri: &str,
    nonce: &[u8; 12],
) -> Result<Vec<u8>, &'static str> {
    let key = match read_key(db).await? {
        Some(key) => key,
        None => create_key(db).await?,
    };
    let promise = crypt()?
        .encrypt_with_object_and_u8_array(&params(account, nonce)?, &key, uri.as_bytes())
        .map_err(|_| "internal")?;
    let value = super::promise::bounded(promise, 10, "Wallet sealing timeout", || {})
        .await
        .map_err(|_| "internal")?;
    Ok(Uint8Array::new(&value).to_vec())
}
pub async fn unseal(
    db: &IdbDatabase,
    account: &str,
    ciphertext: &[u8],
    nonce: &[u8; 12],
) -> Result<SecretText, &'static str> {
    let key = read_key(db).await?.ok_or("internal")?;
    let promise = crypt()?
        .decrypt_with_object_and_u8_array(&params(account, nonce)?, &key, ciphertext)
        .map_err(|_| "internal")?;
    let value = super::promise::bounded(promise, 10, "Wallet opening timeout", || {})
        .await
        .map_err(|_| "internal")?;
    let buffer = Uint8Array::new(&value);
    let bytes = buffer.to_vec();
    buffer.fill(0, 0, buffer.length());
    let text = String::from_utf8(bytes).map_err(|_| "internal")?;
    Ok(SecretText::new(text))
}
