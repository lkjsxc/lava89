# Write an lkjstr applet

## Purpose

An applet is a local tab. Rust compiles a state machine to a single Wasm
file. The applet returns a view tree and capability requests. lkjstr
draws the tree and performs approved requests. Each tab has its own
state. Device storage is shared by tabs running the same applet.

## Start here

1. Copy `applets/template` outside the lkjstr workspace. Set a unique Cargo package
   name and keep a `[lib]` with `crate-type = ["cdylib", "rlib"]`.
   Point its `lkjstr-applet` path dependency to `crates/lkjstr-applet`
   in this checkout, using an absolute path if the crate lives elsewhere.
2. Implement `Default` and `Applet`. Use `applet!(State);` once at file
   scope. Test with `cargo test --manifest-path PATH/Cargo.toml`.
3. Run `pnpm applet build PATH` at the lkjstr repository root. The command
   prints the Wasm path. The Rust target `wasm32-unknown-unknown` is required.
4. In New tab, choose Applets, then Add applet, and select that file.

```rust
use lkjstr_applet::{Applet, Effect, Message, TextStyle, View, applet};

#[derive(Default)]
struct Counter(u32);
impl Applet for Counter {
    const NAME: &'static str = "Counter";
    fn update(&mut self, message: Message) -> Vec<Effect> {
        if let Message::Event(event) = message {
            if event.id == "plus" { self.0 += 1; }
        }
        vec![]
    }
    fn view(&self) -> View {
        View::Column { children: vec![
            View::Text { text: self.0.to_string(), style: TextStyle::Heading },
            View::Button { id: "plus".into(), label: "+1".into(), disabled: false },
        ] }
    }
}
applet!(Counter);
```

The SDK's `dispatch(&mut applet, message)` runs the same update and view
as Wasm. `Init` resets state to `Default`. Keep update and view deterministic,
use the message times, and persist only data you need across tab restarts.
Do not use threads, network clients, wasm-bindgen, DOM or filesystem APIs.

## Messages

The host sends one tagged JSON object per call. Type names below are Rust
variants of `Message`. `Value` and `json!` are re-exported from serde_json.

| Rust | JSON | Payload |
| --- | --- | --- |
| Init | `{"init":{...}}` | `locale` ("ja" or "en"), `now_ms` (Unix milliseconds), `today` (device-local day start in Unix seconds), `account` (public key or null), `writable` (bool), optional `labels` (localized string map supplied to built-in samples) |
| Event | `{"event":{...}}` | `id` (control's string ID), `value` (null for buttons, string for input/select, bool for toggle) |
| Result | `{"result":{...}}` | `req` (u32 you supplied), `ok` (bool), `value` (JSON or null), `error` (machine code or absent) |
| Tick | `{"tick":123}` | Unix milliseconds |

## View

Nodes are JSON objects with a `type` field. Use stable, unique control
IDs in each view. Text is plain text. The host controls styling, media
policy and navigation. Keep trees small and text short.

| Rust | `type` | Fields |
| --- | --- | --- |
| Column / Row | `column` / `row` | `children: Vec<View>`. Rows can stack in a narrow tile |
| Center | `center` | `children: Vec<View>`. Centres one hero group on both axes of the tile |
| Text | `text` | `text`, `style: TextStyle` (Plain, Muted, Strong, Heading, Display for large even-width figures, in JSON lower case) |
| Button | `button` | `id`, `label`, `disabled: bool` |
| Input | `input` | `id`, `placeholder`, `value`, `multiline: bool`. Sends edits, including completed IME input |
| Toggle | `toggle` | `id`, `label`, `value: bool` |
| Select | `select` | `id`, `label`, `value`, `options: Vec<SelectOption>` (each has `value`, `label`) |
| Divider | `divider` | No fields |
| Meter | `meter` | `value: f32` from 0.0 to 1.0. A hairline bar; it glides forward between updates |
| Image | `image` | `url` (public HTTPS), `alt`. Lazy and subject to data saver |
| Notes | `notes` | `filter: Filter`. Up to 100 live note rows, with lkjstr's actions |
| Note | `note` | `id` (hex event ID). One quote card |
| Profile | `profile` | `pubkey` (hex). One profile chip |

Strings, unless indicated otherwise. A filter uses NIP-01 fields
`ids`, `authors`, `kinds`, `since`, `until`, `limit`, single-letter
tag selectors and optional NIP-50 `search`. IDs and keys are full hex.
Filter dates are Unix seconds. The Rust `Filter` stores tag selectors
in `tags`, so a kind-1 hashtag selector is:

```rust
use lkjstr_applet::Filter;
let filter = Filter {
    kinds: vec![1],
    tags: [("#t".into(), vec!["nostr".into()])].into(),
    limit: Some(20),
    ..Filter::default()
};
```

## Effects

Effect objects have `type` and `req`. Keep request numbers unique until
answered. Check `ok` and handle refusals. Each reply can request up to eight
effects. The host allows up to four pending queries and eight live read
nodes per tab. Queries, confirmation prompts and live reads release when
the tab hides. Timers pause and then resume when it comes back.

| Rust | `type` | Fields and result |
| --- | --- | --- |
| Query | `query` | `filter: Filter`, `relays: Vec<String>` (configured read relays, empty uses the read plan). Returns up to 100 verified public events through the cache and read plan, as `value.events`, plus `value.complete` for a settled, untruncated window and `value.today` for the current local day start in Unix seconds. The Rust `Event` matches NIP-01 |
| Publish | `publish` | `event: UnsignedEvent` with `kind`, `content` and `tags`. lkjstr supplies the confirmed account and timestamp. Returns the published event ID when available |
| StoreGet | `store_get` | `key`. Returns the saved JSON value or null |
| StoreSet | `store_set` | `key`, `value: Value`. A null value removes the key. Quota is 16 KiB total JSON per applet |
| Tick | `tick` | `every_ms` (at least 1000, zero stops). One timer per tab |
| Open | `open` | `target: Target`. Note has `id`, Profile has `pubkey`, Hashtag has `tag`, Url has `url`. A reader's control event must request navigation |

Publish from a reader control event opens a confirmation sheet with the
applet, account, kind, content and tags. Private and authentication kinds
are refused. lkjstr signs only after confirmation. Applets receive
public data and have no signing keys. Raw query results omit private lists,
muted notes and notes with content warnings. Store public or nonsensitive data.

## ABI 1

Compile wasm32 with no imports and one unshared linear memory declared
with a maximum of at most 1024 pages (64 MiB). Export `memory`,
`alloc(len: i32) -> i32`, and `handle(ptr: i32, len: i32) -> i64`.
The host writes an exact UTF-8 JSON message into the input buffer from
`alloc`, then calls `handle` with that pointer and byte length. Return
a packed unsigned value `(reply_ptr << 32) | reply_len`. The reply remains
readable until the next call. A zero length, out-of-bounds range, or
invalid JSON fails the tab. An init reply must include `"abi":1` and
may include an informational `"name"`. Imported tabs use the local file
name. The device holds up to 16 imported modules. Removing one through its
tile menu also removes its local data after confirmation. Every reply contains `"view"` and
`"effects"`, with an empty array when there is no effect.

The tab stops a call that takes over 200 ms. File size is limited to
2 MiB, replies to 128 KiB. Unsupported view nodes show a quiet line.
Start over with Restart after an execution failure. A language can
target this ABI directly without the Rust SDK.
