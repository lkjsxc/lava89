//! A quiet wall clock: the date above large figures, minute precision.

use lkjstr_applet::{Applet, Effect, Message, TextStyle, View, applet};

#[derive(Default)]
pub struct Clock {
    /// Unix milliseconds from the host.
    now_ms: u64,
    /// Local offset from UTC in seconds, derived from the host's local day start.
    offset: i64,
    japanese: bool,
}

/// The host gives the local start of today in Unix seconds; its distance from a
/// UTC midnight is the zone offset, folded into the real range of offsets.
fn offset_from(today: u64) -> i64 {
    let offset = (86_400 - (today % 86_400) as i64) % 86_400;
    if offset > 14 * 3_600 {
        offset - 86_400
    } else {
        offset
    }
}

/// Days since 1970-01-01 to a proleptic Gregorian date (Howard Hinnant's algorithm).
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

impl Clock {
    fn local_seconds(&self) -> i64 {
        (self.now_ms / 1_000) as i64 + self.offset
    }

    fn date_line(&self) -> String {
        let days = self.local_seconds().div_euclid(86_400);
        let (year, month, day) = civil(days);
        // 1970-01-01 was a Thursday.
        let weekday = (days + 4).rem_euclid(7) as usize;
        let name = if self.japanese {
            ["日", "月", "火", "水", "木", "金", "土"][weekday]
        } else {
            ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday]
        };
        if self.japanese {
            format!("{year}/{month:02}/{day:02}（{name}）")
        } else {
            format!("{name}  {year}/{month:02}/{day:02}")
        }
    }

    /// How far the current minute has run, for the hairline under the time.
    fn minute_progress(&self) -> f32 {
        (self.now_ms % 60_000) as f32 / 60_000.0
    }

    fn time_line(&self) -> String {
        let seconds = self.local_seconds().rem_euclid(86_400);
        format!("{:02}:{:02}", seconds / 3_600, seconds / 60 % 60)
    }
}

impl Applet for Clock {
    const NAME: &'static str = "Clock";

    fn update(&mut self, message: Message) -> Vec<Effect> {
        match message {
            Message::Init(init) => {
                self.now_ms = init.now_ms;
                self.offset = offset_from(init.today);
                self.japanese = init.locale == "ja";
                return vec![Effect::Tick {
                    req: 1,
                    every_ms: 1_000,
                }];
            }
            Message::Tick(now_ms) => self.now_ms = now_ms,
            _ => {}
        }
        vec![]
    }

    fn view(&self) -> View {
        if self.now_ms == 0 {
            return View::Center { children: vec![] };
        }
        View::Center {
            children: vec![
                View::Text {
                    text: self.date_line(),
                    style: TextStyle::Muted,
                },
                View::Text {
                    text: self.time_line(),
                    style: TextStyle::Display,
                },
                View::Meter {
                    value: self.minute_progress(),
                },
            ],
        }
    }
}

applet!(Clock);

#[cfg(test)]
mod tests {
    use super::*;

    fn clock(now_ms: u64, today: u64, locale: &str) -> Clock {
        let mut clock = Clock::default();
        let init = lkjstr_applet::Init {
            locale: locale.into(),
            now_ms,
            today,
            account: None,
            writable: false,
            labels: Default::default(),
        };
        clock.update(Message::Init(init));
        clock
    }

    #[test]
    fn tokyo_evening_reads_local_date_and_minutes() {
        // 2026-11-30 18:52:07 JST = 09:52:07 UTC; local day start 2026-11-29 15:00 UTC.
        let c = clock(1_796_032_327_000, 1_795_964_400, "ja");
        assert_eq!(c.offset, 9 * 3_600);
        assert_eq!(c.date_line(), "2026/11/30（月）");
        assert_eq!(c.time_line(), "18:52");
    }

    #[test]
    fn western_offsets_keep_their_sign_and_cross_midnight() {
        // 2026-12-01 03:10 UTC is 2026-11-30 22:10 in New York (UTC-5).
        let c = clock(1_796_094_600_000, 1_796_014_800, "en");
        assert_eq!(c.offset, -5 * 3_600);
        assert_eq!(c.date_line(), "Mon  2026/11/30");
        assert_eq!(c.time_line(), "22:10");
    }

    #[test]
    fn ticks_advance_the_minute() {
        let mut c = clock(1_796_032_327_000, 1_795_964_400, "en");
        c.update(Message::Tick(1_796_032_380_000));
        assert_eq!(c.time_line(), "18:53");
    }
}
