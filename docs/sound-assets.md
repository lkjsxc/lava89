# Sound assets

## Purpose

Record the provenance and processing of the bundled interface sounds.

## Contents

- [Source and licence](#source-and-licence)
- [Why these](#why-these)
- [Playback](#playback)

## Source and licence

All three clips come from **Interface Sounds 1.0** by Kenney (www.kenney.nl), created 2020-02-11.
Licence: Creative Commons Zero (CC0 1.0), http://creativecommons.org/publicdomain/zero/1.0/ ; the pack's own
License.txt is kept beside this file as Kenney-License.txt. Credit is not required; we credit Kenney anyway.

- Page: https://kenney.nl/assets/interface-sounds (official download, fetched 2026-12-04 JST)
- Pack zip SHA-256: f2193d072726d6758a5f7871b2dcc54dcce0d5c35c6f0a62f92549b327c81232

| lava89 file | Event | Original file | Original SHA-256 |
| --- | --- | --- | --- |
| bubble.wav | new post in the open timeline | Audio/drop_002.ogg | 4ac4d1cef7e936965cbf795852ca2020300b9e2ba7daa59f2bf4f1f7bf416218 |
| pop.wav | notification | Audio/drop_004.ogg | 10738707f9300f9b963ceba46d5da2ed4a221faf7d39484a643c2d3bc151c5f2 |
| tink.wav | your post, reaction or zap was sent | Audio/glass_006.ogg | 840500be48078f1210f1fd7a9ac4e5665ed9b6f4a2b8dce91a237152a65e94cc |

Changes made (by the lava89 lead): mixed to mono, leading silence trimmed to 1 ms, loudness matched on the
active part (bubble -20, pop -17, tink -21 dBFS RMS), 8 ms fade-out, written as 16-bit 44.1 kHz WAV so every
browser and WebView decodes it without a codec question. Output SHA-256:
bubble.wav cb7953be8a853878b4b61763e9718fefdf9ec6420e1d96c4a753151b7c9bb5b8
pop.wav 26642e85d312084faadfae134c2b580debbe658efc179af15464888f9f5c63b0
tink.wav 4b47685fccb9b673ac18e025a28d8047a89c7c7a9be388c3c3489d23fd86d153

## Why these
Chosen by measurement across all 100 clips of the pack (not by ear: the lead cannot listen; the owner judges
with the Settings preview). Wanted: short, tonal, no noise burst, soft attack, a bubble-like pitch glide, like
Misskey's default pops.
- drop_002: 80 ms tonal bubble rising 750 to 960 Hz. The softest pop, so it is used for the most frequent
  event, and is set 3 dB quieter than the notification.
- drop_004: 105 ms bubble rising 620 to 1960 Hz. The clearest "poko", for notifications.
- glass_006: 58 ms clean tink at 1440 Hz. Different in kind from the two bubbles, so "sent" is never mistaken
  for "arrived".
Rejected: click/tick/toggle/select (noisy transients), confirmation/question (300 to 500 ms, melodic, too
loud for a timeline), scroll/switch (long or lagging attack), bong (230 Hz thud).

## Playback

Audio is off by default and is a device-local preference. A user gesture creates one AudioContext and loads the
three packaged WAVs; the range slider and explicit previews work with the master switch off. Automatic playback
requires a running context and a visible document. Gain is linear. Per-kind Web Locks coalesce across pages for
two seconds; the page also applies a 250 ms minimum interval and orders simultaneous sounds sent, notification,
then timeline. Public arrival hints carry no content and cannot originate from cache hydration or initial REQ
backfill. A private DM hint is delivered only after an authenticated new inbox admission. The frontend intersects
timeline hints with inserted or newly delivered eligible rows in the active feed.
