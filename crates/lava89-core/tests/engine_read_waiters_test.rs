use lava89_core::engine::Engine;

const START: u64 = 100_000;

#[derive(Clone, Copy, Debug)]
enum Read {
    Handler,
    History,
}

impl Read {
    fn ask(self, engine: &mut Engine, client: u64, req: &str, key: u64) -> bool {
        let account = format!("{key:064x}");
        match self {
            Self::Handler => engine
                .ask_client_info(
                    client,
                    req.into(),
                    &format!("31990:{account}:handler"),
                    START,
                )
                .is_none(),
            Self::History => {
                engine
                    .ask_emoji_history(client, req.into(), &account, START)
                    .pending
            }
        }
    }

    fn finish(self, engine: &mut Engine) -> Vec<(u64, String)> {
        engine.tick(START + 8_001);
        let mut answers: Vec<_> = match self {
            Self::Handler => engine
                .drain_client_info()
                .into_iter()
                .map(|a| (a.client, a.req))
                .collect(),
            Self::History => engine
                .drain_emoji_history()
                .into_iter()
                .map(|a| (a.client, a.req))
                .collect(),
        };
        answers.sort();
        answers
    }

    fn counts(self, requests: [u64; 8]) -> [usize; 8] {
        let mut engine = Engine::new();
        let mut accepted = vec![];
        let mut counts = [0; 8];
        for (i, count) in requests.into_iter().enumerate() {
            for n in 0..count {
                let client = n % 32 + 1;
                let req = format!("{i}-{n}");
                if self.ask(&mut engine, client, &req, i as u64 + 1) {
                    counts[i] += 1;
                    accepted.push((client, req));
                }
            }
        }
        assert!(!self.ask(&mut engine, 1, "ninth", 9));
        accepted.sort();
        assert_eq!(self.finish(&mut engine), accepted);
        counts
    }
}

#[test]
fn shared_reads_follow_demand_and_reserve_space_for_every_lookup() {
    for read in [Read::Handler, Read::History] {
        assert_eq!(read.counts([8; 8]), [8; 8]);
        assert_eq!(
            read.counts([32, 1, 1, 1, 1, 1, 1, 1]),
            [32, 1, 1, 1, 1, 1, 1, 1]
        );
        assert_eq!(read.counts([64; 8]), [57, 1, 1, 1, 1, 1, 1, 1]);
        assert_eq!(read.counts([12; 8]), [12, 12, 12, 12, 12, 2, 1, 1]);
    }
}

#[test]
fn closing_a_waiter_gives_its_place_to_another_lookup() {
    for read in [Read::Handler, Read::History] {
        let mut engine = Engine::new();
        let mut expected = vec![];
        for n in 0..57 {
            let client = if n == 0 { 1 } else { 2 };
            let req = format!("hot-{n}");
            assert!(read.ask(&mut engine, client, &req, 1));
            if client != 1 {
                expected.push((client, req));
            }
        }
        assert!(read.ask(&mut engine, 3, "first", 2));
        assert!(!read.ask(&mut engine, 4, "second", 2));
        match read {
            Read::Handler => engine.detach_client_info(1, START),
            Read::History => {
                assert!(read.ask(&mut engine, 3, "first", 2));
                engine.close_emoji_history(1, Some("hot-0"), START);
            }
        }
        assert!(read.ask(&mut engine, 4, "second", 2));
        assert!(!read.ask(&mut engine, 5, "third", 2));
        expected.extend([(3, "first".into()), (4, "second".into())]);
        expected.sort();
        assert_eq!(read.finish(&mut engine), expected);
    }
}
