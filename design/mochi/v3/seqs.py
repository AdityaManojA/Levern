"""The animations the app plays, assembled from the cut cells: which source cells, in which order.

Each entry: src = [(source animation, [cell numbers]), ...] played in that order
  (or breathe = N: N frames of breathing drawn from the canonical resting pose itself).
  fps     playback speed
  loop    [first, last] positions (1-based, in the assembled list) that repeat while the state lasts
  hold    one position held while the state lasts (a sulk, a long press)
  face    which way the side-on art faces: 'R' (walks, runs, pounces) or 'L' (seated reactions, like the
          resting pose). The prototype mirrors 'R' art when he moves left; resting-pose frames are never
          mirrored, so every hand-off through rest is identical.
  noflip  positions (1-based) never mirrored even when he moves left: sitting frames that end an action,
          so his tail never swaps sides on the hand-off back to rest
  height  scale every frame to this reference height instead of the animation's scale (walk cycles,
          where generated frames pulse in size): ('source animation', [cells]) whose median height to match
Cell numbers come from the review sheets (reading order on the sheet, row 1 then row 2).
"""

SEQS = {
    # resting and idles (all start and end on the resting pose)
    # the resting loop is drawn from the canonical pose (breathe: number of frames), not from the sheet
    'rest':          {'breathe': 12, 'fps': 5, 'loop': [1, 12]},
    'blink':         {'src': [('blink', [1, 2, 3, 4, 5, 6])], 'fps': 14},
    'ear-twitch':    {'src': [('ear-twitch', [1, 2, 3, 4, 5, 6])], 'fps': 12},
    'look-around':   {'src': [('look-around', [6, 7, 8, 9, 10])], 'fps': 7},
    'yawn':          {'src': [('big-yawn', [1, 2, 3, 4, 5, 6, 7])], 'fps': 8},
    'face-wash':     {'src': [('face-wash', [1, 2, 3, 4, 5, 6])], 'fps': 9},
    'groom':         {'src': [('groom', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'scratch':       {'src': [('scratch', [1, 2, 3, 4, 5, 6])], 'fps': 10},
    'sneeze':        {'src': [('tiny-sneeze', [7, 8, 9, 10, 11, 12])], 'fps': 10},
    'sniff':         {'src': [('curious-sniff', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'spot':          {'src': [('spot-something', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'stretch':       {'src': [('stretch', [1, 2, 3, 4, 5, 6])], 'fps': 7},
    'back-stretch':  {'src': [('back-stretch', [1, 2, 3, 4, 5, 6])], 'fps': 7},
    'tail-wrap':     {'src': [('tail-wrap', [1, 2, 3, 4, 5, 6])], 'fps': 7},
    'look-back':     {'src': [('look-back', [1, 2, 3, 4, 5, 6])], 'fps': 7},
    'sitting-pretty': {'src': [('sitting-pretty', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'wave':          {'src': [('wave', [1, 2, 3, 4, 5, 6])], 'fps': 9},
    # taps and pointer play
    'boop':          {'src': [('boop', [1, 2, 3, 4, 5, 6])], 'fps': 12},
    'head-bonk':     {'src': [('head-bonk', [1, 2, 3, 4, 5, 6, 7])], 'fps': 11},
    'startled':      {'src': [('startled-jump', [1, 2, 3, 4, 5, 6])], 'fps': 11},
    'heart-eyes':    {'src': [('heart-eyes', [1, 2, 3, 4, 5, 6])], 'fps': 9, 'loop': [3, 5]},
    'stomp':         {'src': [('angry-stomp', [1, 2, 3, 4, 5, 6])], 'fps': 11},
    'grumpy':        {'src': [('grumpy', [1, 2, 3, 4, 5, 6, 7])], 'fps': 10},
    'ignore':        {'src': [('ignore-user', [1, 2, 3, 4, 5])], 'fps': 8, 'hold': 5},
    'cursor-swipe':  {'src': [('cursor-swipe', [1, 2, 3, 4, 5, 6])], 'fps': 11},
    'follow-finger': {'src': [('follow-finger', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'look-scrub':    {'src': [('look-around', [1, 2, 3, 4])], 'fps': 8},
    'pounce':        {'src': [('cursor-pounce', [1, 2, 3, 4, 5, 11, 12])], 'fps': 12, 'face': 'R', 'noflip': [7]},
    'chase':         {'src': [('cursor-chase', range(1, 13))], 'fps': 12, 'face': 'R'},
    # app events
    'celebrate':     {'src': [('celebrate', [1, 2, 3, 4, 5, 6, 7])], 'fps': 12},
    'victory':       {'src': [('victory-dance', [1, 2, 3, 4, 5, 6])], 'fps': 10},
    'happy-wiggle':  {'src': [('happy-wiggle', [1, 2, 3, 4, 5, 6])], 'fps': 9},
    'excited':       {'src': [('excited', [1, 2, 3, 4, 5, 6])], 'fps': 10},
    'surprised':     {'src': [('surprised', [1, 2, 3, 4, 5, 6])], 'fps': 10},
    'sad':           {'src': [('sad', [1, 2, 3, 4, 5, 6])], 'fps': 7},
    'cry':           {'src': [('dramatic-cry', [1, 2, 3, 4, 5, 6])], 'fps': 9},
    'suspicious':    {'src': [('suspicious-look', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'confused':      {'src': [('confused-spin', [1, 2, 3, 4, 5, 6])], 'fps': 9},
    'notify':        {'src': [('notification-catch', [1, 2, 3, 4, 5, 6])], 'fps': 10},
    'button':        {'src': [('button-push', [1, 2, 3, 4, 5, 6, 7])], 'fps': 10},
    'wipe':          {'src': [('screen-wipe', range(1, 11))], 'fps': 11},
    'eat':           {'src': [('eat', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    'happy-spin':    {'src': [('happy-spin', [1, 2, 3, 4, 5, 6])], 'fps': 11},
    # moving about: getting up turns him side-on facing right; the left version is mirrored at play time
    'get-up-right':  {'src': [('seated-turn', [1, 2, 3, 4, 5]), ('stand-up', [8, 9, 10, 11, 12])], 'fps': 11, 'face': 'R'},
    'get-up-left':   {'src': [('stand-up', [8, 9, 10, 11, 12])], 'fps': 11, 'face': 'R'},
    # redrawn walk (Mochi-walk-original-character-v2), at his standing height
    'walk':          {'src': [('mr-walk', range(1, 13))], 'fps': 10, 'face': 'R', 'loop': [1, 12],
                      'height': ('stand-up', [9, 10, 11, 12])},
    'sprint':        {'src': [('sprint-skid', [1, 2, 3, 4, 5, 6])], 'fps': 14, 'face': 'R', 'loop': [1, 6]},
    'sprint-stop':   {'src': [('sprint-skid', [10, 11, 12, 13])], 'fps': 11, 'face': 'R', 'noflip': [4]},
    # sleeping: lie down, sleep (loop), get up
    'lie-down':      {'src': [('sit-to-lie', [1, 2, 3, 4, 5, 6])], 'fps': 7},
    'sleep':         {'src': [('nap', [3, 4, 5])], 'fps': 2, 'loop': [2, 3]},
    'get-up':        {'src': [('lie-to-sit', [1, 2, 3, 4, 5, 6])], 'fps': 8},
    # elsewhere in the app
    'edge-peek':     {'src': [('edge-peek', [1, 2, 3, 4, 5])], 'fps': 6, 'loop': [1, 5], 'walls': False},
    'box-peek':      {'src': [('box-peek', [1, 2, 3, 4, 5, 6])], 'fps': 5, 'loop': [1, 6]},
    'tail-chase':    {'src': [('tail-chase', [2, 3, 4, 5])], 'fps': 9, 'loop': [1, 4]},
    # more idles and taps from the collections (played whole)
    'seated-turn':   {'src': [('seated-turn', range(1, 11))], 'fps': 9},
    'tail-balance':  {'src': [('tail-balance', range(1, 13))], 'fps': 10},
    'belly-flop':    {'src': [('belly-flop', range(1, 13))], 'fps': 11},
    'curious-sniff': {'src': [('curious-sniff', range(1, 13))], 'fps': 10},
    'startled-jump': {'src': [('startled-jump', range(1, 13))], 'fps': 12},
    'angry-stomp':   {'src': [('angry-stomp', range(1, 13))], 'fps': 11},
    'play-bow':      {'src': [('play-bow', range(1, 7))], 'fps': 8},
    'roll':          {'src': [('roll', range(1, 7))], 'fps': 8},
    'shake-off':     {'src': [('shake-off', range(1, 13))], 'fps': 12},
    'scared':        {'src': [('scared', range(1, 13))], 'fps': 11},
    'tail-puff':     {'src': [('tail-puff', range(1, 7))], 'fps': 9},
    'chasing-butterfly': {'src': [('chasing-butterfly', range(1, 8))], 'fps': 9},
    'peek':          {'src': [('peek', range(1, 8))], 'fps': 7},
    'knock-over':    {'src': [('mr-knock-over', range(1, 7))], 'fps': 8},           # redrawn (Cat-frame-repairs)
    'play-with-yarn': {'src': [('mr-play-with-yarn', range(1, 7))], 'fps': 9},     # redrawn (Cat-frame-repairs)
    'drink':         {'src': [('drink', range(1, 7))], 'fps': 8},
    'side-roll':     {'src': [('side-roll', range(1, 7))], 'fps': 8},
    'relax':         {'src': [('relax', range(1, 7))], 'fps': 7},
    'play-pounce':   {'src': [('play-pounce', range(1, 7))], 'fps': 10},
    'play-flip':     {'src': [('play-flip', range(1, 7))], 'fps': 9},
    'window-watch':  {'src': [('window-watch', range(1, 7))], 'fps': 6},
    'dry-off':       {'src': [('dry-off', range(1, 7))], 'fps': 9},
    'play-in-leaves': {'src': [('play-in-leaves', range(1, 7))], 'fps': 9},
    'play-in-water': {'src': [('play-in-water', range(1, 7))], 'fps': 9},
    # new, from the additional sheets
    'melt':          {'src': [('a1-sleep-mode-melt', range(1, 11))], 'fps': 7, 'loop': [9, 10]},
    'melt-up':       {'src': [('a1-double-tap-squish', range(6, 11))], 'fps': 9},
    'squish':        {'src': [('a1-double-tap-squish', range(1, 11))], 'fps': 11},
    'boop-heart':    {'src': [('a1-single-tap-boop', range(1, 11))], 'fps': 11},
    'scroll-look':   {'src': [('a1-track-cursor-scroll', range(1, 11))], 'fps': 8},
    'cheer':         {'src': [('a1-success-celebrate', range(1, 11))], 'fps': 11},
    'huff':          {'src': [('a1-error-grumpy', range(1, 11))], 'fps': 10},
    'tail-sway':     {'src': [('a2-breathing-tail-sway', range(1, 7))], 'fps': 6},
    'sulk':          {'src': [('a2-sulk', range(1, 7))], 'fps': 6, 'hold': 6},
    'corner-idle':   {'src': [('a2-corner-helper-idle', range(1, 5))], 'fps': 5},
    'toast-cheer':   {'src': [('a2-toast-celebrate', range(1, 6))], 'fps': 10},
    'toast-grumpy':  {'src': [('a2-toast-grumpy', range(1, 7))], 'fps': 8},
    'pull-stretch':  {'src': [('a2-pull-refresh-stretch', range(1, 7))], 'fps': 10},
    'pull-hang':     {'src': [('a2-pull-refresh-hang', range(1, 3))], 'fps': 4, 'loop': [1, 2]},
    'pull-spin':     {'src': [('a2-pull-refresh-snap-spin', range(1, 9))], 'fps': 14},
    'loading':       {'src': [('a2-loading-chase-dot', range(1, 9))], 'fps': 10, 'loop': [1, 8]},
    'loaf':          {'src': [('a3-loaf', range(1, 13))], 'fps': 7},
    'yawn-big':      {'src': [('a3-big-yawn', range(1, 13))], 'fps': 9},
    'cry-big':       {'src': [('a3-dramatic-cry', range(1, 13))], 'fps': 9},
    'stomp-big':     {'src': [('a3-angry-stomp', range(1, 13))], 'fps': 11},
    'suspicious-long': {'src': [('a3-suspicious-look', range(1, 13))], 'fps': 8},
    'button-big':    {'src': [('a3-button-push', range(1, 13))], 'fps': 10},
    'wipe-big':      {'src': [('a3-screen-wipe', range(1, 16))], 'fps': 11},
}

# source animations whose art does not follow its own grid (cats overlapping several cells, props cut):
# kept in the library for reference, never played by the app
BROKEN = {'fall-asleep', 'knock-over', 'play-with-yarn', 'pull-object', 'hunt-stalk', 'peek', 'peek-from-behind'}
