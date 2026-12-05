//! Public relationship evidence and account-bound composer intent.
use crate::{
    comments::{self, Evidence, Identity, KIND, Scope},
    engine::{comment_write, protocol::CommentTarget},
    store::Store,
};
use lava89_protocol::NostrEvent;
use serde::Serialize;
use serde_json::{Value, json};

#[derive(Serialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
enum Capability<'a> {
    Note { target: &'a str },
    Channel { target: &'a str },
    Comment { target: CommentTarget },
    Unavailable { reason: &'static str },
}

#[derive(Serialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
enum Reference<'a> {
    Address(String),
    Event(&'a str),
    External(&'a str),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Resolution<'a> {
    identity: Reference<'a>,
    evidence: Evidence,
    resolved_id: Option<String>,
}

impl<'a> Resolution<'a> {
    fn of(scope: &'a Scope, store: &Store, evidence: Evidence) -> Self {
        Self {
            identity: match &scope.identity {
                Identity::Address(coordinate) => Reference::Address(coordinate.to_string()),
                Identity::Event(id) => Reference::Event(id),
                Identity::External(id) => Reference::External(id),
            },
            evidence,
            resolved_id: if evidence == Evidence::Validated {
                scope.resolve(store).map(|event| event.id.clone())
            } else {
                None
            },
        }
    }
}

pub(super) fn attach(value: &mut Value, store: &Store, event: &NostrEvent, account: Option<&str>) {
    if event.kind == KIND {
        if let Some(relation) = comments::relation(event) {
            let parent = relation.parent_evidence(store);
            value["commentContext"] = json!({
                "root": Resolution::of(&relation.root, store, relation.root.evidence(store)),
                "parent": Resolution::of(&relation.parent, store, parent),
                "parentVersion": relation.parent.version,
            });
        } else {
            value["commentContext"] = json!({"invalid": true});
        }
        if let Some(id) = comments::parent(store, event) {
            value["replyTo"] = json!({"id":id,"state":"loading"});
        }
    }
    let target = event.id.as_str();
    let capability = match event.kind {
        30023 | KIND => match account {
            Some(account) => match comment_write::context(store, target, store.clock_seconds()) {
                Ok(context) => Capability::Comment {
                    target: CommentTarget {
                        parent_id: target.to_owned(),
                        context_token: context.token(account),
                    },
                },
                Err(reason) => Capability::Unavailable { reason },
            },
            None => Capability::Unavailable {
                reason: "signed-out",
            },
        },
        1 | 5129 | 15129 | 35129 => Capability::Note { target },
        42 => Capability::Channel { target },
        _ => Capability::Unavailable {
            reason: "unsupported",
        },
    };
    value["replyCapability"] = json!(capability);
}
