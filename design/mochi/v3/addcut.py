"""Stage 1c: cut the three additional Mochi sheets (no labels or guide lines on them) into cells.

  python addcut.py         -> design/mochi/v3/cells_add/<NNN>-<name>/NN.png + cells.json

The Clarity pack lists where each animation's art is on these sheets (original-crop-manifest.csv, source
pixels). Within an animation's area every cat is found by his dark body (touching cats are split at the
narrowest column), frames are read left to right, and each other shape (stars, hearts, a box, a hand) goes
to the frame whose column range holds most of it. His paws' line is the animation's ground (median of the
frames' bottoms, so a jump keeps its height).
"""
import csv
import json
import os
import shutil
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
COOKIE = len(sys.argv) > 1 and sys.argv[1] == 'cookie'      # python addcut.py cookie -> Cookie's sheets
PACK = os.path.join(HERE, '..', '..', 'Clarity_no_Drop', 'Cookie-masters-4x' if COOKIE else 'Mochi-masters-4x')
OUT = os.path.join(HERE, 'cells_cookie' if COOKIE else 'cells_add')
Z = 4
FIRST_N = 1 if COOKIE else 111   # Mochi's numbering carries on after the 110 animations of the collections

# which animations to take from each sheet (others repeat ones the collections already have)
TAKE = {
    'additional-sheet-1': ['004-track-cursor-scroll', '005-sleep-mode-melt', '006-single-tap-boop', '007-double-tap-squish',
                           '008-long-press-pick-up', '009-success-celebrate', '010-error-grumpy'],
    'additional-sheet-2': ['001-walk-right', '002-turn-around', '003-sit-down', '004-stand-up', '005-breathing-tail-sway',
                           '006-hop-over-button', '007-angry-walk', '008-sulk', '009-turn-back', '010-pull-refresh-stretch',
                           '011-pull-refresh-hang', '012-pull-refresh-snap-spin', '013-loading-chase-dot', '014-box-pop',
                           '015-peek-rise', '016-peek-duck', '017-corner-helper-idle', '018-toast-celebrate', '019-toast-grumpy'],
    'additional-sheet-3': ['001-big-yawn', '005-loaf', '009-cursor-pounce', '011-cursor-chase', '013-head-bonk', '021-tail-balance',
                           '023-dramatic-cry', '025-suspicious-look', '027-angry-stomp', '028-notification-catch',
                           '029-button-push', '030-screen-wipe'],
}
SHORT = {'additional-sheet-1': 'a1', 'additional-sheet-2': 'a2', 'additional-sheet-3': 'a3'}
if COOKIE:
    # Cookie: every animation on his four sheets (sets 57-84 were never drawn)
    TAKE = None
    SHORT = {'sets-001-012': 'c', 'sets-013-032': 'c', 'sets-033-056': 'c', 'sets-085-112': 'c'}


def body_mask(rgba):
    """Where his body is: Mochi's black fur, or Cookie's orange and cream fur (not white highlights)."""
    a = rgba[..., 3] > 128
    rgb = rgba[..., :3].astype(np.float32)
    if COOKIE:
        fur = a & (rgb[..., 0] - rgb[..., 2] > 45) & (rgb[..., 0] > 150) & (rgb[..., 1] > 70)
        # his cream chest, white muzzle and stripes break the fur into pieces: join them into one body
        return ndimage.binary_fill_holes(ndimage.binary_closing(fur, structure=np.ones((3, 3)), iterations=10))
    return a & (rgb.mean(axis=2) < 95)


def areas():
    out, widths = {}, {}
    with open(os.path.join(PACK, 'original-crop-manifest.csv'), encoding='utf-8-sig') as fh:
        for r in csv.DictReader(fh):
            if not COOKIE and not r['batch'].startswith('additional'):
                continue
            x, y, w, h = (int(r[k]) for k in ('cleaned_sheet_x', 'cleaned_sheet_y', 'art_width', 'art_height'))
            key = (r['batch'], r['name'] if not COOKIE else f"{int(r['set']):03d}-{r['name']}")
            b = out.setdefault(key, [x, y, x + w, y + h])
            b[0], b[1], b[2], b[3] = min(b[0], x), min(b[1], y), max(b[2], x + w), max(b[3], y + h)
            if r['category'] == 'sprites':
                widths.setdefault(key, []).append(w)
    return out, widths


def bodies(dark, min_area, unit=None):
    """Column ranges of the cats in a dark mask, left to right; touching cats are split."""
    lab, n = ndimage.label(dark)
    if not n:
        return []
    sizes = ndimage.sum(dark, lab, range(1, n + 1))
    boxes = [sl for i, sl in enumerate(ndimage.find_objects(lab)) if sizes[i] >= min_area]
    spans = []
    for a, b in sorted((sl[1].start, sl[1].stop) for sl in boxes):
        if spans and a < spans[-1][1] - 8:              # overlapping columns: one cat (or touching cats)
            spans[-1] = (spans[-1][0], max(spans[-1][1], b))
        else:
            spans.append((a, b))
    if not spans:
        return []
    if not unit:
        widths = sorted(b - a for a, b in spans)
        unit = widths[len(widths) // 2]
    out = []
    for a, b in spans:
        k = int(round((b - a) / unit)) if (b - a) > 1.55 * unit else 1
        if k <= 1:
            out.append((a, b))
            continue
        col = dark[:, a:b].sum(axis=0).astype(float)
        cuts = []
        for j in range(1, k):
            c = int((b - a) * j / k)
            lo, hi = max(1, c - unit // 3), min(b - a - 1, c + unit // 3)
            cuts.append(lo + int(np.argmin(col[lo:hi])))
        edges = sorted(set([0] + cuts + [b - a]))
        out += [(a + edges[i], a + edges[i + 1]) for i in range(len(edges) - 1)]
    # merge slivers (a raised paw or tail cut off its body) into the nearest neighbour
    merged = []
    for s in out:
        if merged and (s[1] - s[0]) < unit * 0.35:
            merged[-1] = (merged[-1][0], s[1])
        else:
            merged.append(s)
    return merged


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    index, n = [], FIRST_N
    sheets = {}
    boxes, widths = areas()
    for (batch, name), (x0, y0, x1, y1) in sorted(boxes.items(), key=lambda kv: (kv[0][0], kv[0][1])):
        if TAKE is not None and name not in TAKE.get(batch, []):
            continue
        if batch not in sheets:
            sheets[batch] = np.asarray(Image.open(os.path.join(PACK, 'masters-4x', batch, f'{batch}-transparent-sheet.png')).convert('RGBA'))
        sheet = sheets[batch]
        pad = 6
        X0, Y0, X1, Y1 = (x0 - pad) * Z, (y0 - pad) * Z, (x1 + pad) * Z, (y1 + pad) * Z
        X0, Y0 = max(0, X0), max(0, Y0)
        area = sheet[Y0:Y1, X0:X1].copy()
        dark = body_mask(area)
        ws = sorted(widths.get((batch, name), []))
        cats = bodies(dark, 4000, ws[len(ws) // 2] * Z if ws else None)
        if not cats:
            print('no cats in', batch, name)
            continue
        # frame windows: halfway to the neighbours
        mids = [(c[0] + c[1]) / 2 for c in cats]
        bounds = [0] + [int((cats[i][1] + cats[i + 1][0]) / 2) for i in range(len(cats) - 1)] + [area.shape[1]]
        bounds = [bounds[0]] + [max(b, bounds[i] + 1) for i, b in enumerate(bounds[1:])]
        solid = area[..., 3] > 24
        lab, m = ndimage.label(solid)
        owner = np.full(m + 1, -1)
        split = np.zeros(m + 1, bool)       # shapes shared by two cats that touch: cut at the gap between them
        for i, sl in enumerate(ndimage.find_objects(lab), 1):
            xs = np.nonzero(lab[sl] == i)[1] + sl[1].start
            votes = np.histogram(xs, bins=bounds)[0]
            owner[i] = int(np.argmax(votes))
            top2 = np.sort(votes)[-2:] if len(votes) > 1 else votes
            split[i] = len(votes) > 1 and top2[0] > 0.12 * top2[-1] and top2[0] > 4000
        bottoms = []
        for k in range(len(cats)):
            ys = np.nonzero(dark[:, bounds[k]:bounds[k + 1]].any(axis=1))[0]
            bottoms.append(int(ys.max()) if len(ys) else area.shape[0])
        ground = int(np.median(bottoms))
        short = name.split('-', 1)[1]
        folder = f'{n:03d}-{SHORT[batch]}-{short}'
        os.makedirs(os.path.join(OUT, folder))
        frames = []
        for k in range(len(cats)):
            # each frame keeps its own shapes, cut out on a window a little wider than its column range
            w0, w1 = max(0, bounds[k] - 40 * Z // 4), min(area.shape[1], bounds[k + 1] + 40 * Z // 4)
            sub = lab[:, w0:w1]
            own_k = (owner[sub] == k) & ~split[sub]
            cols = np.arange(w0, w1)[None, :]
            shared = split[sub] & (cols >= bounds[k]) & (cols < bounds[k + 1])
            keep = (own_k | shared) & (sub > 0)
            cell = area[:, w0:w1].copy()
            cell[~keep] = 0
            Image.fromarray(cell, 'RGBA').save(os.path.join(OUT, folder, f'{k + 1:02d}.png'))
            frames.append({'file': f'{k + 1:02d}.png', 'centre': float(mids[k] - w0), 'ground': ground, 'sheet': SHORT[batch],
                           'cell': [X0 + bounds[k], Y0, X0 + bounds[k + 1], Y1], 'win': [X0 + w0, Y0, X0 + w1, Y1]})
        index.append({'n': n, 'name': f'{SHORT[batch]}-{short}', 'folder': folder, 'sheet': SHORT[batch], 'frames': frames})
        print(f'{n} {SHORT[batch]}-{short}: {len(frames)} frames')
        n += 1
    json.dump(index, open(os.path.join(OUT, 'cells.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
