# Explicit profile-address mentions
## Purpose

Draft.mentions accepts an exact selected profile-address label as well as a
selected @ label. The engine validates its decoded pubkey and UTF-16 range,
preserves address text, and emits one explicit p tag per selected pubkey.
Unselected profile references never derive p tags; reply and quote recipients
are independent. No new fields or messages.
