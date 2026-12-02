//! Scoped deletion reuses upload leases, deadlines and exact signer validation.
use super::*;
use lava89_protocol::{media_delete as policy, upload};
use serde_json::{Value, json};

impl Task {
    pub(super) async fn run_delete(&self, host: &Rc<RefCell<Host>>) {
        let result = self.delete_one(host).await;
        let mut h = host.borrow_mut();
        if !h.upload_control.finish(&self.lease) {
            return;
        }
        h.upload_inflight = h.upload_inflight.saturating_sub(1);
        if !h.stopped {
            h.scope.direct(
                self.id,
                &W::MediaDeleteResult {
                    req: self.req.clone(),
                    ok: result["ok"].as_bool().unwrap_or(false),
                    media_delete: result,
                },
            );
        }
    }
    fn delete_current(&self, h: &Host) -> Result<(), &'static str> {
        self.current(h)?;
        if h.accounts.active.as_deref() != Some(&self.account) {
            return Err("signed-out");
        }
        Ok(())
    }
    async fn delete_one(&self, host: &Rc<RefCell<Host>>) -> Value {
        let (raw, hash) = self.delete.as_ref().expect("delete task");
        let url = policy::media_url(raw);
        let name = url.as_ref().map(policy::host_label);
        let hash = hash.as_deref().filter(|s| policy::valid_hash(s));
        let mut protocol: Option<&str> = None;
        let mut status_code = None;
        let outcome: Result<&str, &str> = async {
            self.delete_current(&host.borrow())
                .map_err(account_status)?;
            let url = url.as_ref().ok_or("unsupported")?;
            let hash = hash.ok_or("unsupported")?;
            if policy::canonical_hash(url).is_some_and(|path| path != hash) {
                return Err("unsupported");
            }
            let (configured, nip96) = {
                let h = host.borrow();
                let servers = h.engine.upload_servers(&self.account);
                (
                    servers.iter().any(|s| {
                        policy::matches_server(url, s)
                            && h.engine.server_row(s)["protocol"] != "blossom"
                    }),
                    servers
                        .iter()
                        .any(|s| policy::matches_server(url, s) && h.engine.upload_is_nip96(s)),
                )
            };
            let blossom_target = policy::blossom_target(url, hash);
            let blossom = !policy::known_nip96(url) && !nip96 && blossom_target.is_some();
            let endpoint = if blossom {
                protocol = Some("blossom");
                blossom_target.ok_or("unsupported")?
            } else {
                if !policy::known_nip96(url) && !configured {
                    return Err("unsupported");
                }
                protocol = Some("nip96");
                let discovery = format!(
                    "{}/.well-known/nostr/nip96.json",
                    url.origin().ascii_serialization()
                );
                let response = crate::browser::http::request_for_signal(
                    &discovery,
                    "application/json",
                    65536,
                    "GET",
                    (None, None, None),
                    self.deadline.wait(clock(), 30_000).map_err(|_| "failed")?,
                    Some(&self.signal),
                )
                .await
                .map_err(|_| "failed")?;
                self.delete_current(&host.borrow())
                    .map_err(account_status)?;
                if response.status != 200 {
                    return Err("unsupported");
                }
                let data: Value =
                    serde_json::from_str(&response.body).map_err(|_| "unsupported")?;
                policy::nip96_target(url, data["api_url"].as_str().ok_or("unsupported")?, hash)
                    .ok_or("unsupported")?
            };
            self.delete_current(&host.borrow())
                .map_err(account_status)?;
            let signed = signing::sign_for(
                host,
                self.id,
                self.deadline,
                policy::auth(self.account.clone(), now() / 1000, &endpoint, hash, blossom),
                Some(&self.signal),
                Some(&self.req),
            )
            .await
            .map_err(|_| "signer-rejected")?;
            self.delete_current(&host.borrow())
                .map_err(account_status)?;
            let auth = upload::authorization(&signed).map_err(|_| "failed")?;
            let response = crate::browser::http::request_for_signal(
                &endpoint,
                "application/json",
                65536,
                "DELETE",
                (None, None, Some(&auth)),
                self.deadline.wait(clock(), 30_000).map_err(|_| "failed")?,
                Some(&self.signal),
            )
            .await
            .map_err(|_| "failed")?;
            status_code = Some(response.status);
            match response.status {
                200 | 204 => Ok("deleted"),
                404 => Err("not-found"),
                401 | 403 => Err("unauthorized"),
                429 => Err("rate-limited"),
                _ => Err("failed"),
            }
        }
        .await;
        let status = outcome.unwrap_or_else(|e| e);
        let mut result = json!({"ok":outcome.is_ok(),"status":status,"host":name,"protocol":protocol,"sha256":hash});
        if let Some(code) = status_code {
            result["httpStatus"] = json!(code);
        }
        result
    }
}

fn account_status(code: &str) -> &'static str {
    match code {
        "signed-out" => "signed-out",
        "read-only" => "read-only",
        "signer-missing" => "locked",
        _ => "failed",
    }
}
