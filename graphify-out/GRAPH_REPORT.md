# Graph Report - TaskFlow  (2026-10-19)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 120 nodes · 220 edges · 12 communities (11 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 1 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- cut.py
- grid.py
- pil
- build_manifest.py
- extract_frames3.py
- os
- jitter_report.py
- extract_grid.py
- extract_frames2.py
- extract_frames.py
- numpy

## God Nodes (most connected - your core abstractions)
1. `find_cells()` - 9 edges
2. `_masks()` - 7 edges
3. `main()` - 7 edges
4. `main()` - 6 edges
5. `main()` - 6 edges
6. `cut_window()` - 5 edges
7. `find_rows()` - 5 edges
8. `find_separators()` - 5 edges
9. `_runs()` - 5 edges
10. `anchor()` - 5 edges

## Surprising Connections (you probably didn't know these)
- `main()` --calls--> `find_cells()`  [EXTRACTED]
  design/mochi/v2/cut.py → design/mochi/v2/grid.py
- `main()` --calls--> `cut()`  [EXTRACTED]
  design/mochi/extract_frames3.py → design/mochi/extract_frames2.py

## Import Cycles
- None detected.

## Communities (12 total, 1 thin omitted)

### Community 0 - "cut.py"
Cohesion: 0.15
Nodes (16): The Mochi v2 animation list: one entry per block on the sprite sheets in…, cut_window(), drop_cursors(), drop_lines(), main(), masks(), own(), Stage 1: cut every cell of the Mochi sprite sheets into a transparent image, at… (+8 more)

### Community 1 - "grid.py"
Cohesion: 0.31
Nodes (13): find_bands(), find_blocks(), find_cells(), find_centres(), find_rows(), find_separators(), _masks(), Find every animation cell on a Mochi sprite sheet. Layout of the sheets… (+5 more)

### Community 2 - "pil"
Cohesion: 0.22
Nodes (11): cut(), is_light(), main(), Cut Mochi's poses and parts out of the character sheet (design/mochi…, cells(), frames(), main(), Contact sheets for checking frames by eye. python contact.py cells out.png 1 2… (+3 more)

### Community 3 - "build_manifest.py"
Cohesion: 0.35
Nodes (11): alpha(), anchor(), box(), cat_mask(), files_of(), main(), meta_of(), Write the animation list in design/prototype/mochi.js from the cut frames in… (+3 more)

### Community 4 - "extract_frames3.py"
Cohesion: 0.25
Nodes (10): card_bottom(), drop_above_head(), drop_cursors(), find_panels(), main(), number_glyphs(), Cut Mochi's third animation sheet (design/mochi frames3.png): 13 animations,…, Keep the cat and whatever touches his height range; drop loose marks floating… (+2 more)

### Community 5 - "os"
Cohesion: 0.29
Nodes (10): coin(), env(), key_click(), pop(), write(), math, os, random (+2 more)

### Community 6 - "jitter_report.py"
Cohesion: 0.31
Nodes (9): aligned(), frames_of(), iou(), load_anims(), main(), Grade animations for jitter before they go into the prototype. python…, Place a silhouette on a common canvas: body line at the centre, feet on the…, silhouette() (+1 more)

### Community 7 - "extract_grid.py"
Cohesion: 0.36
Nodes (7): argparse, cut_cell(), main(), masks(), Cut a sheet made with kit/template-8.png (a 4 x 2 grid, one animation per…, Positions of the n-1 cuts: the emptiest line within +-8% of each expected cell…, split()

### Community 8 - "extract_frames2.py"
Cohesion: 0.36
Nodes (7): cut(), cut_by_order(), find_cards(), main(), Cut Mochi's second animation sheet (design/mochi animations 2.webp): 19…, One cat per frame, but the leap overhangs into the next card: take the big dark…, Cards on this sheet touch each other (white on white), so they are found from…

### Community 9 - "extract_frames.py"
Cohesion: 0.43
Nodes (6): card_boxes(), cut(), detect_lefts(), main(), Cut Mochi's animation frames out of design/mochi animations.webp (10 animations…, Left edge of each of the 10 white frame cards in one half-row. Cards are pure…

### Community 10 - "numpy"
Cohesion: 0.43
Nodes (6): body_line(), cat_only(), main(), master(), Make the files you attach to ChatGPT when asking for new Mochi frames.…, numpy

## Knowledge Gaps
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `find_cells()` connect `grid.py` to `cut.py`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._