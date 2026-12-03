use crate::{
    engine::rows::{Author, Row, Segment},
    store::Store,
};
use serde_json::{Value, json};

pub(crate) fn link(url: &str) -> Value {
    json!({"k":"link","url":url,"text":crate::content::link_label(url)})
}

pub(super) fn mention(a: &Author) -> Value {
    let name = if a.name == a.pubkey {
        lava89_protocol::encode_npub(&a.pubkey).unwrap_or_default()
    } else {
        a.name.clone()
    };
    json!({"k":"mention","pubkey":a.pubkey,"name":name})
}

pub(super) fn excerpt_content(event: &lava89_protocol::NostrEvent) -> Option<&str> {
    (!lava89_protocol::has_content_warning(event)).then_some(event.content.as_str())
}

pub fn author(a: &Author) -> Value {
    let npub = lava89_protocol::encode_npub(&a.pubkey).unwrap_or_else(|_| a.pubkey.clone());
    let emoji = a
        .name_segments
        .iter()
        .filter_map(|p| match p {
            crate::engine::rows::NameSegment::Emoji {
                code,
                url,
                address,
                set,
            } => Some(super::emoji::with_details(
                json!({"code":code,"url":url}),
                address.as_deref(),
                set.as_deref(),
            )),
            _ => None,
        })
        .collect::<Vec<_>>();
    let mut value = json!({"pubkey":a.pubkey,"npub":npub,"name":a.name,"verified":a.nip05_verified,"emoji":emoji});
    if let Some(name) = &a.profile_name {
        value["profileName"] = json!(name);
    }
    if let Some(id) = &a.profile_id {
        value["profileId"] = json!(id);
    }
    if let Some(p) = &a.picture {
        value["picture"] = json!(p);
    }
    if let Some(n) = &a.nip05 {
        value["nip05"] = json!(n.strip_prefix("_@").unwrap_or(n));
    }
    value
}
pub(super) fn event_kind(value: &mut Value, kind: u64) {
    if crate::kinds::policy(kind).face != crate::kinds::Face::Note {
        value["eventKind"] = json!(kind);
    }
}
pub(super) fn parts(
    row: &Row,
    store: &Store,
    embedded: bool,
) -> (Vec<Value>, Vec<Value>, Vec<Value>) {
    let mut segments = Vec::new();
    let mut media = Vec::new();
    let mut quotes = Vec::new();
    for (at, s) in row.content.iter().enumerate() {
        match s {
            Segment::Text { text } => segments.push(json!({"k":"text","text":text})),
            Segment::Link { url } => segments.push(link(url)),
            Segment::Ref { bech32, covered } => {
                if !embedded
                    && row.kind != 42
                    && let Some(quote) = super::references::address_card(store, bech32, *covered)
                {
                    if !super::reference_cards::standalone(&row.content, at) {
                        segments.push(super::references::inline(Some(store), bech32, *covered));
                    }
                    quotes.push(super::reference_cards::placed(quote, Some(segments.len())));
                } else {
                    segments.push(super::references::inline(Some(store), bech32, *covered));
                }
            }
            Segment::Hashtag { tag } => segments.push(json!({"k":"hashtag","tag":tag})),
            Segment::Mention { author: a } => segments.push(mention(a)),
            Segment::Emoji {
                code,
                url,
                address,
                set,
            } => segments.push(super::emoji::with_details(
                json!({"k":"emoji","code":code,"url":url}),
                address.as_deref(),
                set.as_deref(),
            )),
            Segment::Media {
                url,
                kind,
                width,
                height,
                alt,
                sha256,
            } => {
                let mut m = json!({"url":url,"type":kind});
                if let Some(hash) = sha256 {
                    m["sha256"] = json!(hash);
                } else if lava89_protocol::media_delete::media_url(url)
                    .is_some_and(|u| lava89_protocol::media_delete::canonical_hash(&u).is_some())
                {
                    // A canonical path with conflicting imeta must not be inferred
                    // by the compatibility client.
                    m["sha256"] = Value::Null;
                }
                if let Some(w) = width {
                    m["w"] = json!(w);
                }
                if let Some(h) = height {
                    m["h"] = json!(h);
                }
                if let Some(alt) = alt {
                    m["alt"] = json!(alt);
                }
                media.push(m);
            }
            Segment::Quote { .. } if !embedded && row.kind != 42 => {
                quotes.push(super::reference_cards::text_quote(
                    &mut segments,
                    row,
                    at,
                    store,
                ));
            }
            Segment::Quote { id, reference, .. } if row.kind == 42 && !embedded => {
                segments.push(super::references::inline_note(
                    Some(store),
                    id,
                    reference.as_deref(),
                ));
            }
            Segment::Quote { .. } => {}
        }
    }
    if !quotes.is_empty() {
        super::references::trim_card_tail(&mut segments);
        super::reference_cards::clamp_places(&mut quotes, segments.len());
    }
    (segments, media, quotes)
}

pub(super) fn note(row: &Row, store: &Store, account: Option<&str>) -> Value {
    if let Some(reason) = row.hidden_reason {
        let mut identity = json!({"key":row.id,"id":row.id,"author":author(&row.author),"at":row.created_at.saturating_mul(1000)});
        event_kind(&mut identity, row.kind);
        return covered(identity, reason);
    }
    let (segments, media, quotes) = parts(row, store, false);
    let mut v = json!({"kind":"note","key":row.id,"id":row.id,"bech32":lava89_protocol::encode_note(&row.id).unwrap_or_else(|_|row.id.clone()),
        "author":author(&row.author),"at":row.created_at.saturating_mul(1000),"segments":segments,"media":media,"quotes":quotes,
        "counts":super::counts::note(row,store),
        "reactions":row.reactions.iter().map(super::emoji::chip).collect::<Vec<_>>(),
        "mine":{"reposted":row.own.reposted,"bookmarked":row.own.bookmarked,"own":Some(row.author.pubkey.as_str())==account}});
    v["mine"]["pinned"] = json!(row.own.pinned);
    event_kind(&mut v, row.kind);
    if let Some(event) = store.get(&row.id) {
        if let Some((route, reference)) = super::generic_face::copy_reference(&event, None) {
            v["copyLink"] = json!(format!("/{route}/{reference}"));
        }
        if let Some(custom_feed) = crate::engine::custom_feed::catalog::row(&event, store) {
            v["customFeed"] = custom_feed;
        }
        if let Some(reference) = super::deep_links::share_event(&event, store) {
            v["shareEvent"] = json!(reference);
        }
        if matches!(
            crate::kinds::policy(event.kind).face,
            crate::kinds::Face::Generic | crate::kinds::Face::List
        ) {
            v["face"] = super::generic_face::face(&event, store);
        }
        if let Some(manifest) = super::napplet_post::project(&event) {
            v["napplet"] = manifest;
        }
        if let Some(article) = super::article::project(&event, store, account) {
            v["article"] = article;
            v["segments"] = json!([]);
        }
        if let Some(id) = lava89_protocol::channel_id(&event) {
            v["channel"] = json!({"id":id,"name":crate::engine::channels::metadata(store,&id).0["name"].as_str().unwrap_or("")});
        }
        if let Some((name, address)) = lava89_protocol::client_attribution(&event.tags) {
            v["client"] = json!(name);
            if let Some(address) = address {
                v["clientAddress"] = json!(address.to_string());
            }
        }
    }
    if let Some(cw) = &row.warning {
        v["cw"] = json!(cw);
    }
    if let Some(at) = store.expires_at(&row.id) {
        v["expiresAt"] = json!(at.saturating_mul(1000));
    }
    if crate::kinds::policy(row.kind).thread_parent
        && let Some(id) = store
            .get(&row.id)
            .and_then(|event| lava89_protocol::reply_parent(&event))
            .filter(|id| lava89_protocol::is_event_id(id))
    {
        v["replyTo"] = json!({"id":id,"state":"loading"});
    }
    if !row.reposts.is_empty() {
        let at = row.reposted_at.unwrap_or(row.created_at);
        let events = crate::engine::acts::reposts(store, &row.id).collect::<Vec<_>>();
        let acts = row
            .reposts
            .iter()
            .take(3)
            .map(|actor| {
                events
                    .iter()
                    .filter(|event| event.pubkey == actor.pubkey)
                    .max_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)))
                    .and_then(|event| super::acts::act_ref(store, event, account))
            })
            .collect::<Vec<_>>();
        v["repostedBy"] = json!({"actors":row.reposts.iter().take(3).map(author).collect::<Vec<_>>(),"acts":acts,"others":row.reposts.len().saturating_sub(3),"at":at.saturating_mul(1000)});
    }
    v
}

/// Covered rows retain their identity with no actionable or body data.
pub(super) fn covered(mut identity: Value, reason: crate::engine::visibility::Reason) -> Value {
    let pubkey = &identity["author"]["pubkey"];
    let minimal_author =
        json!({"pubkey":pubkey,"npub":identity["author"]["npub"],"name":pubkey,"verified":false});
    let mut value = json!({"kind":"note","key":identity["key"],"id":identity["id"],
        "bech32":"","author":minimal_author,"at":identity["at"],
        "segments":[],"media":[],"quotes":[],"reactions":[],
        "counts":{"replies":0,"reposts":0,"reactions":0,"zaps":0,"partial":false},
        "mine":{"reposted":false,"bookmarked":false,"own":false},
        "hidden":{"reason":reason,"revealable":reason.revealable()}});
    for field in ["thread", "readingAt", "eventKind"] {
        if let Some(old) = identity.get_mut(field) {
            value[field] = old.take();
        }
    }
    value
}
