use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Message {
    Init(Init),
    Event(Control),
    Result(EffectResult),
    Tick(u64),
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Init {
    pub locale: String,
    pub now_ms: u64,
    /// Local start of day, in Unix seconds.
    pub today: u64,
    pub account: Option<String>,
    #[serde(default)]
    pub writable: bool,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub labels: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Control {
    pub id: String,
    #[serde(default)]
    pub value: Value,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct EffectResult {
    pub req: u32,
    pub ok: bool,
    #[serde(default)]
    pub value: Value,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Reply {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub abi: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub view: View,
    pub effects: Vec<Effect>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum View {
    Column {
        children: Vec<View>,
    },
    Row {
        children: Vec<View>,
    },
    /// Children centred on both axes in the tile, for one hero element.
    Center {
        children: Vec<View>,
    },
    Text {
        text: String,
        #[serde(default)]
        style: TextStyle,
    },
    Button {
        id: String,
        label: String,
        #[serde(default)]
        disabled: bool,
    },
    Input {
        id: String,
        placeholder: String,
        value: String,
        #[serde(default)]
        multiline: bool,
    },
    Toggle {
        id: String,
        label: String,
        value: bool,
    },
    Select {
        id: String,
        label: String,
        value: String,
        options: Vec<SelectOption>,
    },
    Divider,
    /// A hairline bar filled to `value` from 0.0 to 1.0, for progress and time.
    Meter {
        value: f32,
    },
    Image {
        url: String,
        alt: String,
    },
    Notes {
        filter: Filter,
    },
    Note {
        id: String,
    },
    Profile {
        pubkey: String,
    },
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TextStyle {
    #[default]
    Plain,
    Muted,
    Strong,
    Heading,
    /// Large light figures with even digit widths, for clocks and counters.
    Display,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SelectOption {
    pub value: String,
    pub label: String,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Filter {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub search: Option<String>,
    /// Single-letter NIP-01 tag selectors with # included in each key.
    #[serde(flatten)]
    pub tags: BTreeMap<String, Vec<String>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Event {
    pub id: String,
    pub pubkey: String,
    pub created_at: u64,
    pub kind: u16,
    pub tags: Vec<Vec<String>>,
    pub content: String,
    pub sig: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct UnsignedEvent {
    pub kind: u16,
    pub content: String,
    #[serde(default)]
    pub tags: Vec<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Effect {
    Query {
        req: u32,
        filter: Filter,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        relays: Vec<String>,
    },
    Publish {
        req: u32,
        event: UnsignedEvent,
    },
    StoreGet {
        req: u32,
        key: String,
    },
    StoreSet {
        req: u32,
        key: String,
        value: Value,
    },
    Tick {
        req: u32,
        every_ms: u64,
    },
    Open {
        req: u32,
        target: Target,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Target {
    Note { id: String },
    Profile { pubkey: String },
    Hashtag { tag: String },
    Url { url: String },
}
