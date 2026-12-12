"""Stage 1b: replace every 1x cell with the same cell taken from the Clarity 4x masters.

  python hires.py          -> design/mochi/v3/cells/<NNN>-<name>/NN.png + cells.json (all coordinates x4)

The labelled sheets (design/New frames) say where each cell is: its window, its ground line and centre
line (cut.py -> cells1x). The Clarity masters (design/Clarity_no_Drop/Mochi-masters-4x) are the same art
restored at 4x, already transparent, but without the labels and guides, and sheet 3 is laid out more
tightly. So each cell is found on the master by matching his dark silhouette:
  1. per animation block, a coarse offset (sheet 3's rows moved; the others sit within a few px);
  2. per cell, a fine offset at 1x, then at 4x;
  3. the 4x pixels are cut at that place, and only the shapes the 1x cut kept (this cat, his effects and
     props; no neighbour's tail, no cursor icons) are kept, through the 1x alpha scaled up as a mask.
"""
import json
import os
import shutil

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.signal import fftconvolve

import anims

HERE = os.path.dirname(os.path.abspath(__file__))
C1 = os.path.join(HERE, 'cells1x')
OUT = os.path.join(HERE, 'cells')
MASTERS = os.path.join(HERE, '..', '..', 'Clarity_no_Drop', 'Mochi-masters-4x', 'masters-4x')
Z = 4


def dark(rgba):
    a = rgba[..., 3] > 128
    return (a & (rgba[..., :3].astype(np.float32).mean(axis=2) < 95)).astype(np.float32)


def best_offset(big, tmpl, cy, cx, ry, rx):
    """Offset (dy, dx) within +-ry/+-rx that best lays template tmpl (placed at cy, cx on big) onto big.
    Score: overlap minus half the template pixels that land on nothing (normalised cross-correlation of
    binary masks)."""
    h, w = tmpl.shape
    y0, x0 = max(0, cy - ry), max(0, cx - rx)
    y1, x1 = min(big.shape[0], cy + h + ry), min(big.shape[1], cx + w + rx)
    region = big[y0:y1, x0:x1]
    if region.shape[0] < h or region.shape[1] < w or tmpl.sum() < 4:
        return 0, 0, 0.0
    t = tmpl - tmpl.mean()
    r = region
    num = fftconvolve(r, t[::-1, ::-1], mode='valid')
    ones = np.ones_like(tmpl)
    rs = fftconvolve(r, ones, mode='valid')
    rss = fftconvolve(r * r, ones, mode='valid')
    var = np.maximum(rss - rs * rs / tmpl.size, 1e-6)
    score = num / np.sqrt(var * (t * t).sum())
    iy, ix = np.unravel_index(int(np.argmax(score)), score.shape)
    return int(y0 + iy - cy), int(x0 + ix - cx), float(score[iy, ix])


def main():
    index = json.load(open(os.path.join(C1, 'cells.json')))
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    sheets, small = {}, {}
    report = []
    for e in index:
        sh = e['sheet']
        if sh not in sheets:
            m = Image.open(os.path.join(MASTERS, f'collection-{sh}', f'collection-{sh}-transparent-sheet.png')).convert('RGBA')
            sheets[sh] = np.asarray(m)
            small[sh] = dark(np.asarray(m.resize((m.width // Z, m.height // Z), Image.LANCZOS)))
            print('sheet', sh, m.size)
        big4, big1 = sheets[sh], small[sh]
        os.makedirs(os.path.join(OUT, e['folder']))
        # 1. coarse offset per row of the block (sheet 3's rows moved separately): that row's cells together
        cells = [np.asarray(Image.open(os.path.join(C1, e['folder'], f['file'])).convert('RGBA')) for f in e['frames']]
        row_off = {}
        for g in sorted({f['cell'][1] for f in e['frames']}):
            idx = [i for i, f in enumerate(e['frames']) if f['cell'][1] == g]
            wins = [e['frames'][i]['win'] for i in idx]
            bx0, by0 = min(w[0] for w in wins), min(w[1] for w in wins)
            bx1, by1 = max(w[2] for w in wins), max(w[3] for w in wins)
            canvas = np.zeros((by1 - by0, bx1 - bx0), np.float32)
            for i in idx:
                x0, y0, x1, y1 = e['frames'][i]['win']
                sl = (slice(y0 - by0, y1 - by0), slice(x0 - bx0, x1 - bx0))
                canvas[sl] = np.maximum(canvas[sl], dark(cells[i]))
            ry = 220 if sh == 3 else 12
            row_off[g] = best_offset(big1, canvas, by0, bx0, ry, 24)
        bdy, bdx, bscore = row_off[min(row_off)]
        frames = []
        for f, c in zip(e['frames'], cells):
            x0, y0, x1, y1 = f['win']
            # 2. fine offset at 1x, then at 4x
            rdy, rdx, _ = row_off[f['cell'][1]]
            dy, dx, s1 = best_offset(big1, dark(c), y0 + rdy, x0 + rdx, 6, 6)
            dy += rdy
            dx += rdx
            X0, Y0, W, H = (x0 + dx) * Z, (y0 + dy) * Z, (x1 - x0) * Z, (y1 - y0) * Z
            t4 = np.asarray(Image.fromarray((dark(c) * 255).astype(np.uint8)).resize((W, H), Image.BILINEAR)).astype(np.float32) / 255
            big_dark = dark(big4[max(0, Y0 - 8):Y0 + H + 8, max(0, X0 - 8):X0 + W + 8])
            ddy, ddx, s4 = best_offset(big_dark, t4, min(8, Y0), min(8, X0), 6, 6)
            X0 += ddx
            Y0 += ddy
            crop = np.zeros((H, W, 4), np.uint8)
            sy0, sx0 = max(0, Y0), max(0, X0)
            sy1, sx1 = min(big4.shape[0], Y0 + H), min(big4.shape[1], X0 + W)
            crop[sy0 - Y0:sy1 - Y0, sx0 - X0:sx1 - X0] = big4[sy0:sy1, sx0:sx1]
            # 3. keep only what the 1x cut kept (a soft mask, 1 source px of slack around it)
            keep = ndimage.binary_dilation(c[..., 3] > 24, iterations=1).astype(np.uint8) * 255
            mask = np.asarray(Image.fromarray(keep).resize((W, H), Image.BILINEAR)).astype(np.float32) / 255
            out = crop.astype(np.float32)
            out[..., 3] *= mask
            out[out[..., 3] < 3] = 0
            Image.fromarray(out.astype(np.uint8), 'RGBA').save(os.path.join(OUT, e['folder'], f['file']))
            nf = dict(f)
            nf['centre'] = f['centre'] * Z
            nf['ground'] = f['ground'] * Z
            nf['cell'] = [v * Z for v in f['cell']]
            nf['win'] = [X0, Y0, X0 + W, Y0 + H]
            nf['match'] = [round(s1, 3), round(s4, 3)]
            frames.append(nf)
            report.append((e['name'], f['file'], round(s1, 3), round(s4, 3)))
        e2 = dict(e)
        e2['frames'] = frames
        e2['block_offset'] = [bdy, bdx, round(bscore, 3)]
        e.clear()
        e.update(e2)
        print(f"{e['n']:3d} {e['name']:24s} block offset {bdy:+4d},{bdx:+4d} ({bscore:.2f})  "
              f"worst cell {min(fr['match'][0] for fr in frames):.2f}/{min(fr['match'][1] for fr in frames):.2f}")
    json.dump(index, open(os.path.join(OUT, 'cells.json'), 'w'), indent=1)
    bad = [r for r in report if r[2] < 0.6 or r[3] < 0.6]
    print(f'{len(report)} cells; weak matches: {len(bad)}')
    for r in bad:
        print('  weak', *r)


if __name__ == '__main__':
    main()
