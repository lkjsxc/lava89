# Live participant count

## Purpose

- `LiveRow.participantCount?` counts distinct valid participant keys excluding the displayed host, including keys beyond the 64 retained roles.

This applies to directory and stream heads. Subtract the number of shown
people for the remainder. Publisher-reported audience figures are separate.
