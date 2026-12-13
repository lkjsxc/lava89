use super::*;

#[test]
fn finite_jobs_are_port_generation_epoch_and_deadline_scoped() {
    let engine = Engine::new();
    let mut jobs = Checks::default();
    let request = |req| start(req, lightning(), "resolve-https");
    let reader = key(1);
    let account = Some(reader.as_str());
    let failure = || Err(Error::FetchBlockedOrNetwork);
    let (out, effect) = jobs.start(1, request("x"), None, &engine, 1).unwrap();
    assert!(effect.is_none());
    assert_eq!(
        wire_state(out)["outcome"]["reason"]["k"],
        "account-unavailable"
    );
    let a = pending(&mut jobs, &engine, 1, "same", lightning(), 1000);
    let b = pending(&mut jobs, &engine, 2, "same", lightning(), 1000);
    assert_ne!(a.token, b.token);
    assert!(
        jobs.start(1, request("same"), account, &engine, 1100)
            .is_none()
    );
    let (busy, effect) = jobs
        .start(3, request("same"), account, &engine, 1100)
        .unwrap();
    assert_eq!(wire_state(busy)["outcome"]["reason"]["k"], "busy");
    assert!(effect.is_none());
    let replacement = pending(&mut jobs, &engine, 1, "new", name(), 2000);
    jobs.close(1, "same");
    assert!(jobs.finish(&a, failure(), account, &engine, 2001).is_none());
    assert!(jobs.live(1, replacement.token));
    jobs.close(1, "new");
    jobs.close(1, "new");
    assert!(
        jobs.finish(&replacement, failure(), account, &engine, 2002)
            .is_none()
    );
    let (busy, _) = jobs
        .start(1, request("soon"), account, &engine, 2100)
        .unwrap();
    assert_eq!(wire_state(busy)["outcome"]["reason"]["k"], "busy");
    assert!(jobs.live(2, b.token));
    let expired = jobs
        .finish(&b, failure(), account, &engine, b.deadline)
        .unwrap();
    assert_eq!(expired.req, "same");
    assert_eq!(
        wire_state(expired)["outcome"]["pay"]["status"]["reason"]["k"],
        "timeout"
    );
    assert!(
        jobs.finish(&b, failure(), account, &engine, b.deadline)
            .is_none()
    );
    let hidden = pending(&mut jobs, &engine, 1, "pause", name(), 10500);
    jobs.hide(1);
    assert!(!jobs.live(1, hidden.token));
    let (busy, _) = jobs
        .start(1, request("resume"), account, &engine, 10501)
        .unwrap();
    assert_eq!(wire_state(busy)["outcome"]["reason"]["k"], "busy");
    let port = pending(&mut jobs, &engine, 1, "id", name(), 12000);
    jobs.detach(1);
    let epoch = pending(&mut jobs, &engine, 1, "id", name(), 12001);
    assert!(
        jobs.finish(&port, failure(), account, &engine, 12002)
            .is_none()
    );
    jobs.reset();
    let next = pending(&mut jobs, &engine, 1, "id", name(), 14000);
    assert!(
        jobs.finish(&epoch, failure(), account, &engine, 14001)
            .is_none()
    );
    let mismatch = jobs
        .finish(&next, failure(), Some(&key(2)), &engine, 14002)
        .unwrap();
    assert_eq!(wire_state(mismatch)["outcome"]["reason"]["k"], "cancelled");
    let stop = pending(&mut jobs, &engine, 1, "end", name(), 16000);
    jobs.reset();
    assert!(
        jobs.finish(&stop, failure(), account, &engine, 16001)
            .is_none()
    );
}

#[test]
fn authority_changes_settle_only_live_generations_before_late_http() {
    use crate::engine::{
        account_storage::{Revision, State as Storage},
        accounts::Accounts,
    };
    let engine = Engine::new();
    let mut before = Accounts::default();
    let reader = key(1);
    before.add("extension", Some(&reader)).unwrap();
    let mut replacement = before.clone();
    replacement.add("extension", Some(&reader)).unwrap();
    assert_ne!(
        before.entries[0].authority(),
        replacement.entries[0].authority()
    );
    let mut unavailable_signer = before.clone();
    unavailable_signer.entries[0].signer = "none".into();
    let mut switched = before.clone();
    switched.add("extension", Some(&key(2))).unwrap();
    let ready = || Storage::Ready(Revision::INITIAL);
    for (next, storage, reason) in [
        (&replacement, ready(), "cancelled"),
        (&unavailable_signer, ready(), "cancelled"),
        (&switched, ready(), "cancelled"),
        (&before, Storage::Stale, "account-unavailable"),
        (&before, Storage::Unavailable, "account-unavailable"),
    ] {
        let mut jobs = Checks::default();
        let old = pending(&mut jobs, &engine, 1, "same", name(), 1000);
        let closed = pending(&mut jobs, &engine, 2, "same", lightning(), 1000);
        jobs.close(2, "same");
        assert!(!jobs.live(2, closed.token));
        assert!(jobs.reconcile(&before, &before, &ready(), 1001).is_empty());
        let mut replies = jobs.reconcile(&before, next, &storage, 1002);
        assert_eq!(replies.len(), 1);
        let (port, reply) = replies.pop().unwrap();
        assert_eq!((port, reply.req.as_str()), (1, "same"));
        assert_eq!(
            wire_state(reply),
            json!({
                "sequence":2,"terminal":true,"observedAtMs":1002,
                "outcome":{"k":"rejected","reason":{"k":reason}}
            })
        );
        assert!(!jobs.live(1, old.token));
        assert!(jobs.reconcile(&before, next, &storage, 1003).is_empty());
        let fresh = pending(&mut jobs, &engine, 1, "same", name(), 2000);
        assert_ne!(fresh.token, old.token);
        let late = Err(Error::Timeout);
        assert!(
            jobs.finish(&old, late, Some(&reader), &engine, 2001)
                .is_none()
        );
        assert!(jobs.live(1, fresh.token));
        let reply = jobs
            .finish(&fresh, Err(Error::Timeout), None, &engine, 2002)
            .unwrap();
        assert_eq!(
            wire_state(reply)["outcome"],
            json!({
                "k":"rejected","reason":{"k":"account-unavailable"}
            })
        );
        assert!(!jobs.live(1, fresh.token));
    }
}
