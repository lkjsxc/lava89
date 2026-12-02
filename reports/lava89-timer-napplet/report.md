# Timer napplet, ready to sign (2026-12-02 JST)

Artifact napplets/timer.html (kind 35129, d `timer`, x 99a67c4770a9150b67c9e47d283e70f03940bcebce173435d23ed3d4591e8bba). Domains: theme only; state in NAP-STORAGE shared key `timer`.

- Timers: presets 3/5/10/25 min, custom (25, 1:30, h:mm:ss), optional name, absolute end times, Stop, Snooze 5 min, Restart/Dismiss, Remove.
- Alarms: time of day, optional weekdays, on/off switch, one-shot alarms turn off after Stop, Snooze 5 min.
- Ringing: banner with pulsing seal ring (static under reduced motion) and a short WebAudio chime (repeats every 6 s, at most 5 times; Sound on/off). Ringing only within 10 min of the due moment; later it shows "Ended 12:34" / "Missed 7:00".
- State is {v:1, snd, timers, alarms}; each item has id and update stamp u, merged per id (newer wins, 7-day tombstones), so the sync slice can merge it. Max 12 timers and 12 alarms, far below 16 KiB. A stored v>1 is never overwritten.
- About text (manifest content) states the limit once: rings only while lava89 is open with the timer kept; cannot wake a closed app.
- Phone (390x780) uses Timers/Alarms tabs; wide (>=760 px container) shows both side by side.

Evidence: sheet.png (+ captures/, 32 stills: phone and wide x dark/light x en/ja x idle/two running/ringing/alarms; no overflow, no errors). Tests: web/scripts/test-timer-napplet.mjs (wall-clock remaining after reload, ring + chime, snooze, stop, late reopen not ringing, validation, alarm ring/snooze/stop, merge, newer-version guard, quota, ja). Sandbox: sandbox-test.mjs, Chromium and WebKit opaque iframe under exact NIP-5D CSP, 2/2 pass.
Not done yet (needs signatures): manifests.json entry, catalog/i18n/build wiring, gate list; no upload or publish.
unsigned.json (1 event) and auth-unsigned.json (2 templates, blossom.lkjsxc.com and blossom.primal.net, expiry 1796216969) are beside this file.
