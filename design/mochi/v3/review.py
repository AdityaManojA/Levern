"""Review sheets: every animation's raw cells in a row with frame numbers, many animations per image.
  python review.py out_prefix [first last]
"""
import json, os, sys
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__))
index = json.load(open(os.path.join(HERE, 'cells', 'cells.json')))
prefix = sys.argv[1]
lo, hi = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (1, len(index))
per = 10
sel = [e for e in index if lo <= e['n'] <= hi]
for p in range(0, len(sel), per):
    rows = []
    for e in sel[p:p + per]:
        ims = []
        for f in e['frames']:
            im = Image.open(os.path.join(HERE, 'cells', e['folder'], f['file'])).convert('RGBA')
            bg = Image.new('RGBA', im.size, (250, 244, 230, 255)); bg.alpha_composite(im)
            ims.append(bg)
        rows.append((f"{e['n']} {e['name']}", ims))
    W = max(sum(i.width + 3 for i in r) for _, r in rows) + 3
    H = sum(max(i.height for i in r) + 14 for _, r in rows)
    sheet = Image.new('RGB', (W, H), (255, 255, 255)); d = ImageDraw.Draw(sheet); y = 0
    for label, ims in rows:
        d.text((3, y + 1), label, fill=(0, 0, 0)); x = 3
        for k, im in enumerate(ims, 1):
            sheet.paste(im, (x, y + 12), im); d.text((x + 2, y + 13), str(k), fill=(200, 0, 0)); x += im.width + 3
        y += max(i.height for i in ims) + 14
    out = f'{prefix}{sel[p]["n"]:03d}.png'; sheet.save(out); print(out, sheet.size)
