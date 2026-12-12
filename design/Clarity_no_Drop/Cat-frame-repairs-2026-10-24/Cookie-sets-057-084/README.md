# Cookie and Mochi replacement artwork

This pack contains new drawings made with the built-in image generator. It does not overwrite the current v3 cells, app selections, timing, or WebP assets.

## Folders

- `Cookie-sets-057-084`: the 28 new behaviours specified by the user, with exact requested frame counts (195 frames).
- `Cookie-redraws`: 18 replacement sequences for hurt, sit-pretty, catch, jump, fall, play-pounce, play-with-ball, run-fast, jump-up, climb-onto-surface, climb-down, peek, hide, sniff, slide, crouch, push, and comforted. These newly authored sequences use 8 frames each, not the failed old cutout counts.
- `Mochi-redraws`: knock-over (6), play-with-yarn (6), pull-object (12).

Each animation includes `sheet.png`, transparent `frame-NN.png` images, a cream-background review JPG, and a manifest containing source coordinates, native dimensions, frame order, loop metadata where specified, the generation prompt, and any matching old v3 folder. `sheet.png` is rebuilt as an exact uniform grid from the supplied frames, with additional transparent margins. `source-sheet.png` preserves the original generated arrangement. Use `sheetRect` to cut the rebuilt sheet; `sourceRect` refers only to the original source sheet.

## Important integration details

Set IDs use the original Clarity set numbering. Cookie v3 numbering after the missing range is compacted: e.g. original set 107 hurt is v3 folder 079-c-hurt. The manifest records both identifiers rather than assuming they match. New sets 057-084 are newly commissioned behaviours, not recovered original artwork.

These are native-resolution drawings, not a 4x upscale edition. Keep them in this separate pack rather than silently overwriting the old 4x master atlases. Individual frames retain their full grid canvas; no per-pose auto-fit or resizing is applied. Do not set every cat silhouette to the same bounding-box height, because doing so makes stretching, squishing, crouching and jumping change scale incorrectly. Use a consistent character reference and anchor in the integration pipeline.

Timing is intentionally unset except for requested loop ranges. The app integrator should preserve or explicitly choose behaviour timing; frame count changes do not imply a speed change. Seated endpoints, scale, ground alignment and loop transitions must be reviewed in playback before replacing production assets. The static QA report checks transparency, empty frames and cell-boundary contact; it cannot prove animation continuity or exact head-size invariance.

## Existing art not replaced by this pack

The prior Cookie replacement pack already supplies walk, get-ups, sprint, chase, startled-jump and both stretches. Original run and sit-to-walk remain superseded by those replacements.

This pack does not claim to fix every old cutout listed in the audit. Remaining source-cell issues include Cookie sleep 9, sit-to-lie-down 8, lie-to-sit 2-3, spin 7, jump-down 1, land 5, descend 5-6; Mochi edge-peek 6, peek 6-7, peek-from-behind 7, fall-asleep, hunt-stalk, extra box-pop 1/5, and extra screen-wipe 10. Existing safe app selections stay in place. Original roll-over and pounce limitations from the earlier checklist also remain separate from these new sequences.

The new Cookie tail-chase may replace the spin fallback at the integrator's discretion. Do not restore clipped old frames just because a related new animation exists.
