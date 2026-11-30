use lkjstr_applet::{Applet, Effect, Filter, Message, TextStyle, UnsignedEvent, View, applet};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct DailyNote {
    labels: BTreeMap<String, String>,
    account: Option<String>,
    day: u64,
    writable: bool,
    count: Option<(usize, bool)>,
    draft: String,
    pending: Option<String>,
    problem: Option<Problem>,
    querying: bool,
}

#[derive(Clone, Copy)]
enum Problem {
    Read,
    Post,
}

impl Applet for DailyNote {
    const NAME: &'static str = "Daily note";

    fn update(&mut self, message: Message) -> Vec<Effect> {
        match message {
            Message::Init(init) => {
                self.labels = init.labels;
                self.account = init.account;
                self.day = init.today;
                self.writable = init.writable;
                if let Some(query) = self.query() {
                    return vec![
                        query,
                        Effect::Tick {
                            req: 3,
                            every_ms: 30_000,
                        },
                    ];
                }
            }
            Message::Event(event) if event.id == "draft" => {
                self.draft = event
                    .value
                    .as_str()
                    .unwrap_or_default()
                    .chars()
                    .take(4_000)
                    .collect();
            }
            Message::Event(event) if event.id == "post" && self.can_post() => {
                self.pending = Some(self.draft.clone());
                self.problem = None;
                return vec![Effect::Publish {
                    req: 2,
                    event: UnsignedEvent {
                        kind: 1,
                        content: self.draft.clone(),
                        tags: vec![],
                    },
                }];
            }
            Message::Result(result) if result.req == 1 => {
                self.querying = false;
                if let Some(today) = result.value["today"].as_u64()
                    && today != self.day
                {
                    self.day = today;
                    self.count = None;
                    return self.query().into_iter().collect();
                }
                if let Some(events) = result.value["events"].as_array().filter(|_| result.ok) {
                    self.count = Some((
                        events.len(),
                        result.value["complete"].as_bool() == Some(true),
                    ));
                    if matches!(self.problem, Some(Problem::Read)) {
                        self.problem = None;
                    }
                } else if self.problem.is_none() {
                    self.problem = Some(Problem::Read);
                }
            }
            Message::Result(result) if result.req == 2 => {
                let sent = self.pending.take();
                if result.ok {
                    if sent.as_ref() == Some(&self.draft) {
                        self.draft.clear();
                    }
                    return self.query().into_iter().collect();
                }
                if result.error.as_deref() != Some("cancelled") {
                    self.problem = Some(Problem::Post);
                }
            }
            Message::Tick(_) => return self.query().into_iter().collect(),
            _ => {}
        }
        vec![]
    }

    fn view(&self) -> View {
        let count = match self.count {
            Some((n, true)) => self
                .label("count", "Your notes today: {n}")
                .replace("{n}", &n.to_string()),
            Some((n, false)) => self
                .label("partial", "Your notes today: {n} or more")
                .replace("{n}", &n.to_string()),
            None if self.account.is_none() => self
                .label("signIn", "Sign in to see your notes today.")
                .into(),
            None if matches!(self.problem, Some(Problem::Read)) => self
                .label("readFailed", "Could not read today's notes.")
                .into(),
            None => self.label("reading", "Reading today's notes…").into(),
        };
        let mut children = vec![
            View::Text {
                text: count,
                style: TextStyle::Strong,
            },
            View::Input {
                id: "draft".into(),
                placeholder: self.label("placeholder", "Write a note").into(),
                value: self.draft.clone(),
                multiline: true,
            },
            View::Button {
                id: "post".into(),
                label: self.label("post", "Post").into(),
                disabled: !self.can_post(),
            },
        ];
        let status = if !self.writable && self.account.is_some() {
            Some(self.label("readOnly", "This account cannot post."))
        } else if matches!(self.problem, Some(Problem::Post)) {
            Some(self.label("postFailed", "The note could not be posted."))
        } else {
            None
        };
        if let Some(text) = status {
            children.push(View::Text {
                text: text.into(),
                style: TextStyle::Muted,
            });
        }
        View::Column { children }
    }
}

impl DailyNote {
    fn query(&mut self) -> Option<Effect> {
        let author = self.account.clone()?;
        if self.querying {
            return None;
        }
        self.querying = true;
        Some(Effect::Query {
            req: 1,
            filter: Filter {
                authors: vec![author],
                kinds: vec![1],
                since: Some(self.day),
                limit: Some(100),
                ..Filter::default()
            },
            relays: vec![],
        })
    }

    fn label(&self, key: &str, fallback: &'static str) -> &str {
        self.labels.get(key).map_or(fallback, String::as_str)
    }

    fn can_post(&self) -> bool {
        self.writable && self.pending.is_none() && !self.draft.trim().is_empty()
    }
}

applet!(DailyNote);

#[cfg(test)]
mod tests {
    use super::*;
    use lkjstr_applet::{Control, EffectResult, Init, dispatch, json};

    #[test]
    fn counts_from_local_midnight_and_retains_draft_after_refusal() {
        let mut app = DailyNote::default();
        let init = dispatch(
            &mut app,
            Message::Init(Init {
                locale: "en".into(),
                now_ms: 100_999,
                today: 100,
                account: Some("author".into()),
                writable: true,
                labels: BTreeMap::new(),
            }),
        );
        assert!(
            matches!(&init.effects[0], Effect::Query { filter, .. } if filter.since == Some(100))
        );
        dispatch(
            &mut app,
            Message::Event(Control {
                id: "draft".into(),
                value: json!("hello"),
            }),
        );
        let post = dispatch(
            &mut app,
            Message::Event(Control {
                id: "post".into(),
                value: json!(null),
            }),
        );
        assert!(
            matches!(&post.effects[0], Effect::Publish { event, .. } if event.content == "hello")
        );
        dispatch(
            &mut app,
            Message::Result(EffectResult {
                req: 2,
                ok: false,
                value: json!(null),
                error: Some("cancelled".into()),
            }),
        );
        assert_eq!(app.draft, "hello");
        assert!(app.can_post());
    }
}
