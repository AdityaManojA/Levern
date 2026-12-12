"""Contact sheets for checking frames by eye.

  python contact.py cells out.png 1 2 3        (raw cells of animations 1, 2, 3 with ground and centre lines)
  python contact.py frames out.png idle-breathing blink   (finished frames, on their shared axis and ground)
"""
import json
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
BG = (250, 244, 230, 255)


def cells(ids):
    index = json.load(open(os.path.join(HERE, 'cells', 'cells.json')))
    rows = []
    for e in index:
        if str(e['n']) in ids or e['name'] in ids:
            ims = []
            for f in e['frames']:
                im = Image.open(os.path.join(HERE, 'cells', e['folder'], f['file'])).convert('RGBA')
                im = im.resize((im.width * 2, im.height * 2), Image.NEAREST)
                bg = Image.new('RGBA', im.size, BG)
                bg.alpha_composite(im)
                d = ImageDraw.Draw(bg)
                d.line((0, f['ground'] * 2, im.width, f['ground'] * 2), fill=(0, 150, 255, 255))
                d.line((f['centre'] * 2, 0, f['centre'] * 2, im.height), fill=(255, 0, 150, 255))
                ims.append(bg)
            rows.append((f"{e['n']} {e['name']}", ims))
    return rows


def frames(names):
    rows = []
    man = json.load(open(os.path.join(HERE, 'out', 'manifest.json')))
    for n in names:
        a = man['anims'][n]
        ims = []
        for i in range(1, a['frames'] + 1):
            im = Image.open(os.path.join(HERE, 'out', 'frames', n, f'{i:02d}.png')).convert('RGBA')
            bg = Image.new('RGBA', im.size, BG)
            bg.alpha_composite(im)
            d = ImageDraw.Draw(bg)
            d.line((0, a['gy'], im.width, a['gy']), fill=(0, 150, 255, 255))
            d.line((a['ax'], 0, a['ax'], im.height), fill=(255, 0, 150, 255))
            ims.append(bg)
        rows.append((n, ims))
    return rows


def main():
    mode, out, ids = sys.argv[1], sys.argv[2], sys.argv[3:]
    rows = cells(ids) if mode == 'cells' else frames(ids)
    W = max(sum(i.width + 4 for i in r) for _, r in rows) + 4
    H = sum(max(i.height for i in r) + 18 for _, r in rows)
    sheet = Image.new('RGBA', (W, H), (255, 255, 255, 255))
    d = ImageDraw.Draw(sheet)
    y = 0
    for label, ims in rows:
        d.text((4, y + 2), label, fill=(0, 0, 0, 255))
        x = 4
        for im in ims:
            sheet.paste(im, (x, y + 16))
            x += im.width + 4
        y += max(i.height for i in ims) + 18
    sheet.save(out)
    print(out, sheet.size)


if __name__ == '__main__':
    main()
