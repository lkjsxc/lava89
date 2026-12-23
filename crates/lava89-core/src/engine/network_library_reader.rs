//! Direct demand only. Each subscription owns one REQ on each configured
//! socket. There are no app plans, delivery probes, AUTH jobs or outbox.
use super::*;
use lava89_protocol::{ClientMessage, RelayMessage, encode_client_message, matches_any_filter};

pub type LibraryReader = Library<Direct>;

#[derive(Default)]
pub struct Direct {
    // max_relays peers, each with at most one entry per budgeted subscription.
    peers: Vec<Peer>,
    // Drained by the host after each command, timer turn or socket callback.
    effects: Vec<Effect>,
}

#[derive(Default)]
struct Peer {
    url: String,
    online: bool,
    connecting: bool,
    deadline: u64,
    failures: u32,
    // Only sent wires can deliver frames. A true value records EOSE.
    wires: BTreeMap<String, bool>,
}
impl Peer {
    fn send(&mut self, message: ClientMessage, effects: &mut Vec<Effect>) {
        if let Ok(text) = encode_client_message(&message) {
            effects.push(Effect::Send(self.url.clone(), text));
        }
    }

    fn request(&mut self, id: &str, sub: &Subscription, effects: &mut Vec<Effect>) {
        let mut filters = sub.filters.clone();
        for f in &mut filters {
            f.limit = Some(f.limit.unwrap_or(200).min(200));
        }
        self.wires.insert(id.into(), false);
        self.send(
            ClientMessage::Req {
                subscription_id: id.into(),
                filters,
            },
            effects,
        );
    }

    fn retry(&mut self, now: u64, effects: &mut Vec<Effect>) {
        self.online = false;
        self.connecting = false;
        self.wires.clear();
        self.deadline = now.saturating_add(1000 << self.failures.min(6));
        self.failures = self.failures.saturating_add(1);
        effects.push(Effect::Disconnect(self.url.clone()));
    }
}

impl LibraryReader {
    pub fn with_storage(budgets: LibraryBudgets, persistent: bool) -> Result<Self, &'static str> {
        budgets.validate(!persistent)?;
        Ok(Self::new(budgets))
    }

    /// The Worker supplies serialized browser WebSocket URLs.
    pub fn configure(&mut self, urls: Vec<String>, now: u64) -> Result<(), &'static str> {
        let mut peers = Vec::<Peer>::new();
        for url in urls {
            if url.len() > 4096 || !(url.starts_with("ws://") || url.starts_with("wss://")) {
                return Err("invalid-relays");
            }
            if !peers.iter().any(|p| p.url == url) {
                if peers.len() >= self.budgets.max_relays {
                    return Err("invalid-relays");
                }
                peers.push(Peer {
                    url,
                    ..Peer::default()
                });
            }
        }
        if !self.fits(peers.len(), None) {
            return Err("subscription-limit");
        }
        for peer in std::mem::replace(&mut self.net.peers, peers) {
            self.net.effects.push(Effect::Disconnect(peer.url));
        }
        if self.net.peers.is_empty() {
            for (id, sub) in self.subs.iter_mut().filter(|(_, sub)| !sub.eose) {
                sub.eose = true;
                self.output.push(json!({"t":"eose","sub":id}));
            }
        }
        self.tick(now);
        Ok(())
    }

    pub fn relay_urls(&self) -> Vec<&str> {
        self.net.peers.iter().map(|p| p.url.as_str()).collect()
    }
    pub fn subscribe(
        &mut self,
        sub: String,
        filters: Vec<Value>,
        now: u64,
    ) -> Result<(), &'static str> {
        self.admit(&sub, filters, self.net.peers.len())?;
        if self.net.peers.is_empty() {
            self.finish(&sub);
        }
        for peer in self.net.peers.iter_mut().filter(|p| p.online) {
            peer.request(&sub, &self.subs[&sub], &mut self.net.effects);
        }
        self.tick(now);
        Ok(())
    }

    pub fn unsubscribe(&mut self, id: &str, now: u64) {
        self.subs.remove(id);
        for peer in &mut self.net.peers {
            if peer.wires.remove(id).is_some() {
                peer.send(ClientMessage::Close(id.into()), &mut self.net.effects);
            }
        }
        self.tick(now);
    }

    pub fn connected(&mut self, url: &str, _: u64) {
        if let Some(peer) = self.net.peers.iter_mut().find(|p| p.url == url) {
            peer.online = true;
            peer.connecting = false;
            for (id, sub) in &self.subs {
                peer.request(id, sub, &mut self.net.effects);
            }
        }
    }
    pub fn disconnected(&mut self, url: &str, now: u64) {
        if let Some(peer) = self.net.peers.iter_mut().find(|p| p.url == url) {
            peer.retry(now, &mut self.net.effects);
        }
    }

    pub fn message(&mut self, url: &str, text: &str, _: u64) {
        let Some(frame) = self.verified_frame(text) else {
            return;
        };
        let Some(peer) = self.net.peers.iter_mut().find(|p| p.url == url && p.online) else {
            return;
        };
        match frame {
            RelayMessage::Event {
                subscription_id: id,
                event,
            } if peer.wires.contains_key(&id)
                && self
                    .subs
                    .get(&id)
                    .is_some_and(|s| matches_any_filter(&event, &s.filters)) =>
            {
                peer.failures = 0;
                if self.budgets.cache_bytes != 0 {
                    self.store.insert(event.clone(), Some(url));
                }
                self.deliver(&id, &event);
            }
            RelayMessage::Eose(id) => {
                if let Some(done) = peer.wires.get_mut(&id) {
                    *done = true;
                    peer.failures = 0;
                    self.finish(&id);
                }
            }
            // Keep sibling requests alive. No EOSE on this wire, so the caller's
            // deadline will report an incomplete read. Retry on the next connection.
            RelayMessage::Closed {
                subscription_id, ..
            } => {
                peer.wires.remove(&subscription_id);
            }
            _ => {}
        }
    }

    fn finish(&mut self, id: &str) {
        if let Some(sub) = self.subs.get_mut(id)
            && !sub.eose
            && self
                .net
                .peers
                .iter()
                .all(|p| p.wires.get(id) == Some(&true))
        {
            sub.eose = true;
            self.output.push(json!({"t":"eose","sub":id}));
        }
    }

    fn tick(&mut self, now: u64) {
        for p in &mut self.net.peers {
            if self.subs.is_empty() {
                if p.online || p.connecting {
                    self.net.effects.push(Effect::Disconnect(p.url.clone()));
                    p.online = false;
                    p.connecting = false;
                    p.deadline = 0;
                }
            } else if !p.online && now >= p.deadline {
                if p.connecting {
                    p.retry(now, &mut self.net.effects);
                } else {
                    p.connecting = true;
                    p.deadline = now.saturating_add(15_000);
                    self.net.effects.push(Effect::Connect(p.url.clone()));
                }
            }
        }
    }
    pub fn timer_tick(&mut self, now: u64, _: u64) {
        self.tick(now);
    }
    pub fn effects(&mut self) -> Vec<Effect> {
        std::mem::take(&mut self.net.effects)
    }
}

#[cfg(test)]
#[path = "network_library_reader_test.rs"]
mod tests;
