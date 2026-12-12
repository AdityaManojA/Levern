"""Stage 1: cut every cell of the Mochi sprite sheets into a transparent image, at the sheet's own pixels.

  python cut.py            -> design/mochi/v3/cells1x/<NNN>-<name>/NN.png + cells.json

Already run: its output, cells1x/, is kept and is all hires.py needs. The labelled sheets it read
(design/New frames) were removed once the Clarity 4x masters replaced them, so this script stays only as
the record of how cells1x was made.

For every cell:
  * the window is the cell widened by 35% of the cell pitch on each side, because tails, towels and
    jumps often reach over the separator; every shape is then given to the cell whose centre it is
    nearest, so nothing from a neighbour comes along and nothing of this cat is cut off;
  * background = near-white paper, the grey separators, soft shadows and the green guides, flood-filled
    from the window edges. Grey walls and platforms (darker, about 196) and all coloured props stay;
  * light regions trapped inside the cat (a gap between tail and body) are background too, but small
    ones are his eyes and stay white;
  * edges are un-mixed from the white paper, so the outline is soft on any background;
  * mouse-cursor icons drawn by the generator are removed (the real pointer or finger plays that part).
cells.json records, per frame, where the cell's green ground line and centre line are in the image.
"""
import json
import os
import shutil

import numpy as np
from PIL import Image
from scipy import ndimage

import anims
import grid

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', '..', 'New frames')
OUT = os.path.join(HERE, 'cells1x')
# blocks whose centre lines are hidden by tall walls: split into equal cells {sheet: {block on sheet: cells}}
EVEN_SPLIT = {4: {11: 7}, 6: {18: 7}}


def masks(win):
    lum = win.mean(axis=2)
    sat = win.max(axis=2) - win.min(axis=2)
    green = (win[..., 1] - win[..., 0] > 20) & (win[..., 1] - win[..., 2] > 8) & (lum > 60)
    return lum, sat, green


def separator_lines(lum, sat):
    """The grey cell separators: long, straight, light grey lines at most 3px thick (a wall is wide, a
    whisker is short and darker). Vertical ones anywhere, horizontal ones (row borders) too."""
    grey = (sat < 20) & (lum > 150) & (lum < 247)
    h, w = lum.shape
    out = np.zeros_like(grey)
    for axis, length in ((0, h), (1, w)):
        frac = grey.mean(axis=axis)
        lab, _ = ndimage.label(frac > 0.45)
        for sl in ndimage.find_objects(lab):
            if sl[0].stop - sl[0].start <= 3:
                if axis == 0:
                    out[:, sl[0]] |= grey[:, sl[0]]
                else:
                    out[sl[0], :] |= grey[sl[0], :]
    return out


def cut_window(win):
    """RGBA of one window: background removed, trapped gaps removed, soft edges."""
    lum, sat, green = masks(win)
    paper = ((lum >= 222) & (sat < 16)) | green | separator_lines(lum, sat)
    lab, n = ndimage.label(paper)
    edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(edge))
    # trapped light regions: big or thick ones are background seen through a gap, small ones are eyes
    for i in range(1, n + 1):
        if i in edge:
            continue
        m = lab == i
        area = int(m.sum())
        if area >= 60 or ndimage.distance_transform_edt(m).max() >= 3.0:
            bg |= m
    h, w = lum.shape
    rgba = np.zeros((h, w, 4), np.float32)
    rgba[..., :3] = win
    rgba[..., 3] = 255
    rgba[bg, 3] = 0
    # guide dashes drawn over art (a window, a wall) are never part of it: fill them from the nearest
    # non-guide pixel instead of leaving green lines or holes
    inner_green = green & ~bg
    if inner_green.any():
        _, (iy, ix) = ndimage.distance_transform_edt(inner_green, return_indices=True)
        rgba[inner_green, :3] = rgba[iy[inner_green], ix[inner_green], :3]
    # the green guide lines blend into his paws and tail at the edges; Mochi's art has no green at all,
    # so any green tint left on a kept pixel is guide line: take the green channel down to the others
    tint = rgba[..., 1] > np.maximum(rgba[..., 0], rgba[..., 2]) + 6
    rgba[tint, 1] = np.maximum(rgba[tint, 0], rgba[tint, 2])
    # soft outline: pixels next to the background are un-mixed from white (colour-to-alpha)
    ring = ndimage.binary_dilation(bg, iterations=2) & ~bg
    px = win[ring].astype(np.float32)
    alpha = np.clip((255 - px.min(axis=1)) / 255, 0, 1)
    alpha = np.where(alpha < 0.08, 0, alpha)
    col = np.clip((px - (1 - alpha[:, None]) * 255) / np.maximum(alpha[:, None], 1e-3), 0, 255)
    rgba[ring, :3] = col
    rgba[ring, 3] = alpha * 255
    tint = rgba[..., 1] > np.maximum(rgba[..., 0], rgba[..., 2]) + 6
    rgba[tint, 1] = np.maximum(rgba[tint, 0], rgba[tint, 2])
    return rgba


def drop_cursors(rgba):
    """Mouse-cursor icons: small separate shapes, mostly white inside a dark outline."""
    solid = rgba[..., 3] > 24
    lab, n = ndimage.label(solid)
    for i in range(1, n + 1):
        m = lab == i
        ys, xs = np.nonzero(m)
        hh, ww = np.ptp(ys) + 1, np.ptp(xs) + 1
        px = rgba[m][:, :3]
        white = (px.min(axis=1) > 215).mean()
        dark = (px.max(axis=1) < 90).mean()
        if m.sum() < 220 and 7 <= hh <= 22 and 5 <= ww <= 18 and white > 0.2 and dark > 0.15:
            rgba[m, 3] = 0
    return rgba


def drop_lines(rgba):
    """Leftover bits of the grey cell separators: thin, light, straight pieces, vertical anywhere or
    horizontal along the top and bottom of the window (black motion lines and whiskers are kept)."""
    solid = rgba[..., 3] > 24
    lab, n = ndimage.label(solid)
    h, w = solid.shape
    for i, sl in enumerate(ndimage.find_objects(lab), 1):
        m = lab[sl] == i
        hh, ww = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        px = rgba[sl][m][:, :3]
        lum = px.mean()
        grey = (px.max(axis=1) - px.min(axis=1)).mean() < 22
        vertical = ww <= 4 and hh >= 8
        horizontal = hh <= 4 and ww >= 8 and (sl[0].start < 10 or sl[0].stop > h - 6)
        if grey and lum > 120 and (vertical or horizontal):
            rgba[sl][m] = 0
    return rgba


def own(rgba, cx0, cx1):
    """Which shapes belong to this cell (cell columns cx0..cx1 inside the window):
    * a shape that runs off the side of the window carries on into the next cells (a puddle, a pile of
      leaves, a neighbour): when most of it is in this cell it is clipped to this cell's own columns,
      otherwise it is a neighbour's and is dropped;
    * any other shape belongs here when most of it lies inside this cell's columns, so a tail or a
      towel reaching over the separator stays whole, and a neighbour's tail reaching in is dropped;
    * specks are dropped."""
    solid = rgba[..., 3] > 24
    h, w = solid.shape
    lab, n = ndimage.label(solid)
    inside = np.zeros(w, bool)
    inside[max(0, cx0):min(w, cx1)] = True
    for i, sl in enumerate(ndimage.find_objects(lab), 1):
        m = lab[sl] == i
        cols = np.nonzero(m.any(axis=0))[0] + sl[1].start
        xs = np.nonzero(m)[1] + sl[1].start
        if cols.min() == 0 or cols.max() == w - 1:
            if inside[xs].mean() < 0.5:                      # mostly a neighbour's: drop it
                rgba[sl][m] = 0
                continue
            region = np.zeros((h, w), bool)
            region[sl][m] = True
            rgba[region & ~inside[None, :], 3] = 0
            continue
        if m.sum() < 6 or inside[xs].mean() < 0.5:
            rgba[sl][m] = 0
    return rgba


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    index = []
    k = 0
    for sheet in range(1, anims.SHEET_COUNT + 1):
        a = np.asarray(Image.open(os.path.join(SRC, anims.SHEETS.format(sheet))).convert('RGB')).astype(np.int16)
        blocks = grid.find_cells(a, EVEN_SPLIT.get(sheet))
        for b in blocks:
            name = anims.ANIMS[k]
            folder = f'{k + 1:03d}-{name}'
            os.makedirs(os.path.join(OUT, folder))
            bx0, bx1 = b['x']
            frames = []
            for fi, c in enumerate(b['cells'], 1):
                x0, y0, x1, y1 = c['box']
                row = [d for d in b['cells'] if d['ground'] == c['ground']]
                centres = [d['centre'] for d in row]
                pitch = float(np.median(np.diff(centres))) if len(centres) > 1 else (x1 - x0)
                pad = int(pitch * 0.35)
                wx0, wx1 = max(bx0 + 2, x0 - pad), min(bx1 - 2, x1 + pad)
                win = a[y0:y1, wx0:wx1]
                rgba = cut_window(win)
                rgba = drop_cursors(rgba)
                rgba = drop_lines(rgba)
                rgba = own(rgba, x0 - wx0, x1 - wx0)
                Image.fromarray(rgba.astype(np.uint8), 'RGBA').save(os.path.join(OUT, folder, f'{fi:02d}.png'))
                frames.append({'file': f'{fi:02d}.png', 'centre': c['centre'] - wx0, 'ground': c['ground'] - y0,
                               'sheet': sheet, 'cell': [int(x0), int(y0), int(x1), int(y1)], 'win': [int(wx0), int(y0), int(wx1), int(y1)]})
            index.append({'n': k + 1, 'name': name, 'folder': folder, 'sheet': sheet, 'frames': frames})
            k += 1
    json.dump(index, open(os.path.join(OUT, 'cells.json'), 'w'), indent=1)
    print(f'{k} animations, {sum(len(e["frames"]) for e in index)} frames -> {OUT}')


if __name__ == '__main__':
    main()
