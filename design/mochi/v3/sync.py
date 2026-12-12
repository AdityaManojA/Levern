"""Copy the built cats into the web app.

  python sync.py [mochi|cookie] [path/to/app]      (default: both cats, D:/Projects/TaskFlow-controls/app)

For each cat (Mochi: out/, Cookie: out_cookie/) writes <app>/<cat>/manifest.js (sizes, body axis, ground line,
fps, loops per animation, in display px) and <app>/<cat>/strips/<name>.webp (each animation's frames side by
side, stored at 3x so he is sharp on 3x phone screens, as WebP). The app shows them at the manifest's display size.
"""
import hashlib
import json
import os
import shutil
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ARGS = [a for a in sys.argv[1:] if a not in ('mochi', 'cookie')]
APP = ARGS[0] if ARGS else 'D:/Projects/TaskFlow-controls/app'
CATS = {'mochi': 'out', 'cookie': 'out_cookie'}
ONLY = [a for a in sys.argv[1:] if a in CATS]          # python sync.py cookie -> only Cookie
CATS = {k: v for k, v in CATS.items() if not ONLY or k in ONLY}
KEEP = ('w', 'h', 'ax', 'gy', 'frames', 'fps', 'face', 'lock', 'exact', 'join', 'loop', 'hold', 'noflip', 'edge')

for cat, out in CATS.items():
    src = os.path.join(HERE, out)
    man = json.load(open(os.path.join(src, 'manifest.json')))
    dest = os.path.join(APP, cat)
    strips = os.path.join(dest, 'strips')
    if os.path.isdir(strips):
        shutil.rmtree(strips)
    os.makedirs(strips)
    anims = {}
    for name, a in man['anims'].items():
        # WebP at quality 90 with lossless-grade alpha: a third of the PNG's size, the same to the eye
        Image.open(os.path.join(src, 'strips', name + '.png')).save(os.path.join(strips, name + '.webp'), 'WEBP',
                                                                    quality=90, alpha_quality=100, method=6)
        anims[name] = {k: a[k] for k in KEEP if k in a}
        # the strip's version: phones keep strips for a week, so a changed strip gets a new URL (?v=) and is never
        # shown with another build's frame sizes (a second cat peeking in beside him)
        anims[name]['v'] = hashlib.md5(open(os.path.join(strips, name + '.webp'), 'rb').read()).hexdigest()[:8]
    data = {'sit': man['sit'], 'scale': man.get('scale', 3), 'base': cat + '/', 'ext': 'webp', 'anims': anims}
    with open(os.path.join(dest, 'manifest.js'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(f'// {cat.title()}: written by design/mochi/v3/sync.py from the v3 build. Do not edit by hand.\n')
        fh.write('// Every frame of an animation shares one canvas: his body centre is at ax, his paws at gy (display px).\n')
        fh.write('export default ' + json.dumps(data, separators=(',', ':')) + ';\n')
    size = sum(os.path.getsize(os.path.join(strips, f)) for f in os.listdir(strips))
    print(f'{cat}: {len(anims)} animations, {size / 1e6:.1f} MB of strips -> {dest}')
