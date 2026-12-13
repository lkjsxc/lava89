use super::super::{RELAY, compose_draft, deliver};
use lava89_core::engine::{Engine, network::note_outbox::Status};
use lava89_core::store::compact::Pool;
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, finalize_event, parse_secret_key_hex,
};
use serde_json::json;

pub const BYTES: usize = 64 * 1024 * 1024;
pub const COUNT: usize = 20_000;
pub const BATCH: usize = 500;
pub const SLICE: usize = 32;

pub fn engine() -> Engine {
    let mut e = Engine::new();
    e.network.note_outbox.enabled = true;
    e.network.note_outbox.require_delivery_owner();
    e.network.configure(vec![RELAY.into()], 2_000);
    e
}

fn check_frame(event: &NostrEvent) {
    let frame = json!(["EVENT", "fixture", event]).to_string();
    assert!(frame.len() <= 1024 * 1024, "ordinary relay frame limit");
    assert!(lava89_protocol::parse_relay_message(&frame, None).is_ok());
}

pub struct Note {
    pub event: NostrEvent,
    pub raw: String,
    pub status: Status,
    pub charge: usize,
}

pub fn note(cw_bytes: usize) -> Note {
    // Public, disposable fixture keys only; never a saved account or live signer.
    let key = parse_secret_key_hex(&"01".repeat(32)).expect("fixture key");
    let (e, _, event, raw) = compose_draft(
        &key,
        json!({"text":"Accepted pressure fixture","cw":"w".repeat(cw_bytes)}),
    );
    assert!(event.content.len() <= 65_536 && event.tags.len() <= 1_000);
    check_frame(&event);
    assert!(raw.len() < 12 * 1024 * 1024);
    let charge = e
        .store
        .lease(&event.id)
        .expect("signed note lease")
        .managed_bytes();
    let status = deliver(&event, &raw);
    Note {
        event,
        raw,
        status,
        charge,
    }
}

pub struct Fillers {
    key: SecretKeyBytes,
    serial: u64,
    pub small: usize,
    pub large: usize,
}

impl Fillers {
    pub fn new() -> Self {
        let mut result = Self {
            key: parse_secret_key_hex(&"02".repeat(32)).expect("fixture key"),
            serial: 0,
            small: 0,
            large: 0,
        };
        let mut pool = Pool::default();
        let small = result.next(false);
        let large = result.next(true);
        check_frame(&small);
        check_frame(&large);
        result.small = pool.pack(small).expect("small lease").managed_bytes();
        result.large = pool.pack(large).expect("large lease").managed_bytes();
        result
    }

    pub fn next(&mut self, large: bool) -> NostrEvent {
        let content = format!("Pressure background {:08}", self.serial);
        self.serial += 1;
        let tags = if large {
            let mut fields = vec!["v".into(); 32];
            fields[0] = "fixture".into();
            vec![fields; 48]
        } else {
            vec![]
        };
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: 1_800_000_000,
                kind: 1,
                content,
                tags,
            },
            &self.key,
        )
        .expect("signed background event")
    }

    pub fn slice(&mut self, large: bool, count: usize) -> Vec<NostrEvent> {
        (0..count).map(|_| self.next(large)).collect()
    }
}
