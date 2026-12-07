//! One destination. Transient HTTP failures can retry or permit fallback.
use super::*;
use lava89_core::engine::{
    feedback::ServerEvidence,
    upload::{AttemptFailure, Retry},
};
use lava89_protocol::upload;

impl Task {
    fn record<T>(
        &self,
        host: &Rc<RefCell<Host>>,
        server: &str,
        blossom: bool,
        result: Result<T, AttemptFailure>,
    ) -> Result<T, AttemptFailure> {
        self.current(&host.borrow())?;
        host.borrow_mut().engine.observe_server(
            server,
            if blossom { "blossom" } else { "nip96" },
            ServerEvidence::Required(result.as_ref().map(|_| ()).map_err(|error| error.code)),
        );
        result
    }

    async fn discover(
        &self,
        host: &Rc<RefCell<Host>>,
        server: &str,
        blossom_failure: Option<AttemptFailure>,
    ) -> Result<String, AttemptFailure> {
        self.progress(&host.borrow(), "discovering", 0);
        let result = http::discover_for(server, self.deadline, Some(&self.signal))
            .await
            .map_err(|error| blossom_failure.unwrap_or(error.attempt));
        self.record(host, server, false, result)
    }

    pub(super) async fn run_server(
        &self,
        host: &Rc<RefCell<Host>>,
        server: &str,
    ) -> Result<serde_json::Value, AttemptFailure> {
        self.current(&host.borrow())?;
        if !lava89_core::engine::settings::valid_server(server) {
            return Err("rejected".into());
        }
        let nip96 = host.borrow().engine.upload_is_nip96(server);
        let hash = upload::hash(&self.bytes);
        let mut blossom = !nip96;
        let mut endpoint = if blossom {
            lava89_protocol::blossom_upload_endpoint(server).ok_or("rejected")?
        } else {
            self.discover(host, server, None).await?
        };
        let mut retry = Retry::default();
        let mut auth: Option<(u64, String)> = None;
        let response = loop {
            self.current(&host.borrow())?;
            // Reuse recent authorization for this endpoint. Renew before a later retry
            // so NIP-98 has time to receive the request inside its suggested window.
            if auth
                .as_ref()
                .is_none_or(|(at, _)| now().saturating_sub(*at) >= 20_000)
            {
                self.progress(&host.borrow(), "signing", 0);
                let at = now();
                let signed = signing::sign_for(
                    host,
                    self.id,
                    self.deadline,
                    upload::auth(self.account.clone(), at / 1000, &endpoint, &hash, blossom),
                    Some(&self.signal),
                    Some(&self.req),
                )
                .await?;
                auth = Some((at, upload::authorization(&signed).map_err(|_| "internal")?));
            }
            self.current(&host.borrow())?;
            self.progress(&host.borrow(), "uploading", 0);
            let response = http::send(
                &endpoint,
                &auth.as_ref().ok_or("internal")?.1,
                &self.name,
                &self.mime,
                &self.bytes,
                blossom,
                (self.deadline, &self.signal),
            )
            .await;
            let error = match response {
                Ok(response) => break response,
                Err(error) => error,
            };
            self.current(&host.borrow())?;
            if http::retry_wait(&mut retry, &error, self.deadline, &self.signal).await? {
                continue;
            }
            // Some NIP-96 hosts refuse Blossom preflight without exposing a status.
            // Preserve the original network failure if discovery cannot prove NIP-96.
            let network = error.attempt.fallback && error.attempt.code == "upload-network";
            if blossom && (matches!(error.status, Some(404 | 405)) || network) {
                endpoint = self
                    .discover(host, server, network.then_some(error.attempt))
                    .await?;
                blossom = false;
                retry = Retry::default();
                auth = None;
                continue;
            }
            return self.record(host, server, blossom, Err(error.attempt));
        };
        let body = if !blossom && response.status == 202 {
            self.progress(&host.borrow(), "processing", 0);
            // The accepted upload owns the job. A failed poll can never restart it.
            self.record(
                host,
                server,
                blossom,
                http::processed(response, self.deadline, &self.signal)
                    .await
                    .map_err(Into::into),
            )?
        } else {
            response.body
        };
        self.record(
            host,
            server,
            blossom,
            upload::uploaded(&body, &self.mime, &hash, blossom)
                .ok_or_else(|| "upload-response".into()),
        )
    }
}
