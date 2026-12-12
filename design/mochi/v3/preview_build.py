"""Build a few source animations through the full pipeline and lay their finished frames out for review.
  python preview_build.py out.png blink wave scratch ...
"""
import sys
import numpy as np
from PIL import Image, ImageDraw
import build

def tile(img, w=95):
    c = img[build.GY - 175:build.GY + 8, build.AX - w:build.AX + w]
    bg = np.zeros(c.shape[:2] + (3,), np.float32) + [250, 244, 230]
    a = c[..., 3:4] / 255
    t = (c[..., :3] * a + bg * (1 - a)).astype(np.uint8)
    t[:, w] = [255, 0, 150]                     # the axis
    t[175, :] = [0, 150, 255]                   # the ground
    return t

out, names = sys.argv[1], sys.argv[2:]
idx, by = build.load_index()
R = build.canonical_rest(by); M = build.mirror(R)
mR, mM = build.mask_win(R), build.mask_win(M)
rows = []
for n in names:
    e = by[n]; meas = build.measure(e)
    likes, k = build.analyse(e, meas, R, M, mR, mM)
    k = k or 1.85
    fr = build.build_frames(e, meas, likes, k, R, M, mR, mM)
    tiles = [tile(f['img']) for f in fr]
    labels = [f"{i+1}{'' if not f['lock'] else f['lock']}{'h' if f.get('held') else ''}" for i, f in enumerate(fr)]
    row = np.hstack(tiles)
    im = Image.fromarray(row); d = ImageDraw.Draw(im)
    for i, l in enumerate(labels):
        d.text((i * tiles[0].shape[1] + 3, 2), l, fill=(200, 0, 0))
    d.text((3, 14), n, fill=(0, 0, 0))
    rows.append(np.asarray(im))
W = max(r.shape[1] for r in rows)
rows = [np.pad(r, ((0, 0), (0, W - r.shape[1]), (0, 0)), constant_values=255) for r in rows]
Image.fromarray(np.vstack(rows)).save(out)
print(out)
