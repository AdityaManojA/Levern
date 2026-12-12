"""Stage 2: turn the cut cells into finished, jitter-free Mochi frames.

  python build.py          -> out/frames/<seq>/NN.png, out/library/<NNN-name>/NN.png, out/manifest.json,
                              and ../../prototype/mochi-v2.js (the manifest the prototype loads)

What makes it jitter-free, in order:
 1. One canonical resting pose, R: the most typical frame of 'idle-breathing' (the frame that overlaps all
    the others best). Every animation is measured against R, and against R mirrored (M).
 2. One size. Each source animation is scaled so its resting-pose frames are exactly SIT px tall (192 =
    3x the 64px the app shows); animations with no resting frame use the scale of their sheet.
 3. One axis and one ground. Every frame is placed, at sub-pixel precision, with the centre line of his
    body on the axis and his paws on the ground line; jumps keep their height above the cell's ground.
    Resting-pose frames are then fine-aligned to R (shift and a small scale) by maximising overlap.
 4. Locking. Generated frames redraw the whole cat every time, so the outline wobbles. For frames close to
    R (or M), only the parts that really change (eyes, ears, mouth, paws: changes thicker than a few px)
    are taken from the frame; everything else is R's own pixels. Effects and props (hearts, tears, a box)
    always come from the frame. A frame with no real change becomes exactly R, so every hand-off through
    the resting pose is pixel-identical and nothing boils.
 5. Every animation shares the axis: its canvas is symmetric around it (mirroring never shifts him) and
    its ground line is recorded, so the prototype places every frame of every animation the same way.
"""
import json
import os
import shutil

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
COOKIE = os.environ.get('TF_CAT') == 'cookie'      # TF_CAT=cookie python build.py -> Cookie, Mochi's twin
if COOKIE:
    import seqs_cookie as seqs
    CELL_DIRS = [os.path.join(HERE, 'cells_cookie')]
    OUT = os.path.join(HERE, 'out_cookie')
    REST_SRC = 'c-idle-blink'
else:
    import seqs
    CELL_DIRS = [os.path.join(HERE, 'cells'), os.path.join(HERE, 'cells_add'), os.path.join(HERE, 'cells_mr')]
    OUT = os.path.join(HERE, 'out')
    REST_SRC = 'idle-breathing'
CELLS = CELL_DIRS[0]
OUT_FINAL = OUT                              # the build writes to out.new and swaps it in only when complete
OUT = OUT_FINAL + '.new'
D = 3                                       # stored pixels per display pixel (sharp on 3x phone screens)
SIT = 64 * D                                # stored height of the sitting cat (display 64px)
STAGE_W, STAGE_H, AX, GY = 1080, 780, 540, 645
CELL_Z = 4                                  # the cells are cut from the 4x masters
# silhouettes are compared inside this window around the axis (faster than the whole stage; R fits easily)
WX0, WX1, WY0, WY1 = AX - 300, AX + 300, GY - 495, GY + 60
REST_ASPECT = 1.0                            # his seated height / width (set from the resting animation)
REST_IOU = 0.78                             # a frame this close to R is a resting-pose frame (for scale)
HOLD_IOU = 0.88                             # consecutive frames this alike are a hold: locked to each other
MIRROR_MARGIN = 0.06                        # lock to the mirrored pose only when it is clearly the better match
LOCK_IOU = 0.80                             # frames this close to R are tested for locking
SAME_DRAWING_PX = 1.9                      # ...and locked only if their outline agrees with R within this (90th pct)


def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= r * r


# ---------------------------------------------------------------- measuring
def cat_mask(arr):
    """His silhouette: the biggest dark shape (Mochi's black fur; for Cookie, his orange and cream fur), with
    eyes and inner lines filled in."""
    a = arr[..., 3] > 128
    rgb = arr[..., :3].astype(np.float32)
    if COOKIE:
        fur = a & (rgb[..., 0] - rgb[..., 2] > 25) & (rgb[..., 0] > 140)
        dark = ndimage.binary_closing(fur, structure=np.ones((3, 3)), iterations=4)
    else:
        dark = a & (rgb.mean(axis=2) < 95)
    lab, n = ndimage.label(dark)
    if n == 0:
        return dark
    sizes = ndimage.sum(dark, lab, range(1, n + 1))
    return ndimage.binary_fill_holes(lab == int(np.argmax(sizes)) + 1)


def body_line(m):
    """Centre line of his body and his top/bottom. Per row through the torso (35-85% of his height), the
    middle of the widest solid run is his body's cross-section (the tail is a separate, thinner run); the
    run-length-weighted mean over those rows is the centre line. Weighted, so a row entering or leaving
    the band moves it by a hair (a median jumped up to 2px with half-pixel shifts on crouched poses)."""
    ys, xs = np.nonzero(m)
    t, b = int(ys.min()), int(ys.max()) + 1
    num = den = 0.0
    for row in m[t + int((b - t) * 0.35):t + int((b - t) * 0.85)]:
        x = np.nonzero(row)[0]
        if len(x):
            runs = np.split(x, np.nonzero(np.diff(x) > 1)[0] + 1)
            r = max(runs, key=len)
            num += (r[0] + r[-1]) / 2 * len(r)
            den += len(r)
    return (num / den if den else float(xs.mean())), t, b


def mask_win(arr):
    """His silhouette inside the comparison window."""
    return cat_mask(np.clip(arr[WY0:WY1, WX0:WX1], 0, 255).astype(np.uint8))


def iou(p, q):
    u = (p | q).sum()
    return float((p & q).sum() / u) if u else 0.0


# ---------------------------------------------------------------- placing
def place(im, k, sx, sy, dx=0.0, dy=0.0):
    """Scale the cell image by k so that source point (sx, sy) lands on the stage at (AX + dx, GY + dy).
    Resampled with premultiplied alpha, at sub-pixel precision."""
    a = 1.0 / k
    c = sx - (AX + dx) / k
    e = 1.0 / k
    f = sy - (GY + dy) / k
    out = im.convert('RGBa').transform((STAGE_W, STAGE_H), Image.AFFINE, (a, 0, c, 0, e, f), resample=Image.BICUBIC)
    return np.asarray(out.convert('RGBA')).astype(np.float32)


def place_on_axis(im, k, sx, sy, grounded=True, target_h=None):
    """place(), then measure him on the finished frame and correct: body centre exactly on the axis, paws
    exactly on the ground (when grounded) and, for cycles, the exact target height. Measuring on the
    finished frame is what the checks measure, so there is no gap between the two."""
    dx = dy = 0.0
    st = place(im, k, sx, sy)
    for _ in range(3):
        m = mask_win(st)
        if m.sum() < 135:
            return st
        bx, t, b = body_line(m)
        bx += WX0
        b += WY0
        t += WY0
        if target_h:
            h = b - t
            if abs(h - target_h) > 0.9:
                k *= target_h / h
                st = place(im, k, sx, sy, dx, dy)
                continue
        ex = AX - bx
        ey = (GY - b) if grounded else 0.0
        if abs(ex) <= 0.5 and abs(ey) <= 0.5:
            return st
        dx += ex
        dy += ey
        st = place(im, k, sx, sy, dx, dy)
    return st


def mirror(arr):
    """Mirror around the axis AX."""
    out = np.zeros_like(arr)
    w = arr.shape[1]
    span = min(AX, w - AX - 1)
    out[:, AX - span:AX + span + 1] = arr[:, AX - span:AX + span + 1][:, ::-1]
    return out


# ---------------------------------------------------------------- locking
def lock(f, ref):
    """Keep only the real changes of frame f against a reference (R, or the frame before it); the rest is
    the reference's own pixels. Returns (image, changed fraction, outline disagreement in px).
    Only use the result when the disagreement is small: then f is the same drawing as the reference, merely
    redrawn, and locking removes the wobble. A different drawing would come out as a patchwork."""
    af, ar = f[..., 3] / 255, ref[..., 3] / 255
    cat_f = np.zeros(af.shape, bool)
    cat_r = np.zeros(af.shape, bool)
    cat_f[WY0:WY1, WX0:WX1] = mask_win(f)
    cat_r[WY0:WY1, WX0:WX1] = mask_win(ref)
    region = ndimage.binary_dilation(cat_f | cat_r, iterations=2)
    lf, lr = f[..., :3].mean(axis=2), ref[..., :3].mean(axis=2)
    diff = (np.abs(af - ar) > 0.45) | ((af > 0.5) & (ar > 0.5) & (np.abs(lf - lr) > 90))
    diff &= region
    # near the outline, redraw wobble is a 1-3px sliver; inside him (eyes, mouth, leg lines) it is thinner,
    # and real changes there can be thin lines (a closed eye), so the interior uses a finer test
    inner = ndimage.binary_erosion(cat_f & cat_r, iterations=4)
    band = region & ~inner
    core_band = ndimage.binary_opening(diff & band, structure=disk(3))
    core_inner = ndimage.binary_opening(diff & inner, structure=disk(1))
    core = np.zeros_like(diff)
    for part, amin in ((core_band, 56), (core_inner, 18)):
        lab, n = ndimage.label(part)
        if n:
            sizes = ndimage.sum(part, lab, range(1, n + 1))
            core |= np.isin(lab, [i + 1 for i, s_ in enumerate(sizes) if s_ >= amin])
    zone = ndimage.binary_dilation(core, structure=disk(4))
    # outline agreement away from the real changes: the same drawing agrees within ~1px everywhere
    edge_r = cat_r & ~ndimage.binary_erosion(cat_r)
    edge_f = cat_f & ~ndimage.binary_erosion(cat_f)
    probe = edge_r & ~ndimage.binary_dilation(zone, iterations=3)
    disagree = float(np.percentile(ndimage.distance_transform_edt(~edge_f)[probe], 90)) if probe.any() else 9.0
    w = ndimage.gaussian_filter(zone.astype(np.float32), 1.8)
    # effects and props (anything of the frame that is not his body) always come from the frame
    effects = (af > 0.2) & ~ndimage.binary_dilation(cat_f, iterations=3)
    w = np.maximum(w, ndimage.gaussian_filter(effects.astype(np.float32), 1.2) * 1.6)
    w = np.where(region | effects, np.clip(w, 0, 1), 1.0)
    pf = f[..., :3] * af[..., None]
    pr = ref[..., :3] * ar[..., None]
    a = w * af + (1 - w) * ar
    p = w[..., None] * pf + (1 - w[..., None]) * pr
    rgb = np.where(a[..., None] > 1e-3, p / np.maximum(a[..., None], 1e-3), 0)
    out = np.dstack([np.clip(rgb, 0, 255), np.clip(a * 255, 0, 255)])
    changed = float(core.sum()) / max(1, cat_r.sum())
    return out, changed, disagree


def fine_align(im, k, sx, sy, ref_mask):
    """Best small scale and shift of a resting-pose frame against the reference silhouette (window masks)."""
    best = (-1, 1.0, 0, 0)
    ys, xs = np.nonzero(ref_mask)
    y0, y1, x0, x1 = max(0, ys.min() - 24), ys.max() + 25, max(0, xs.min() - 24), xs.max() + 25
    ref_c = ref_mask[y0:y1, x0:x1]
    for s in np.arange(0.96, 1.041, 0.01):
        m = mask_win(place(im, k * s, sx, sy))
        pad = np.pad(m, 9)
        for dy in range(-6, 7):
            for dx in range(-8, 9):
                sh = pad[9 - dy + y0:9 - dy + y1, 9 - dx + x0:9 - dx + x1]
                v = iou(sh, ref_c)
                if v > best[0]:
                    best = (v, s, dx, dy)
    v, s, dx, dy = best
    return place(im, k * s, sx, sy, dx, dy), v


# ---------------------------------------------------------------- building
def load_index():
    index = []
    for d in CELL_DIRS:
        if not os.path.isfile(os.path.join(d, 'cells.json')):
            continue
        for e in json.load(open(os.path.join(d, 'cells.json'))):
            e['dir'] = d
            index.append(e)
    return index, {e['name']: e for e in index}


def cell_image(e, i):
    f = e['frames'][i - 1]
    return Image.open(os.path.join(e['dir'], e['folder'], f['file'])).convert('RGBA'), f


def measure(e):
    out = []
    for i in range(1, len(e['frames']) + 1):
        im, f = cell_image(e, i)
        m = cat_mask(np.asarray(im))
        if m.sum() < 60 * CELL_Z * CELL_Z:
            out.append(None)
            continue
        bx, t, b = body_line(m)
        xs = np.nonzero(m.any(axis=0))[0]
        out.append({'im': im, 'bx': bx, 'top': t, 'bottom': b, 'h': b - t, 'w': int(xs.max() - xs.min() + 1), 'ground': f['ground'],
                    'centre': f['centre'], 'cell_h': f['cell'][3] - f['cell'][1]})
    return out


def canonical_rest(byname):
    """R: the idle-breathing frame that overlaps all the others best, scaled to SIT px."""
    meas = [m for m in measure(byname[REST_SRC]) if m is not None]
    stages = [place(m['im'], SIT / m['h'], m['bx'], m['bottom']) for m in meas]
    masks = [mask_win(s) for s in stages]
    score = [np.mean([iou(a, b) for b in masks]) for a in masks]
    i = int(np.argmax(score))
    m = meas[i]
    r = place_on_axis(m['im'], SIT / m['h'], m['bx'], m['bottom'])
    print(f'canonical resting pose: {REST_SRC} frame {i + 1} (mean overlap {score[i]:.3f})')
    return r


def analyse(e, meas, R, M, maskR, maskM):
    """Resting-pose likeness and scale for one source animation."""
    likes = []
    for m in meas:
        if m is None:
            likes.append((0, None, None))
            continue
        k = SIT / m['h']
        sm = mask_win(place(m['im'], k, m['bx'], m['bottom']))
        vr, vm = iou(sm, maskR), iou(sm, maskM)
        which = 'M' if vm >= vr + MIRROR_MARGIN else 'R'
        likes.append((vm if which == 'M' else vr, which, k))
    rest_k = [k for v, _, k in likes if v >= REST_IOU]
    if COOKIE:
        # Cookie is drawn three-quarter on, so his frames rarely overlap R closely enough to count as resting;
        # instead every frame shaped like his seated pose (height to width close to R's) sets the scale, so each
        # animation sits exactly as tall as his resting pose
        seated = [SIT / m['h'] for m in meas if m is not None and abs(m['h'] / m['w'] - REST_ASPECT) <= 0.12 * REST_ASPECT]
        if seated:
            return likes, float(np.median(seated))
    return likes, (float(np.median(rest_k)) if rest_k else None)


def build_frames(e, meas, likes, k, R, M, maskR, maskM, anchor='body', do_lock=True):
    """Every frame of one source animation, placed on the stage (and locked where it is a resting pose)."""
    frames = []
    # 'cell' anchoring: register by the cell's centre line, plus one offset for the whole animation that
    # puts its resting frames' bodies on the axis (props stay steady, intended moves are kept)
    offs = [m['bx'] - m['centre'] for m, l in zip(meas, likes) if m is not None and l[0] >= REST_IOU]
    cell_off = float(np.median(offs)) if offs else 0.0
    for m, (like, which, _) in zip(meas, likes):
        if m is None:
            frames.append({'img': np.zeros((STAGE_H, STAGE_W, 4), np.float32), 'lock': None, 'like': 0})
            continue
        grounded = abs(m['bottom'] - m['ground']) <= 3 * CELL_Z
        sy = m['bottom'] if (grounded or like >= REST_IOU) else m['ground']
        sx = m['bx'] if anchor == 'body' else m['centre'] + cell_off
        if anchor == 'body':
            plain = place_on_axis(m['im'], k, sx, sy, grounded=(sy == m['bottom']))
        else:
            plain = place(m['im'], k, sx, sy)
        entry = {'img': plain, 'lock': None, 'like': like}
        if do_lock and like >= LOCK_IOU:
            ref, ref_mask = (R, maskR) if which == 'R' else (M, maskM)
            aligned, v = fine_align(m['im'], k, m['bx'], m['bottom'], ref_mask)
            locked, changed, disagree = lock(aligned, ref)
            entry['disagree'] = disagree
            if disagree <= SAME_DRAWING_PX:
                entry.update(img=locked, lock=which, changed=changed, like=v)
        frames.append(entry)
    # holds: when a frame is nearly the same as the one before it (same pose, redrawn), lock it to that frame
    # so only its real changes show; big moves pass through untouched
    for i in range(1, len(frames)):
        a, b = frames[i - 1], frames[i]
        if b['like'] == 0:
            continue
        ma, mb = mask_win(a['img']), mask_win(b['img'])
        if iou(ma, mb) >= HOLD_IOU:
            held, _, disagree = lock(b['img'], a['img'])
            if disagree <= SAME_DRAWING_PX:
                b['img'] = held
                b['held'] = True
    return frames


def breathing(R, frames=12, lift=1.0 * D):
    """The resting loop, drawn from R itself: his chest and head rise by `lift` px and settle, paws planted.
    (The generated breathing frames were only redraw wobble, so they are not used.)"""
    from scipy.ndimage import map_coordinates
    m = mask_win(R)
    ys = np.nonzero(m)[0]
    top = WY0 + ys.min()
    h = GY - top
    yy, xx = np.mgrid[0:STAGE_H, 0:STAGE_W].astype(np.float32)
    # weight: 0 at the paws, rising to 1 at the shoulders (60% up), 1 for the head and ears
    w = np.clip((GY - yy) / (0.6 * h), 0, 1)
    w = w * w * (3 - 2 * w)
    a = R[..., 3:4] / 255
    pre = np.dstack([R[..., :3] * a, R[..., 3:4]])
    out = []
    for i in range(frames):
        d = lift * (1 - np.cos(2 * np.pi * i / frames)) / 2          # 0 at frame 1, full at the middle
        src_y = yy + d * w
        chans = [map_coordinates(pre[..., c], [src_y, xx], order=1, mode='constant') for c in range(4)]
        al = np.clip(chans[3], 0, 255)
        rgb = np.dstack(chans[:3]) / np.maximum(al[..., None] / 255, 1e-3)
        out.append(np.dstack([np.clip(rgb, 0, 255), al]).astype(np.float32))
    out[0] = R.copy()
    return out


def remove_walls(img):
    """Grey walls and platforms drawn in the cell (the app's own edges stand in for them)."""
    rgb, a = img[..., :3], img[..., 3]
    lum = rgb.mean(axis=2)
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    grey = (a > 100) & (sat < 18) & (lum > 140) & (lum < 228)
    lab, n = ndimage.label(grey)
    out = img.copy()
    for i in range(1, n + 1):
        mm = lab == i
        if mm.sum() > 900:
            out[ndimage.binary_dilation(mm, iterations=3) & (lum > 120), 3] = 0
    return out


def wall_top(img):
    """Top edge of a grey wall drawn in the frame (stage y), or None."""
    rgb, a = img[..., :3], img[..., 3]
    lum = rgb.mean(axis=2)
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    grey = (a > 100) & (sat < 18) & (lum > 140) & (lum < 228)
    lab, n = ndimage.label(grey)
    tops = [sl[0].start for i, sl in enumerate(ndimage.find_objects(lab), 1) if (lab[sl] == i).sum() > 900]
    return min(tops) if tops else None


def despeck(img):
    """Drop isolated faint pixels left by edge softening (tiny, mostly transparent specks)."""
    out = img
    for thr in (8, 40):
        solid = out[..., 3] > thr
        lab, n = ndimage.label(solid)
        if not n:
            continue
        sizes = ndimage.sum(solid, lab, range(1, n + 1))
        peak = ndimage.maximum(out[..., 3], lab, range(1, n + 1))
        drop = [i + 1 for i in range(n) if sizes[i] < 14 and peak[i] < 110]
        if drop:
            out = out.copy()
            zone = ndimage.binary_dilation(np.isin(lab, drop), iterations=1) & (out[..., 3] < 110)
            out[zone, 3] = 0
    return out


def crop_and_save(frames, folder, strip=None):
    """Crop a list of stage frames to one canvas, symmetric around the axis; save at stored scale.
    With strip: also save all frames side by side in one image (what the prototype plays from)."""
    alpha = np.max([f[..., 3] for f in frames], axis=0) > 6
    ys, xs = np.nonzero(alpha)
    up = lambda v: v + (-v) % D
    half = up(int(max(AX - xs.min(), xs.max() - AX)) + 9)      # a multiple of D, so the display axis is whole
    top = int(ys.min()) - 9
    top -= top % D
    bottom = up(max(int(ys.max()) + 9, GY + 12))
    os.makedirs(folder, exist_ok=True)
    crops = []
    frames = [despeck(f) for f in frames]
    for i, f in enumerate(frames, 1):
        c = Image.fromarray(np.clip(f, 0, 255).astype(np.uint8)[top:bottom, AX - half:AX + half], 'RGBA')
        c.save(os.path.join(folder, f'{i:02d}.png'), optimize=True)
        crops.append(c)
    if strip:
        os.makedirs(os.path.dirname(strip), exist_ok=True)
        sheet = Image.new('RGBA', (2 * half * len(crops), bottom - top), (0, 0, 0, 0))
        for i, c in enumerate(crops):
            sheet.paste(c, (i * 2 * half, 0))
        sheet.save(strip, optimize=True)
    return {'w': 2 * half // D, 'h': (bottom - top) // D, 'ax': half // D, 'gy': (GY - top) // D, 'top': top}


def plain(o):
    """JSON for numpy values."""
    if isinstance(o, np.generic):
        return o.item()
    raise TypeError(type(o))


def main():
    index, byname = load_index()
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    global REST_ASPECT
    rest_meas = [m for m in measure(byname[REST_SRC]) if m is not None]
    REST_ASPECT = float(np.median([m['h'] / m['w'] for m in rest_meas]))
    R = canonical_rest(byname)
    M = mirror(R)
    maskR, maskM = mask_win(R), mask_win(M)

    # pass 1: measure everything and find each animation's scale
    meas, likes, scale = {}, {}, {}
    for e in index:
        meas[e['name']] = measure(e)
        likes[e['name']], scale[e['name']] = analyse(e, meas[e['name']], R, M, maskR, maskM)
    # animations without a resting frame: the scale of animations on the same sheet with cells of a similar height
    for e in index:
        if scale[e['name']] is None:
            ch = np.median([m['cell_h'] for m in meas[e['name']] if m])
            peers = [scale[o['name']] for o in index if o['sheet'] == e['sheet'] and scale[o['name']]
                     and abs(np.median([m['cell_h'] for m in meas[o['name']] if m]) - ch) <= ch * 0.08]
            if not peers:
                peers = [scale[o['name']] for o in index if o['sheet'] == e['sheet'] and scale[o['name']]]
            if not peers:
                peers = [v for v in scale.values() if v]     # set later from STAND, if it's one of those
            scale[e['name']] = float(np.median(peers))
            print(f'  {e["name"]}: no resting frame, sheet scale {scale[e["name"]]:.3f}')

    # side-on moves drawn on their own sheets (Cookie's redrawn walk, runs and jumps): their first frame is him
    # standing side-on, scaled to his standing height in a get-up drawn from his seated pose, so walking and
    # running are exactly as big as sitting
    stand = getattr(seqs, 'STAND', None)
    if stand:
        # a get-up starts seated: that frame is as tall as his resting pose
        for n, fr in stand.get('seated', []):
            scale[n] = SIT / meas[n][fr - 1]['h']
            print(f'  {n}: seated in frame {fr}, scale {scale[n]:.3f}')
        ref, fr = stand.get('ref', (None, None))
        target = scale[ref] * meas[ref][fr - 1]['h'] if ref else 0
        for n in stand.get('anims', []):
            first = next(m for m in meas[n] if m is not None)
            scale[n] = target / first['h']
            print(f'  {n}: standing height from {ref} frame {fr}, scale {scale[n]:.3f}')
        # drawn at the same size on matching sheets: the same scale (a crouched first frame would overshoot)
        for n, like in stand.get('same', {}).items():
            scale[n] = scale[like]
            print(f'  {n}: same scale as {like}, {scale[n]:.3f}')
        # a move that hands over to another (a get-up into the walk): its frame as tall as the other's frame
        for n, (fr, other, ofr) in stand.get('match', {}).items():
            scale[n] = scale[other] * meas[other][ofr - 1]['h'] / meas[n][fr - 1]['h']
            print(f'  {n}: frame {fr} as tall as {other} frame {ofr}, scale {scale[n]:.3f}')
        # drawn bigger or smaller than his other sheets, with no seated frame to measure: his head matched by eye
        for n, f in stand.get('times', {}).items():
            scale[n] *= f
            print(f'  {n}: scaled by {f}, {scale[n]:.3f}')

    # pass 2: build every source animation on the stage (cached for the sequences)
    staged = {}
    for e in index:
        n = e['name']
        anchors = {seq.get('anchor', 'body') for seq in seqs.SEQS.values() if any(s == n for s, _ in seq.get('src', []))}
        staged[n] = build_frames(e, meas[n], likes[n], scale[n], R, M, maskR, maskM,
                                 anchor='cell' if anchors == {'cell'} else 'body')
        locked = sum(1 for f in staged[n] if f['lock'])
        print(f'{e["n"]:3d} {n:24s} scale {scale[n]:.3f}  locked {locked}/{len(staged[n])}')

    # library: every source animation, as cut and stabilised
    lib = {}
    for e in index:
        info = crop_and_save([f['img'] for f in staged[e['name']]], os.path.join(OUT, 'library', e['folder']),
                             strip=os.path.join(OUT, 'library-strips', e['folder'] + '.png'))
        info.pop('top')
        info.update(frames=len(staged[e['name']]), broken=e['name'] in seqs.BROKEN)
        lib[e['folder']] = info

    # the app's animations
    anims = {}
    for name, seq in seqs.SEQS.items():
        frames, locks, edges, exact = [], [], [], []
        if seq.get('breathe'):
            frames = breathing(R, frames=seq['breathe'])
            locks = ['R'] + [None] * (len(frames) - 1)
            exact = [True] + [False] * (len(frames) - 1)
        target_h = None
        if seq.get('height'):
            ref_src, ref_cells = seq['height']
            target_h = float(np.median([np.ptp(np.nonzero(mask_win(staged[ref_src][c - 1]['img']))[0]) + 1
                                        for c in ref_cells if c <= len(staged[ref_src]) and meas[ref_src][c - 1] is not None]))
        for src, cells in seq.get('src', []):
            for c in cells:
                if c > len(staged[src]) or meas[src][c - 1] is None:
                    continue                                   # a cell with no cat in it (or past the end)
                fr = staged[src][c - 1]
                if target_h:
                    # one height for every frame of a cycle (paws on the ground, body on the axis)
                    m = meas[src][c - 1]
                    img = place_on_axis(m['im'], target_h / m['h'], m['bx'], m['bottom'], target_h=target_h)
                    frames.append(img)
                    locks.append(None)
                    exact.append(False)
                    continue
                if not seq.get('walls', True):
                    t = wall_top(fr['img'])
                    if t is not None:
                        edges.append(t)
                    img = remove_walls(fr['img'])
                else:
                    img = fr['img']
                frames.append(img)
                locks.append(fr['lock'])
                exact.append(bool(fr['lock'] == 'R' and fr.get('changed', 1) == 0 and not fr.get('held')))
        if edges:
            # the wall hid everything below its top edge: cut the frames there (the app clips there too)
            cut_y = int(round(float(np.median(edges))))
            for f in frames:
                f[cut_y:, :, 3] = 0
        # every animation starts and ends exactly on the resting pose when those frames are resting frames,
        # so hand-offs through rest are pixel-identical
        for i in (0, len(frames) - 1):
            if locks[i] == 'R':
                frames[i] = R.copy()
                exact[i] = True
            elif locks[i] == 'M':
                frames[i] = M.copy()
        info = crop_and_save(frames, os.path.join(OUT, 'frames', name), strip=os.path.join(OUT, 'strips', name + '.png'))
        top = info.pop('top')
        if edges:
            info['edge'] = (float(np.median(edges)) - top) / D      # the wall's top edge, display px from the canvas top
        info.update(frames=len(frames), fps=seq['fps'], face=seq.get('face', 'L'), lock=locks, exact=exact)
        # how each end meets the resting pose: 'R' = pixel-identical, otherwise the overlap with R
        ends = []
        for i in (0, len(frames) - 1):
            ends.append('R' if locks[i] == 'R' else round(iou(mask_win(frames[i]), maskR), 3))
        info['join'] = ends
        n = len(frames)
        for key in ('loop', 'hold', 'noflip'):
            if key in seq:
                v = seq[key]
                # positions past the end (cells skipped as empty) are pulled back to the last frame
                info[key] = [min(x, n) for x in v] if isinstance(v, list) and key == 'loop' else                     [x for x in v if x <= n] if key == 'noflip' else min(v, n)
        anims[name] = info

    manifest = {'sit': SIT // D, 'scale': D, 'anims': anims, 'library': lib}
    json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1, default=plain)
    # swap the finished output in, so the prototype never sees a half-built set
    old = OUT_FINAL + '.old'
    if os.path.isdir(old):
        shutil.rmtree(old)
    if os.path.isdir(OUT_FINAL):
        os.rename(OUT_FINAL, old)
    os.rename(OUT, OUT_FINAL)
    if os.path.isdir(old):
        shutil.rmtree(old)
    print(f'{len(anims)} app animations, {len(lib)} library animations')


if __name__ == '__main__':
    main()
