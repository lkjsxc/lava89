use lkjstr_applet::{Applet, Effect, Filter, Message, TextStyle, View, applet, json};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct TagBoard {
    labels: BTreeMap<String, String>,
    tags: [String; 3],
    fields: [String; 3],
    save_failed: bool,
}

impl Applet for TagBoard {
    const NAME: &'static str = "Tag board";

    fn update(&mut self, message: Message) -> Vec<Effect> {
        match message {
            Message::Init(init) => {
                self.labels = init.labels;
                self.tags = ["nostr", "japan", "rust"].map(str::to_owned);
                self.fields = self.tags.clone();
                return vec![Effect::StoreGet {
                    req: 1,
                    key: "tags".into(),
                }];
            }
            Message::Result(result) if result.req == 1 && result.ok => {
                if let Some(values) = result.value.as_array()
                    && values.len() == 3
                    && values
                        .iter()
                        .all(|value| value.as_str().and_then(tag).is_some())
                {
                    self.tags = std::array::from_fn(|i| {
                        values[i].as_str().and_then(tag).unwrap_or_default()
                    });
                    self.fields = self.tags.clone();
                }
            }
            Message::Result(result) if result.req == 2 => self.save_failed = !result.ok,
            Message::Event(event) if event.id == "save" => {
                let next = self.fields.each_ref().map(|value| tag(value));
                if let [Some(a), Some(b), Some(c)] = next {
                    self.tags = [a, b, c];
                    return vec![Effect::StoreSet {
                        req: 2,
                        key: "tags".into(),
                        value: json!(self.tags),
                    }];
                }
            }
            Message::Event(event) => {
                if let Some(field) = ["tag-1", "tag-2", "tag-3"]
                    .iter()
                    .position(|id| *id == event.id)
                    && let Some(input) = event.value.as_str()
                {
                    self.fields[field] = input.chars().take(64).collect();
                }
            }
            _ => {}
        }
        vec![]
    }

    fn view(&self) -> View {
        let inputs = View::Row {
            children: ["tag-1", "tag-2", "tag-3"]
                .into_iter()
                .zip(&self.fields)
                .map(|(id, value)| View::Input {
                    id: id.into(),
                    placeholder: self.label("hashtag", "Hashtag").into(),
                    value: value.clone(),
                    multiline: false,
                })
                .collect(),
        };
        let columns = View::Row {
            children: self.tags.iter().map(|tag| column(tag)).collect(),
        };
        let mut children = vec![
            inputs,
            View::Button {
                id: "save".into(),
                label: self.label("save", "Save tags").into(),
                disabled: self.fields.iter().any(|value| tag(value).is_none()),
            },
        ];
        if self.save_failed {
            children.push(View::Text {
                text: self.label("saveFailed", "Could not save the tags.").into(),
                style: TextStyle::Muted,
            });
        }
        children.extend([View::Divider, columns]);
        View::Column { children }
    }
}

impl TagBoard {
    fn label(&self, key: &str, fallback: &'static str) -> &str {
        self.labels.get(key).map_or(fallback, String::as_str)
    }
}

fn tag(value: &str) -> Option<String> {
    let value = value.trim().trim_start_matches('#');
    (!value.is_empty() && value.chars().count() <= 64 && !value.chars().any(char::is_whitespace))
        .then(|| value.to_lowercase())
}

fn column(tag: &str) -> View {
    View::Column {
        children: vec![
            View::Text {
                text: format!("#{tag}"),
                style: TextStyle::Heading,
            },
            View::Notes {
                filter: Filter {
                    kinds: vec![1],
                    tags: [("#t".into(), vec![tag.to_owned()])].into(),
                    limit: Some(20),
                    ..Filter::default()
                },
            },
        ],
    }
}

applet!(TagBoard);

#[cfg(test)]
mod tests {
    use super::*;
    use lkjstr_applet::{Control, EffectResult, Init, dispatch};

    #[test]
    fn restored_tags_define_live_note_filters() {
        let mut app = TagBoard::default();
        dispatch(
            &mut app,
            Message::Init(Init {
                locale: "ja".into(),
                now_ms: 0,
                today: 0,
                account: None,
                writable: false,
                labels: BTreeMap::new(),
            }),
        );
        dispatch(
            &mut app,
            Message::Result(EffectResult {
                req: 1,
                ok: true,
                value: json!(["#Rust", "nostr", "日本"]),
                error: None,
            }),
        );
        assert_eq!(app.tags, ["rust", "nostr", "日本"]);
        dispatch(
            &mut app,
            Message::Event(Control {
                id: "tag-1".into(),
                value: json!(" #WebAssembly "),
            }),
        );
        let reply = dispatch(
            &mut app,
            Message::Event(Control {
                id: "save".into(),
                value: json!(null),
            }),
        );
        assert!(
            matches!(reply.effects.as_slice(), [Effect::StoreSet { value, .. }] if value[0] == "webassembly")
        );
    }
}
