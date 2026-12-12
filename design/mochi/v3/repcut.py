"""Stage 1d: add redrawn moves to the cats' cells (Cookie: Cookie-replacement-frames and the repair pack's redraws and sets 57-84;
Mochi, with the argument mochi: Cat-frame-repairs/Mochi-redraws into cells_mr/).

  python repcut.py         -> design/mochi/v3/cells_cookie/2NN-r-<name>/NN.png, appended to cells_cookie/cells.json

Source: design/Clarity_no_Drop/Cookie-replacement-frames/<name>/frame-NN.png, one transparent PNG per frame, each
keeping its full grid cell. Run after `python addcut.py cookie` (which rewrites cells_cookie).

Ground line: moves that never leave the floor (walk, getting up, the stretches) stand every frame on its own paws;
the running and jumping ones use the lowest paws of their sheet row, so a leap keeps its height.
"""
import json
import os
import shutil
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PACKS = os.path.join(HERE, '..', '..', 'Clarity_no_Drop')
MOCHI = len(sys.argv) > 1 and sys.argv[1] == 'mochi'     # python repcut.py mochi -> Mochi's redraws
CELLS = os.path.join(HERE, 'cells_mr' if MOCHI else 'cells_cookie')
# (folder, name prefix, first number, sheet, moves that never leave the floor). Names drop the set number.
REPAIRS = 'Cat-frame-repairs-2026-10-24'                 # the latest repair pack (the earlier redraws, re-padded, plus sets 57-84)
SOURCES = [(f'{REPAIRS}/Mochi-redraws', 'mr-', 300, 'mr', {'knock-over', 'play-with-yarn', 'pull-object'}),
           ('Mochi-walk-original-character-v2', 'mr-', 310, 'mr', {'walk'})] if MOCHI else [
    ('Cookie-replacement-frames', 'r-', 200, 'r', {'walk', 'get-up-right', 'get-up-left', 'stretch', 'back-stretch'}),
    (f'{REPAIRS}/Cookie-redraws', 'x-', 220, 'x', {'sniff', 'sit-pretty', 'crouch', 'hurt', 'comforted', 'catch', 'push', 'peek', 'hide'}),
    # his 28 new behaviours (sets 57-84), drawn for the moves his sheets never had
    (f'{REPAIRS}/Cookie-sets-057-084', 'n-', 240, 'n', {'sneeze', 'face-wash', 'boop', 'suspicious-look', 'confused', 'loaf', 'sulk',
                                                        'tail-sway', 'window-watch', 'follow-finger', 'melt', 'melt-up', 'squish',
                                                        'dramatic-cry', 'heart-eyes', 'notification-catch', 'button-push', 'screen-wipe'}),
]
COLUMNS = {'get-up-right': 2, 'get-up-left': 2}          # frames per sheet row (others: from their manifest, else 4)


def columns(folder, name):
    m = os.path.join(folder, 'manifest.json')
    if os.path.isfile(m):
        d = json.load(open(m, encoding='utf-8'))
        d = d[0] if isinstance(d, list) else d
        if d.get('columns'):
            return int(d['columns'])
    return COLUMNS.get(name, 4)


def main():
    prefixes = tuple(p for _, p, _, _, _ in SOURCES)
    path = os.path.join(CELLS, 'cells.json')
    index = [e for e in json.load(open(path)) if not e['name'].startswith(prefixes)] if os.path.isfile(path) else []
    os.makedirs(CELLS, exist_ok=True)
    for e in os.listdir(CELLS):
        if any(f'-{p}' in e for p in prefixes) and os.path.isdir(os.path.join(CELLS, e)):
            shutil.rmtree(os.path.join(CELLS, e))
    for src, prefix, n, sheet, grounded in SOURCES:
        root = os.path.join(PACKS, src)
        # a pack of sequence folders, or one sequence on its own (frames in the folder, named in its manifest)
        if any(f.startswith('frame-') for f in os.listdir(root)):
            m = json.load(open(os.path.join(root, 'manifest.json'), encoding='utf-8'))
            seqs = [(m['animation'], root)]
        else:
            seqs = [(d.split('-', 1)[1] if d[:3].isdigit() else d, os.path.join(root, d))
                    for d in sorted(os.listdir(root)) if os.path.isdir(os.path.join(root, d))]
        for name, folder in seqs:
            files = sorted(f for f in os.listdir(folder) if f.startswith('frame-'))
            out = f'{n:03d}-{prefix}{name}'
            os.makedirs(os.path.join(CELLS, out))
            ims = [Image.open(os.path.join(folder, f)).convert('RGBA') for f in files]
            boxes = [np.asarray(im)[..., 3] > 128 for im in ims]
            bottoms = [int(np.nonzero(b.any(axis=1))[0].max()) for b in boxes]
            cols = columns(folder, name)
            frames = []
            for k, (im, b) in enumerate(zip(ims, boxes), 1):
                xs = np.nonzero(b.any(axis=0))[0]
                row = (k - 1) // cols
                ground = bottoms[k - 1] if name in grounded else max(bottoms[row * cols:(row + 1) * cols])
                im.save(os.path.join(CELLS, out, f'{k:02d}.png'))
                frames.append({'file': f'{k:02d}.png', 'centre': float((xs.min() + xs.max()) / 2), 'ground': ground, 'sheet': sheet,
                               'cell': [0, 0, im.width, im.height], 'win': [0, 0, im.width, im.height]})
            index.append({'n': n, 'name': prefix + name, 'folder': out, 'sheet': sheet, 'frames': frames})
            print(f'{n} {prefix}{name}: {len(frames)} frames, {ims[0].size}')
            n += 1
    json.dump(index, open(path, 'w'), indent=1)


if __name__ == '__main__':
    main()
