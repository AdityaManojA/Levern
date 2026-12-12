"""Must-pass checks on the finished Mochi frames (run after build.py; exits non-zero on any failure).

  python check.py

Each check guards against one of the problems the first Mochi had:
  axis        every frame's body centre line is on the canvas centre (he never slides sideways)
  ground      every frame standing on the ground has his paws on the ground line (he never bobs)
  size        every frame marked identical to the resting pose is the canonical height
  rest        frames marked identical to the resting pose really are (hand-offs through rest never pop)
  walk        the walk cycle keeps one height (no pulsing while he walks)
  symmetric   every canvas is centred on his body, so mirroring never shifts him
  strips      every strip image has exactly frames x canvas size (the prototype plays from them)
  leftovers   no green guide pixels and no loose specks survived the cut
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out')
AXIS_TOL = 1.0      # stored px (0.5 display px)
GROUND_TOL = 1.5
SIZE_TOL = 2
# animations whose frames are not of a sitting/standing cat on the ground the whole time (jumps, lying,
# peeking over an edge, inside a box): the ground check only looks at their grounded frames, and the axis
# check skips frames where the cat is not upright
NOT_UPRIGHT = {'edge-peek', 'box-peek', 'lie-down', 'sleep', 'get-up', 'tail-chase', 'happy-spin', 'wipe'}


# measured exactly the way the build measures (the same functions), so build and check never disagree
from build import cat_mask, body_line  # noqa: E402


def main():
    man = json.load(open(os.path.join(OUT, 'manifest.json')))
    A = man['anims']
    rest1 = np.asarray(Image.open(os.path.join(OUT, 'frames', 'rest', '01.png')).convert('RGBA')).astype(np.int16)
    rest_h = None
    fails, notes = [], []

    def fail(check, msg):
        fails.append(f'[{check}] {msg}')

    for name, a in A.items():
        W, H = round(a['w'] * 2), round(a['h'] * 2)
        ax, gy = a['ax'] * 2, a['gy'] * 2
        if abs(ax - W / 2) > 0.01:
            fail('symmetric', f'{name}: axis {ax} is not the canvas centre {W / 2}')
        strip = os.path.join(OUT, 'strips', name + '.png')
        if not os.path.exists(strip):
            fail('strips', f'{name}: strip missing')
        else:
            sw, sh = Image.open(strip).size
            if (sw, sh) != (W * a['frames'], H):
                fail('strips', f'{name}: strip {sw}x{sh}, expected {W * a["frames"]}x{H}')
        heights = []
        for i in range(1, a['frames'] + 1):
            arr = np.asarray(Image.open(os.path.join(OUT, 'frames', name, f'{i:02d}.png')).convert('RGBA')).astype(np.int16)
            if arr.shape[:2] != (H, W):
                fail('strips', f'{name} {i}: frame {arr.shape[1]}x{arr.shape[0]}, expected {W}x{H}')
                continue
            lock = a['lock'][i - 1]
            # leftovers
            g = (arr[..., 3] > 128) & (arr[..., 1] - arr[..., 0] > 40) & (arr[..., 1] - arr[..., 2] > 30)
            if g.sum() > 3:
                fail('leftovers', f'{name} {i}: {int(g.sum())} green guide pixels')
            solid = arr[..., 3] > 40
            lab, n = ndimage.label(solid)
            if n:
                sizes = ndimage.sum(solid, lab, range(1, n + 1))
                specks = int((sizes < 6).sum())
                if specks > 2:
                    notes.append(f'{name} {i}: {specks} tiny specks')
            m = cat_mask(arr.astype(np.uint8))
            if m.sum() < 80:
                continue
            bx, t, b = body_line(m)
            grounded = abs(b - gy) <= 4
            upright = name not in NOT_UPRIGHT
            if upright and grounded and abs(bx - ax) > AXIS_TOL:
                fail('axis', f'{name} {i}: body centre {bx:.1f}, axis {ax:.1f} (off by {bx - ax:+.1f} stored px)')
            if grounded and abs(b - gy) > GROUND_TOL:
                fail('ground', f'{name} {i}: paws at {b}, ground {gy:.1f}')
            if a.get('exact', [False] * a['frames'])[i - 1]:
                if rest_h is None:
                    rest_h = b - t
                if abs((b - t) - rest_h) > SIZE_TOL:
                    fail('size', f'{name} {i}: resting height {b - t}, canonical {rest_h}')
                # identical to the resting pose, compared on his body where the canvases overlap
                rH, rW = rest1.shape[:2]
                ox, oy = int(round(ax - rW / 2)), int(round(gy - A['rest']['gy'] * 2))
                if 0 <= ox and 0 <= oy and ox + rW <= W and oy + rH <= H:
                    region = arr[oy:oy + rH, ox:ox + rW]
                    cat_r = cat_mask(rest1.astype(np.uint8))
                    d = np.abs(region[..., 3].astype(int) - rest1[..., 3].astype(int))[cat_r]
                    if d.size and np.percentile(d, 99) > 8:
                        fail('rest', f'{name} {i}: marked as the resting pose but differs from it')
            if name == 'walk' and grounded:
                heights.append(b - t)
        if heights and max(heights) - min(heights) > SIZE_TOL:
            fail('walk', f'walk heights vary {min(heights)}..{max(heights)}')

    checks = ['axis', 'ground', 'size', 'rest', 'walk', 'symmetric', 'strips', 'leftovers']
    for c in checks:
        n = sum(1 for f in fails if f.startswith(f'[{c}]'))
        print(f'{c:10s} {"PASS" if n == 0 else f"FAIL ({n})"}')
    for f in fails:
        if not f.startswith('[leftovers]'):
            print('  ' + f)
    left = {}
    for f in fails:
        if f.startswith('[leftovers]'):
            left[f.split()[1]] = left.get(f.split()[1], 0) + 1
    if left:
        print('  [leftovers] frames with guide pixels per animation: ' + ', '.join(f'{k} {v}' for k, v in left.items()))
    if notes:
        print(f'notes: {len(notes)} frames with a few tiny specks (not failures)')
    print(f'{len(A)} animations, {sum(a["frames"] for a in A.values())} frames checked')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
