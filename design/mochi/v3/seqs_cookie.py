"""Cookie's animations, under the same names as Mochi's (design/mochi/v3/seqs.py), so the app plays either cat
with the same code. Built from his own sheets (cells_cookie, cut by `python addcut.py cookie`).

Sets 57-84 (Cat-frame-repairs-2026-10-24, `n-` names) were drawn for the moves his sheets never had: the edge peek,
tail chase, naps, squishes, pull-to-refresh and more. Mochi's toasts, loading and long variants have no Cookie art;
the app plays his closest move for those, so nothing the app asks for is ever missing. Empty cells (a pose the cutter
could not separate) are skipped by the build.
"""
R = lambda a, b: list(range(a, b + 1))

SEQS = {
    # resting and idles
    'rest':          {'breathe': 12, 'fps': 5, 'loop': [1, 12]},
    'blink':         {'src': [('c-idle-blink', R(1, 6))], 'fps': 12},
    'ear-twitch':    {'src': [('c-ear-twitch', R(1, 12))], 'fps': 14},
    'look-around':   {'src': [('c-look-around', R(1, 12))], 'fps': 10},
    'look-scrub':    {'src': [('c-look-around', R(1, 4))], 'fps': 8},
    'yawn':          {'src': [('c-yawn', R(1, 7))], 'fps': 8},
    'face-wash':     {'src': [('n-face-wash', R(1, 6))], 'fps': 9},
    'groom':         {'src': [('c-groom-turn', R(1, 7))], 'fps': 8},
    'scratch':       {'src': [('c-scratch', R(1, 12))], 'fps': 12},
    'sneeze':        {'src': [('n-sneeze', R(1, 6))], 'fps': 10},
    'sniff':         {'src': [('x-sniff', R(1, 8))], 'fps': 9},
    'spot':          {'src': [('c-look-up-curious', R(1, 9))], 'fps': 9},
    'stretch':       {'src': [('r-stretch', R(1, 8))], 'fps': 8, 'face': 'R'},
    'back-stretch':  {'src': [('r-back-stretch', R(1, 8))], 'fps': 8, 'face': 'R'},
    # picked up: dangling at full length (his old stretch sheet has the long hanging pose)
    'dangle':        {'src': [('c-stretch', [2])], 'fps': 1},
    'tail-wrap':     {'src': [('c-tail-wag', R(1, 12))], 'fps': 12},
    'look-back':     {'src': [('c-look-back', R(1, 12))], 'fps': 11},
    'sitting-pretty': {'src': [('x-sit-pretty', R(1, 8))], 'fps': 9},
    'wave':          {'src': [('c-wave', R(1, 7))], 'fps': 9},
    # taps and pointer play
    'boop':          {'src': [('n-boop', R(1, 6))], 'fps': 12},
    'head-bonk':     {'src': [('n-head-bonk', R(1, 7))], 'fps': 11},
    # his old scared and surprised sheets are smudged (hunched, a blurred face, a second cat at the edge): neither is
    # used. Startled ducks flat and pops back up (the new squish); he has no 'scared' (the app leaves it out)
    'startled':      {'src': [('n-squish', [1, 2, 3, 4, 9, 10])], 'fps': 11},
    'heart-eyes':    {'src': [('n-heart-eyes', R(1, 6))], 'fps': 9, 'loop': [3, 5]},
    'stomp':         {'src': [('c-angry', R(1, 6))], 'fps': 10},
    'grumpy':        {'src': [('c-frustrated', R(1, 8))], 'fps': 10},
    'ignore':        {'src': [('c-turn-around', R(1, 5))], 'fps': 8, 'hold': 5},
    'cursor-swipe':  {'src': [('c-play-flip', R(1, 6))], 'fps': 10},
    'follow-finger': {'src': [('n-follow-finger', R(1, 6))], 'fps': 8},
    'pounce':        {'src': [('n-cursor-pounce', R(1, 7))], 'fps': 12, 'face': 'R'},
    'chase':         {'src': [('r-chase', R(1, 8))], 'fps': 12, 'face': 'R'},
    # app events
    'celebrate':     {'src': [('c-celebrate', R(1, 8))], 'fps': 11},
    'victory':       {'src': [('c-happy-hop', R(1, 8))], 'fps': 11},
    'happy-wiggle':  {'src': [('c-happy-excited', R(1, 12))], 'fps': 12},
    'excited':       {'src': [('c-excited', R(1, 6))], 'fps': 10},
    'surprised':     {'src': [('n-confused', [1, 2, 4, 5, 6])], 'fps': 10},
    'sad':           {'src': [('c-sad', R(1, 6))], 'fps': 7},
    'cry':           {'src': [('n-dramatic-cry', R(1, 6))], 'fps': 9},
    'suspicious':    {'src': [('n-suspicious-look', R(1, 6))], 'fps': 8},
    'confused':      {'src': [('n-confused', R(1, 6))], 'fps': 9},
    'notify':        {'src': [('n-notification-catch', R(1, 6))], 'fps': 10},
    'button':        {'src': [('n-button-push', R(1, 7))], 'fps': 10},
    'wipe':          {'src': [('n-screen-wipe', R(1, 10))], 'fps': 11},
    'eat':           {'src': [('c-eat', R(1, 8))], 'fps': 9},
    'happy-spin':    {'src': [('c-happy-spin', R(1, 7))], 'fps': 10},
    # moving about: side-on art faces right; the left version is mirrored at play time
    # redrawn: getting up turns him side-on (the left one is drawn facing left, so it is never mirrored)
    'get-up-right':  {'src': [('r-get-up-right', R(1, 4))], 'fps': 9, 'face': 'R'},
    'get-up-left':   {'src': [('r-get-up-left', R(1, 4))], 'fps': 9, 'face': 'L'},
    'walk':          {'src': [('r-walk', R(1, 8))], 'fps': 10, 'face': 'R', 'loop': [1, 8],
                      'height': ('r-walk', R(1, 8))},
    'sprint':        {'src': [('r-sprint', R(1, 8))], 'fps': 14, 'face': 'R', 'loop': [1, 8]},
    'sprint-stop':   {'src': [('c-skid-stop', R(1, 6))], 'fps': 11, 'face': 'R'},
    # sleeping
    'lie-down':      {'src': [('c-sit-to-lie-down', [1, 2, 3, 4, 5, 6, 7, 9])], 'fps': 7},
    'sleep':         {'src': [('c-sleep', R(10, 12))], 'fps': 2, 'loop': [1, 3]},
    'get-up':        {'src': [('c-lie-to-sit', [1, 4, 5, 6, 7])], 'fps': 7},
    # elsewhere in the app
    'edge-peek':     {'src': [('n-edge-peek', R(1, 5))], 'fps': 6, 'loop': [1, 5], 'walls': False},
    'box-peek':      {'src': [('c-box-peek', R(1, 6))], 'fps': 5, 'loop': [1, 6]},
    'tail-chase':    {'src': [('n-tail-chase', R(1, 6))], 'fps': 9},
    # Mochi's extra idles and taps, with Cookie's closest moves
    'seated-turn':   {'src': [('c-turn-around', R(1, 10))], 'fps': 9},
    'tail-balance':  {'src': [('c-stand-on-hind-legs', R(1, 8))], 'fps': 9},
    'belly-flop':    {'src': [('n-belly-flop', R(1, 8))], 'fps': 11},
    'curious-sniff': {'src': [('x-sniff', R(1, 8))], 'fps': 9},
    'startled-jump': {'src': [('r-startled-jump', R(1, 8))], 'fps': 11, 'face': 'R'},
    'angry-stomp':   {'src': [('c-angry', R(1, 6))], 'fps': 10},
    'play-bow':      {'src': [('c-play-bow', R(3, 7))], 'fps': 8},
    'roll':          {'src': [('c-play-flip', R(1, 6))], 'fps': 9},
    'shake-off':     {'src': [('c-shake', R(1, 7))], 'fps': 11},
    'tail-puff':     {'src': [('c-frustrated', R(1, 8))], 'fps': 10},
    'chasing-butterfly': {'src': [('x-catch', R(1, 8))], 'fps': 10},
    'peek':          {'src': [('x-peek', R(1, 8))], 'fps': 7},
    'knock-over':    {'src': [('c-knock-over-object', R(1, 6))], 'fps': 8},
    'play-with-yarn': {'src': [('x-play-with-ball', R(1, 8))], 'fps': 10, 'face': 'R'},
    'drink':         {'src': [('c-drink', R(1, 8))], 'fps': 9},
    'side-roll':     {'src': [('c-relax', R(1, 6))], 'fps': 8},
    'relax':         {'src': [('c-relax', R(1, 6))], 'fps': 7},
    'play-pounce':   {'src': [('x-play-pounce', R(1, 8))], 'fps': 12, 'face': 'R'},
    'play-flip':     {'src': [('c-play-flip', R(1, 6))], 'fps': 10},
    'window-watch':  {'src': [('n-window-watch', R(1, 6))], 'fps': 6, 'loop': [1, 6]},
    'dry-off':       {'src': [('c-shake', R(1, 7))], 'fps': 11},
    'play-in-leaves': {'src': [('c-happy-spin', R(1, 7))], 'fps': 10},
    'play-in-water': {'src': [('c-shake', R(1, 7))], 'fps': 11},
    # sets 57-84: the moves only Mochi had (naps, squishes, pull-to-refresh)
    'melt':          {'src': [('n-melt', R(1, 10))], 'fps': 7, 'loop': [9, 10]},
    'melt-up':       {'src': [('n-melt-up', R(1, 5))], 'fps': 9},
    'squish':        {'src': [('n-squish', R(1, 10))], 'fps': 11},
    'loaf':          {'src': [('n-loaf', R(1, 12))], 'fps': 7},
    'sulk':          {'src': [('n-sulk', R(1, 6))], 'fps': 6, 'hold': 6},
    'huff':          {'src': [('n-huff', R(1, 10))], 'fps': 10},
    'cheer':         {'src': [('n-cheer', R(1, 10))], 'fps': 11},
    'tail-sway':     {'src': [('n-tail-sway', R(1, 6))], 'fps': 6, 'loop': [1, 6]},
    'pull-stretch':  {'src': [('n-pull-stretch', R(1, 6))], 'fps': 10},
    'pull-hang':     {'src': [('n-pull-hang', R(1, 2))], 'fps': 4, 'loop': [1, 2]},
    'pull-spin':     {'src': [('n-pull-snap-spin', R(1, 8))], 'fps': 14},
    # landing after he's thrown: flat on the floor, pops up, sits
    'land':          {'src': [('n-squish', [5, 6, 7, 9, 10])], 'fps': 9},
}

# the redrawn side-on moves (Cookie-replacement-frames) take their size from his standing height in the redrawn
# get-up, whose first frame is his seated pose
STAND = {
    # the redrawn side-on sheets are drawn at the size of the Cat-frame-repairs sheets, whose seated frames match
    # his resting pose (x-catch starts seated): the same scale
    'same': {'r-walk': 'x-catch', 'r-sprint': 'x-catch', 'r-chase': 'x-catch', 'r-startled-jump': 'x-catch', 'r-stretch': 'x-catch', 'r-back-stretch': 'x-catch'},
    # getting up hands over to the walk: its last frame (standing) as tall as the walk's first
    'match': {'r-get-up-right': (4, 'r-walk', 1), 'r-get-up-left': (4, 'r-walk', 1)},
    # sets 57-84 drawn at their own sizes: the edge peek and the hang close up, the snap spin far off
    # and moves whose seated start or end came out taller than his resting pose (a visible jump when they begin or
    # finish): the loaf, drinking, the grumpy tail puff and the excited bounce
    'times': {'n-edge-peek': 0.62, 'n-pull-hang': 0.66, 'n-pull-snap-spin': 1.2,
              'c-drink': 0.85, 'c-frustrated': 0.87, 'c-excited': 0.9,
              # matched by eye against his resting pose (head size and body together; 25 Oct): the redrawn side-on
              # moves drew him small (his head about 0.7-0.9 of his resting head) ...
              'r-walk': 1.35, 'r-sprint': 1.3, 'r-chase': 1.3, 'r-startled-jump': 1.25, 'r-stretch': 1.2,
              'r-back-stretch': 1.2, 'r-get-up-right': 1.15, 'r-get-up-left': 1.15,
              'x-catch': 1.1, 'x-sniff': 1.12, 'x-peek': 1.2, 'x-play-pounce': 1.2, 'x-play-with-ball': 1.2,
              # ... and sets 57-84 draw him with a bigger head (about 1.3x) at the same seated height: halfway
              **{f'n-{k}': 0.88 for k in ('sneeze', 'face-wash', 'boop', 'head-bonk', 'heart-eyes', 'dramatic-cry',
                                          'suspicious-look', 'confused', 'notification-catch', 'button-push',
                                          'screen-wipe', 'squish', 'melt', 'melt-up', 'sulk', 'huff', 'cheer',
                                          'tail-sway', 'tail-chase', 'follow-finger', 'window-watch', 'belly-flop')},
              'n-loaf': 0.8},
}

BROKEN = set()
