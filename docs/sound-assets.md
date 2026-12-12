# Interface sounds

## Purpose

Record the synthesized interface voices and playback policy.

## Table of Contents

- [Voices](#voices)
- [Playback](#playback)

## Voices

The owner found the earlier chirps out of keeping with lava89 and named Misskey as a direction (owner Posts
231568 and 231601, 2026-12-12). The voices are now struck tones with some body: original equations in
`web/src/shared/sound-voices.ts`, no recorded or sampled audio and no audio files shipped. They come from the
crew's candidate generator; four reproduce its WAVs within one 16-bit step at 48 kHz (`tests/sounds.test.ts`).

| Kind | Heard as | Voice | Length | Peak |
| --- | --- | --- | ---: | ---: |
| `bubble` | New post | wood: a hollow knock, falling slightly in pitch | 144 ms | -7 dBFS |
| `pop` | Notification | glass: a close doublet at 784 Hz with fifths that swell later | 336 ms | -13.5 dBFS |
| `tink` | Sent | curl: one scoop that overshoots upward and relaxes | 208 ms | -11.5 dBFS |
| `react` | Reaction | one tine at 935 Hz | 160 ms | -9 dBFS |
| `repost` | Repost | pair: tines at 935 and 623 Hz, 87 ms apart, over a 311.5 Hz resonance | 280 ms | -11.5 dBFS |

Peaks keep the five within 0.8 dB of one another in energy over 200 ms. Every voice fades out over its last
24 ms. Each voice is generated once at the AudioContext sample rate. New post varies playback rate by up to
four percent per play so a busy timeline does not repeat one exact sound; the others play at their generated
rate. The kind names are the settings' and the cross-page Web Locks' names and stay as they are.

## Playback

Audio is off by default and is a device-local preference. A user gesture creates one AudioContext and draws
the buffers. The range slider and explicit previews work with the master switch off. Automatic playback
requires a running context and a visible document. Gain is linear. Per-kind Web Locks coalesce across pages for
two seconds for the timeline, notification and shupo voices. The page applies a 250 ms minimum interval and
orders simultaneous sounds sent, notification, then timeline. A note reaction, napplet reaction or plain repost
offers its own voice once after the first positive relay OK, when What you send is enabled. The originating page
queues up to 64 accepted actions during bursts and plays them in acceptance order at the same minimum interval.
Deletes, refused publications and actions cancelled during Undo grace are silent.
Public arrival hints carry no content and cannot originate from cache hydration or initial REQ
backfill. A private DM hint is delivered only after an authenticated new inbox admission. The frontend intersects
timeline hints with inserted or newly delivered eligible rows in the active feed.
