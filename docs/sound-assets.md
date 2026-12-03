# Interface sounds

## Purpose

Record the synthesized interface voices and playback policy.

## Table of Contents

- [Voices](#voices)
- [Playback](#playback)

## Voices

Short tonal voices modelled on Kenney Interface Sounds (CC0). No audio files are shipped.

The bubble and pop rise in pitch with a decaying envelope; the tink has two decaying partials.
Each voice is generated once at the AudioContext sample rate, with a short attack and fade.
The bubble and pop vary playback rate by up to four percent per play.

## Playback

Audio is off by default and is a device-local preference. A user gesture creates one AudioContext and draws
the three buffers; the range slider and explicit previews work with the master switch off. Automatic playback
requires a running context and a visible document. Gain is linear. Per-kind Web Locks coalesce across pages for
two seconds; the page also applies a 250 ms minimum interval and orders simultaneous sounds sent, notification,
then timeline. Public arrival hints carry no content and cannot originate from cache hydration or initial REQ
backfill. A private DM hint is delivered only after an authenticated new inbox admission. The frontend intersects
timeline hints with inserted or newly delivered eligible rows in the active feed.
