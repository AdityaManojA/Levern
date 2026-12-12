"""Find every animation cell on a Mochi sprite sheet.

Layout of the sheets (design/New frames): bands of blocks. Each block has a pastel header bar with its
title, then one or two rows of cells. Cells are separated by faint grey lines; every cell has a green
ground line (where his paws go) and a green dashed centre line.

  bands    rows of the sheet where a pastel header bar runs across the blocks
  blocks   the header bars within a band (one per animation)
  rows     the green ground lines inside a block (one or two)
  cells    the gaps between the grey separator columns inside a row

find_cells(rgb) -> [ {block: k, cells: [ {box: (x0, y0, x1, y1), ground: y, centre: x}, ... ]} ... ]
in reading order (bands top to bottom, blocks left to right, cells row by row).
"""
import numpy as np
from scipy import ndimage


def _masks(a):
    lum = a.mean(axis=2)
    sat = a.max(axis=2) - a.min(axis=2)
    green = (a[..., 1] - a[..., 0] > 30) & (a[..., 1] - a[..., 2] > 20)
    return lum, sat, green


def _runs(mask1d, min_len=1):
    lab, _ = ndimage.label(mask1d)
    return [(sl[0].start, sl[0].stop) for sl in ndimage.find_objects(lab) if sl[0].stop - sl[0].start >= min_len]


def find_bands(a):
    lum, sat, _ = _masks(a)
    pastel = (sat >= 10) & (lum > 195)
    rows = pastel.mean(axis=1) > 0.25
    return [r for r in _runs(rows, 12)]


def find_blocks(a, band):
    lum, sat, _ = _masks(a)
    pastel = (sat >= 10) & (lum > 195)
    y0, y1 = band
    cols = pastel[y0:y1].mean(axis=0) > 0.3
    cols = ndimage.binary_closing(cols, structure=np.ones(3))
    return [r for r in _runs(cols, 100)]


def find_rows(a, block, top, bottom):
    """Ground lines inside a block: rows where green covers a good part of the block width."""
    lum, sat, green = _masks(a)
    x0, x1 = block
    g = green[top:bottom, x0:x1]
    cov = g.mean(axis=1)
    ys = [top + (r0 + r1) // 2 for r0, r1 in _runs(cov > 0.22, 1)]
    # merge lines closer than 12px (a thick or doubled ground line)
    out = []
    for y in ys:
        if out and y - out[-1] < 12:
            continue
        out.append(y)
    return out


def find_separators(a, x0, x1, y0, y1):
    """Grey separator columns between cells, within one row of a block."""
    lum, sat, green = _masks(a)
    grey = (lum > 195) & (lum < 247) & (sat < 16) & ~green
    cov = grey[y0:y1, x0:x1].mean(axis=0)
    cols = _runs(cov > 0.45, 1)
    return [x0 + (c0 + c1) / 2 for c0, c1 in cols]


def find_centres(a, x0, x1, row_top, ground):
    """The green dashed centre line of every cell in a row: green pixels in the top part of the row."""
    _, _, green = _masks(a)
    h = ground - row_top
    g = green[row_top + 2:row_top + int(h * 0.42), x0:x1]
    xs = np.nonzero(g.sum(axis=0) >= 3)[0]
    if not len(xs):
        return []
    groups = np.split(xs, np.nonzero(np.diff(xs) > 4)[0] + 1)
    return [x0 + float(np.mean(gp)) for gp in groups]


def find_cells(a, even_split=None):
    """even_split: {block index on this sheet: number of cells} for blocks whose centre lines are hidden by
    art (tall walls): those rows are split into equal cells.
    Cells per block. The dashed centre lines give the true number of cells and their centres (a faint
    separator can be missing, and grey walls drawn in a cell look like separators); the grey separator
    nearest each midpoint gives the exact edge between two cells."""
    lum, sat, green = _masks(a)
    H, W = lum.shape
    bands = find_bands(a)
    blocks_out = []
    for bi, band in enumerate(bands):
        next_top = bands[bi + 1][0] if bi + 1 < len(bands) else H
        for block in find_blocks(a, band):
            bidx = len(blocks_out)
            x0, x1 = block
            top = band[1] + 2
            grounds = find_rows(a, block, top, next_top - 2)
            cells = []
            row_top = top
            for gi, gy in enumerate(grounds):
                row_bottom = min(next_top - 2, gy + 14) if gi + 1 == len(grounds) else gy + 9
                centres = find_centres(a, x0 + 2, x1 - 2, row_top, gy)
                if even_split and bidx in even_split:
                    n = even_split[bidx]
                    step = (x1 - x0 - 4) / n
                    centres = [x0 + 2 + step * (i + 0.5) for i in range(n)]
                seps = find_separators(a, x0 + 2, x1 - 2, row_top + 6, gy - 4)
                pitch = float(np.median(np.diff(centres))) if len(centres) > 1 else (x1 - x0)
                # a cat that jumps or lies across his cell hides its centre line: fill in missing centres
                # wherever two neighbours are about two cells apart, and at the ends of the row
                filled = [centres[0]]
                for c in centres[1:]:
                    while c - filled[-1] > pitch * 1.5:
                        filled.append(filled[-1] + pitch)
                    filled.append(c)
                while filled[0] - (x0 + 2) > pitch * 1.05:
                    filled.insert(0, filled[0] - pitch)
                while (x1 - 2) - filled[-1] > pitch * 1.05:
                    filled.append(filled[-1] + pitch)
                centres = filled
                edges = []
                for c0, c1 in zip(centres[:-1], centres[1:]):
                    mid = (c0 + c1) / 2
                    near = [s_ for s_ in seps if abs(s_ - mid) < pitch * 0.25]
                    edges.append(min(near, key=lambda s_: abs(s_ - mid)) if near else mid)
                left = [s_ for s_ in seps if centres[0] - pitch * 0.75 < s_ < centres[0] - pitch * 0.25]
                right = [s_ for s_ in seps if centres[-1] + pitch * 0.25 < s_ < centres[-1] + pitch * 0.75]
                lo = max(left) if left else max(x0 + 2, centres[0] - pitch / 2)
                hi = min(right) if right else min(x1 - 2, centres[-1] + pitch / 2)
                bounds = [lo] + edges + [hi]
                for ci, cx in enumerate(centres):
                    cells.append({'box': (int(round(bounds[ci])) + 1, row_top, int(round(bounds[ci + 1])) - 1, row_bottom),
                                  'ground': gy, 'centre': cx})
                row_top = gy + 9
            blocks_out.append({'band': band, 'x': block, 'grounds': grounds, 'cells': cells})
    return blocks_out
