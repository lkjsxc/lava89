#![allow(clippy::unwrap_used)]
use lava89_core::engine::avatars::jobs::*;
fn owner(request: &str) -> Owner {
    Owner {
        client: 1,
        request: request.into(),
    }
}
fn split(commands: Vec<Command>) -> (Vec<Work>, Vec<ResultKind>) {
    let (mut work, mut replies) = (Vec::new(), Vec::new());
    for command in commands {
        match command {
            Command::Run(next) => work.push(next),
            Command::Reply { result, .. } => replies.push(result),
            _ => {}
        }
    }
    (work, replies)
}
/// Miss every lookup; return the reads that started and the replies.
fn lookups(book: &mut Book, now: u64) -> (Vec<Work>, Vec<ResultKind>) {
    let (mut reads, mut replies) = (Vec::new(), Vec::new());
    loop {
        let (work, done) = split(book.pump(now));
        replies.extend(done);
        if work.is_empty() {
            return (reads, replies);
        }
        for next in work {
            if next.ticket.stage == Stage::Fetch {
                reads.push(next);
                continue;
            }
            replies.extend(split(book.complete(next.ticket, Completion::Miss, now)).1);
        }
    }
}
#[test]
fn reads_that_time_out_back_the_host_off_for_queued_and_new_faces() {
    let mut book = Book::default();
    for n in 0..HOST_FETCHES + 2 {
        book.want(
            owner(&n.to_string()),
            &format!("https://silent.test/{n}"),
            0,
        );
    }
    let (reads, replies) = lookups(&mut book, 0);
    assert_eq!((reads.len(), replies.len()), (HOST_FETCHES, 0));
    // No read answers. The browser settles each one only after its deadline aborts it.
    let (work, mut replies) = split(book.pump(10_000));
    assert!(work.is_empty());
    for read in reads {
        let failed = Completion::Failed(Failure::Transient);
        replies.extend(split(book.complete(read.ticket, failed, 10_001)).1);
    }
    let (reads, queued) = lookups(&mut book, 10_001);
    replies.extend(queued);
    assert!(
        reads.is_empty(),
        "queued faces do not wait for another deadline"
    );
    assert_eq!(
        replies,
        vec![ResultKind::Fallback { uniform: false }; HOST_FETCHES + 2]
    );
    assert_eq!((book.counts().owners, book.counts().jobs), (0, 0));
    // The host is read again after the backoff.
    let later = 10_000 + HOST_BACKOFF_MS;
    book.want(owner("later"), "https://silent.test/later", later);
    assert_eq!(lookups(&mut book, later).0.len(), 1);
}

#[test]
fn a_late_abort_does_not_count_twice() {
    let mut book = Book::default();
    book.want(owner("a"), "https://silent.test/a", 0);
    let read = lookups(&mut book, 0).0.pop().unwrap();
    book.pump(10_000);
    let failed = Completion::Failed(Failure::Transient);
    book.complete(read.ticket, failed, 10_001);
    assert!(
        book.want(owner("b"), "https://silent.test/b", 10_002)
            .is_empty()
    );
    assert_eq!(lookups(&mut book, 10_002).0.len(), 1);
}
