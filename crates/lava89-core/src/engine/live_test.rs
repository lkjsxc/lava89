#![allow(clippy::expect_used)]
use super::*;

fn activity(status: &str, starts: Option<u64>) -> Activity {
    let mut tags = vec![
        vec!["d".to_owned(), "s".to_owned()],
        vec!["status".to_owned(), status.to_owned()],
    ];
    if let Some(at) = starts {
        tags.push(vec!["starts".to_owned(), at.to_string()]);
    }
    live::parse(&tags).expect("d tag")
}

#[test]
fn stated_live_needs_an_update_within_the_hour() {
    let a = activity("live", Some(1_000));
    assert_eq!(state(&a, 10_000, 10_000 + FRESH), State::Live);
    assert_eq!(state(&a, 10_000, 10_001 + FRESH), State::Quiet);
}

#[test]
fn planned_stays_planned_until_an_hour_past_its_start() {
    let a = activity("planned", Some(50_000));
    assert_eq!(state(&a, 10_000, 40_000), State::Planned);
    assert_eq!(state(&a, 10_000, 50_000 + FRESH), State::Planned);
    assert_eq!(state(&a, 10_000, 50_001 + FRESH), State::Quiet);
    assert_eq!(state(&a, 60_000, 60_000 + FRESH), State::Planned);
}

#[test]
fn ended_and_unknown_are_never_on_air() {
    assert_eq!(state(&activity("ended", None), 10, 10), State::Ended);
    assert_eq!(state(&activity("soon", None), 10, 10), State::Quiet);
    let mut a = activity("", None);
    a.ends = Some(5);
    assert_eq!(state(&a, 10, 10), State::Ended);
}

#[test]
fn only_activity_coordinates_name_a_stream() {
    let key = "a".repeat(64);
    assert!(coordinate(Some(&format!("30311:{key}:room"))).is_some());
    assert!(coordinate(Some(&format!("30023:{key}:room"))).is_none());
    assert!(coordinate(Some("30311:nokey:room")).is_none());
    assert!(coordinate(None).is_none());
}
