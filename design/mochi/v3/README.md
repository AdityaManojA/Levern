# Mochi and Cookie: the v3 art pipeline

Source art: `design/Clarity_no_Drop` only (the Clarity 4× masters of Mochi and Cookie). Everything here is built
from it; older art (v1, v2, the HQ packs, the labelled sheets) was removed on 2026-10-24.

## Why 4× masters, stored at 3×

Mochi sits 64 px tall on the nav bar. A 3× phone screen needs about 192 image pixels for that; the 2× files give
about 142 (they would be stretched), the 4× masters about 284. So frames are cut from the 4× masters and stored at
3× display size (`D = 3` in `build.py`), then saved as WebP (quality 90, full alpha): about 5.5 MB for Mochi's
101 animations and 7 MB for Cookie's 78. Display size, frame order and timing are unchanged from v2.

## Steps

| Step | Script | Output |
|---|---|---|
| Where each Mochi cell is (already run, kept) | `cut.py` | `cells1x/` (1× cells with window coordinates) |
| Mochi's collection cells at 4× | `python hires.py` | `cells/` |
| Mochi's three additional sheets | `python addcut.py` | `cells_add/` |
| Cookie's sheets | `python addcut.py cookie` | `cells_cookie/` |
| Cookie's redrawn moves (walk, get-ups, sprint, chase, startled jump, stretches) | `python repcut.py` (after the line above) | added to `cells_cookie/` |
| Stabilise, scale, place, assemble: Mochi | `python build.py` (about 20 min) | `out/` |
| Same for Cookie | `TF_CAT=cookie python build.py` (about 8 min) | `out_cookie/` |
| Copy into the app as WebP | `python sync.py` | `TaskFlow-controls/app/mochi`, `app/cookie` |

What each cat plays: `seqs.py` (Mochi) and `seqs_cookie.py` (Cookie, the same names mapped to his own moves).
Check the result in the app's `tests/cats.html` (local server only): it plays every animation of both cats and
flags wrong sizes, empty frames, bad loops and missing fps.

## Art the sheets don't have

Cookie: his walk, get-ups, sprint, chase, startled jump and both stretches come from
`Clarity_no_Drop/Cookie-replacement-frames` (redrawn, scaled from his standing height in the redrawn get-up). Sets 57–84 were never drawn; there is no Cookie art for a peek over the screen edge, a tail chase, a
squish or a melt (he uses his closest moves).
Mochi: `knock-over`, `play-with-yarn`, `peek`, `pull-object`, `hunt-stalk`, `peek-from-behind` and
`fall-asleep` don't follow their grid on the sheet and are not in his idle or tap pools.
