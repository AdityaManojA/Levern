"""The Mochi v2 animation list: one entry per block on the sprite sheets in design/New frames, in sheet order.

Each sheet is 'Mochi Cat Animation Sprite Sheet Collection<N>.png'. Blocks are read band by band, left to
right; block k on the sheets is ANIMS[k]. Add new sheets by appending their animations here, in order.
"""
SHEETS = 'Mochi Cat Animation Sprite Sheet Collection{}.png'
SHEET_COUNT = 6

ANIMS = [
    # sheet 1
    'idle-breathing', 'blink', 'ear-twitch', 'look-around',
    'seated-turn', 'stand-up', 'walk-cycle', 'boop',
    'big-yawn', 'head-bonk', 'celebrate', 'grumpy',
    'cursor-pounce', 'cursor-chase', 'head-bonk-cursor', 'sprint-skid',
    # sheet 2
    'tail-balance', 'belly-flop', 'tiny-sneeze', 'curious-sniff',
    'ignore-user', 'startled-jump', 'dramatic-cry', 'victory-dance',
    'suspicious-look', 'confused-spin', 'angry-stomp', 'notification-catch',
    'button-push', 'screen-wipe',
    # sheet 3
    'face-wash', 'tail-hypnosis', 'cursor-swipe', 'follow-finger',
    'sneaky-walk', 'moonwalk', 'trip-recover', 'edge-peek',
    'heart-eyes', 'suspicious-look-ext', 'confused-spin-2', 'notification-catch-ext',
    'button-push-ext', 'screen-wipe-ext', 'play-bow', 'roll',
    'sleep', 'stretch', 'groom', 'spot-something',
    # sheet 4
    'play-dead', 'shake-off', 'scared', 'happy-wiggle',
    'fall-asleep', 'wake-up', 'tail-puff', 'chasing-butterfly',
    'sitting-pretty', 'scratch', 'tail-chase', 'peek',
    'hide', 'jump-on-box', 'knock-over', 'play-with-yarn',
    'eat', 'drink', 'groom-ext', 'stretch-yawn',
    # sheet 5
    'climb-up', 'climb-down', 'sit-to-lie', 'lie-to-sit',
    'back-stretch', 'side-roll', 'happy-spin', 'sad',
    'angry', 'excited', 'surprised', 'relax',
    'nap', 'dream', 'play-pounce', 'play-flip',
    'look-back', 'tail-wrap', 'box-peek', 'window-watch',
    # sheet 6
    'push-object', 'pull-object', 'carry-object', 'drop-object',
    'play-with-ball', 'catch', 'miss-catch', 'hunt-stalk',
    'pounce', 'land', 'slip', 'recover',
    'shake-wet', 'dry-off', 'cold', 'hot',
    'play-in-leaves', 'play-in-water', 'peek-from-behind', 'wave',
]
assert len(ANIMS) == 110, len(ANIMS)
