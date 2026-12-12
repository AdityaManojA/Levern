# TaskFlow — Design Brief (v1, light mode)

Figma: https://www.figma.com/design/bnt8lsuv1xdCg4xHFitxvZ (page "Light · Mobile")

## Style
- **Look:** soft neo-brutalism. Thick 2.5px ink outlines, rounded 18px cards, flat pastel fills, no hard shadows. Calm, cream background.
- **References:** `references/2.jpg` (layout, pastel stat cards, weekly bars) and `references/3.jpg` (quest cards, bold outlines, subtasks).
- **Mobile first.** Desktop/web layouts come after mobile is signed off.

## Colour
| Role | Hex |
|---|---|
| Cream (background) | #FFF8EE |
| Ink (outlines, text) | #1E1B18 |
| Card | #FFFFFF |
| Muted text | #7A7068 |
| Mint (done, growth) | #A8D8B9 |
| Coral (streak) | #F4A59A |
| Lavender (mascot, stats) | #C9B8E8 |
| Butter (EXP, coins, nav) | #FFD66B |
| Sky (today, timetable) | #A9D6F0 |

**Priority tiers (six, large pastel cards, one hue per step):**

| Tier | Name | Hex | Meaning |
|---|---|---|---|
| P1 | Critical | #F4918A | due today, blocking |
| P2 | High | #F9B77E | due in 1–2 days |
| P3 | Medium | #FFE08A | planned this week |
| P4 | Normal | #B9E7CC | default for new tasks |
| P5 | Low | #A9D6F0 | nice to do |
| P6 | Someday | #D4C4F2 | ideas, no deadline |

Rose #F7B5C2 from v1 is retired. Lilac #D4C4F2 sits close to the mascot card's lavender, so keep the mascot card on #C9B8E8 and never put a priority card next to it.

## Pages (proposed)
1. Dashboard — total tasks done, streak, today 3/5, EXP, monthly goal, weekly chart, mascot
2. Quests — Today / This week / Questlines, priority cards, drag to reorder
3. Quest detail — subtasks, priority per subtask, due date, notes
4. Questline — grouped quests with progress coin
5. Add task — text entry plus voice (TTS) input
6. Timetable — day timings for students
7. Calendar — week / month
8. Focus timer
9. Stats & history
10. Connections — Google Calendar, Apple Calendar / Reminders
11. Settings — sound on/off, volume, mascot, theme
12. Onboarding and empty states

## Interactive prototype
`design/prototype/index.html`. Serve the `design` folder (`python -m http.server 5173 --directory design`) and open `/prototype/`. It has working navigation, drag-to-reprioritise, the voice-add sheet, live Customise settings, all three sounds, and Mochi's full behaviour. Mochi's art lives in `design/prototype/mochi.js`; exported SVGs are in `design/mochi/`.

## Navigation (Figma page "Components" → "Bottom nav")
- Four tabs (Home, Quests, Plan, Customise) and a raised + button in the centre that adds a quest from anywhere.
- 16 variants: Active tab × Style (Float pill / Dock full-width) × Labels (On / Off). Bar colour is a fill override.
- In Customise: bar style, labels, tab click sound, bar colour, and tab order (the + always stays in the middle).

## Customise page
Navigation (above) · Priorities (rename all six tiers; colours stay fixed) · Mochi (roam on/off, walk speed — Slow by default, with the walk cycle played in step with his speed, sounds, patience) · Goals and sound (daily target, volume, preview sounds, theme).

## Mochi v2 (source of truth: `design/New frames/`)
Character sheet: `mochi original design.png`. Animation art: the six sheets `Mochi Cat Animation Sprite Sheet Collection1–6.png`, 110 animations in blocks of 5–14 cells, each cell with a green ground line and a dashed centre line. Mochi v1 (earlier sheets, cutters, frames) is archived in `design/mochi/v1-archive/` and nothing uses it.

**Pipeline** (`design/mochi/v2/`, run in order after adding or changing a sheet):
1. `cut.py`: finds every block and cell (header bars, then ground lines, then the dashed centre lines, which give the true cell count even where the art hides a separator) and cuts each cell to a transparent image: paper, separators, shadows and guides removed; props, walls and effects kept; cursor icons removed; each shape belongs to the cell that holds most of it. New sheets: add their animation names to `anims.py`.
2. `build.py`: turns cells into finished frames.
   - One canonical resting pose **R**: the most typical Idle Breathing frame.
   - One size: each animation is scaled so its resting frames are exactly R's height (64px in the app). The walk cycle is scaled frame by frame to the standing height, because generated walk frames pulse up to 10%.
   - One axis and one ground: every frame is placed at sub-pixel precision with the centre line of his body on the axis and his paws on the ground line. Jumps keep their height.
   - Locking: a frame that is the same drawing as R, merely redrawn, takes R's own pixels everywhere except where it really changes (eyes, ears, mouth, effects). Same drawing means the outline agrees within 1.25px outside the changed parts; anything else is a different drawing and plays as drawn, because grafting two drawings makes doubled ears. Consecutive near-identical frames are locked to each other the same way, so holds never boil.
   - Hand-offs: an animation whose first or last frame is the same drawing as R starts or ends on R exactly (pixel-identical). The others blend in and out with a 110ms crossfade.
   - Breathing is drawn from R itself (chest and head rise 1.6%, paws planted, 12 frames). The generated breathing frames were only redraw wobble.
   - Output: `out/strips/<anim>.png` (one strip per app animation, played by moving the strip, so nothing loads mid-animation), `out/frames/`, `out/library/` (all 110 source animations), and `prototype/mochi-v2.js` (the manifest).
3. `check.py`: must-pass checks, exits non-zero on failure: axis, ground, resting size, resting identity, walk height, symmetric canvases, strip sizes, leftover guide pixels.
4. `prototype/mochi-lab.html`: every animation playing at 2x on its axis and ground line, with the resting pose behind it, mirroring, speed and frame step; also browses all 110 source animations.

**Hand-off quality, measured.** Blink and Ear Twitch start and end on R exactly, pixel-identical. Most other animations start from a slightly different drawing of the sitting cat: 0.78–0.92 overlap with R, and an outline 2–3px away along long stretches. That is too far to lock without grafting two drawings into one, so they blend in and out with the crossfade. Position, ground and size stay exact through every hand-off; only the drawing changes. Art whose first and last frames repeat the resting pose exactly will lock automatically.

**Figma:**
- Components → **Mochi v2**: 12 pose variants on one baseline (rest, walk, box, sleep, side, boop, celebrate, grumpy, heart, peek, wave, blink). Every Mochi on the screens, onboarding and tour now uses it.
- Page **Mochi v2 · animations**: all 54 app animations as filmstrips, with when each plays and how it meets the resting pose, plus all 110 source animations (library-only ones are marked).
- The old page is renamed **Mochi v1 · animations (archived)**.

`seqs.py` lists the ~55 animations the app plays, assembled from source cells. It also records three things: generated blocks that restart halfway, which are trimmed; blocks drawn as two takes, where the cleaner one is chosen; and `BROKEN` source animations whose art ignores its own grid (Fall Asleep, Knock Over, Play with Yarn, Pull Object, Hunt Stalk, Peek, Peek from Behind), which stay library-only.

**Engine** (`prototype/mochi-engine.js`). Rules, each fixing an old bug:
- He is placed by his body: every canvas has his body centre at `ax` and his paws at `gy`.
- Image and position change in one step.
- No CSS animation or transition ever touches his art; a self-check at start reports it.
- Mirroring is around his body, and resting or sitting-end frames are never mirrored, so his tail never swaps sides.
- Idles start on the first breathing frame.
- Animations missing from the manifest are refused.

He lives just under the nav bar's layer, so he walks behind the raised + button.

| Situation | Animation |
|---|---|
| Resting | breathing loop; blink every 3–6 s; random idles (ear twitch, look around, yawn, sneeze, sniff, face wash, groom, scratch, spot, stretch, back stretch, tail wrap, look back, sitting pretty), favouring ones that start and end on R |
| Roaming | get up (seated turn to the right, or straight up to the left), walk (in step with Walk speed), sit back down by playing the get-up backwards; about 1 in 7 long walks are zoomies (sprint, skid, sit) |
| Tap / head tap / double tap | boop / head bonk ("ow!") / startled |
| Long press | heart eyes, purring, held until you let go |
| Patience | one tap before the limit: stomp "hey!"; at the limit: grumpy "stop it…"; past it: grumpy, then turns his back (ignore) for 4.5 s, then "…fine." |
| Pointer | watches it (look around frames, one step at a time); wiggle it: chase; rest it low beside him: pounce |
| Sleep | lie down, sleep loop (zzz), get up; after 25 s idle (9 s on Plan) |
| App events | quest done: celebrate · questline done: victory dance · daily target: button push · last quest done: screen wipe · un-tick: suspicious · new quest: notification catch · P1 open: surprised, then grumpy · dragging a quest or the mic: spot · settings reset: dramatic cry · closing the add sheet: look back "pfft" |
| Add sheet open | peeks over its top edge (edge peek, wall removed, clipped at the edge), rising up and ducking back down |
| Elsewhere | loading: tail chase · empty list: box peek · toasts: celebrate / grumpy · pull to refresh: stretch as you pull, happy spin on release |

## Onboarding (Figma page "Onboarding")
1. Welcome: Mochi, "Welcome to TaskFlow" ("a calm to-do list that feels like a game"), Get started
2. What's a quest?: a quest is simply a task. Three example quests, what a questline is ("Exam week" = 5 quests), and what the P1–P6 colours mean
3. About you: Student / Work / Personal (Student adds the Plan page)
4. Daily target: stepper (default 5) with example tasks, presets 3/5/7/10, plain-English streak card and EXP card ("3 of 5 done = 12 EXP · all 5 done = 30 EXP")
5. Make it yours: Google Calendar, Apple Calendar, Apple Reminders, sounds on/off, voice input on/off
6. Tour prompt: Mochi asks "Want a quick tour?" → Show me around / Skip tour

**Copy rule:** every game word gets a plain meaning the first time it appears: quest = task, questline = a group of tasks for one goal, streak = days in a row you hit your target, EXP = points.

## Tour (Figma page "Tour")
Each step is the real screen, duplicated, with a dimmed overlay, a butter-yellow spotlight ring around the highlighted element, and a tooltip card with step dots, "Skip tour" and "Next".

| Step | Screen | Highlights | Message |
|---|---|---|---|
| 1 | Dashboard | Stat cards | Your numbers at a glance |
| 2 | Quests | All six priority cards + colour legend | Six priority colours: warmer means sooner, drag to change |
| 3 | Add task | Voice area + detected keywords | Just say it |
| 4 | Quest detail | Subtasks | Break it down, each subtask has its own priority |
| 5 | Quests | Questline card | Finish a questline for the coin chime and bonus EXP |
| 6 | Timetable | Class grid | Drop a quest into a free gap |
| 7 | Dashboard | Bottom nav and + button | Get around |
| 8 | Customise | Navigation card | Make it yours |
| 9 | Dashboard | Mochi on the nav (round spotlight, pulse rings, "tap!" badge) | Meet Mochi. There is no Next button: the tour ends when the user taps the cat, which plays the mascot sound |

## Rules to build
- **Streak:** a day counts when at least the daily target (default 5) is completed. Missing a day resets it.
- **Daily tasks over a month:** 5 tasks per day tracked as a 30-day goal; "22 of 30 days kept" on the dashboard is the example.
- **EXP:** per day, `EXP = 20 × (tasks done ÷ total tasks that day)`, plus a 10 EXP bonus when all are done. Example: 3 of 5 = 12 EXP.
- **Questline complete:** coin chime plays, mascot does a celebration pose.

## Mascot (Mochi, black blob cat)
- Poses: sitting, sleeping, lying flat, peeking, in a box, with butterfly, with moon.
- **Click reaction:** tap → mascot pop sound + squish, then a random pose.
- **Idle:** every 20–60 s, random animation (blink, tail flick, yawn, look around).
- **Per page:** sleepy on Stats, peeking on Quests, in a box on empty states, celebrating on Questline complete.

## Sounds (in `design/sounds/`)
Approved set:
- `key_click_brown.wav` — task toggle. The user's own recording (`inbounds/keyclick.mp3`), converted to mono WAV.
- `mascot_pop.wav` — mascot tap. A tiny 0.2 s cat "mrp", played quieter than the other sounds (30% peak).
- `coin_questline_complete.wav` — two-note bell on questline complete.
- The mascot and coin sounds come from `design/sounds/make_sounds.py`. The script no longer touches the key click.

## Features to design for (not yet visual)
- **Quick entry by voice:** TTS-style speech to text adds a task directly.
- **Keyword sorting (Python):** pull keywords from the task text ("exam" → Medium, "due tomorrow" → High) and sort automatically. Suggested by the backend, user can override.
- **Subtasks:** unlimited, each with its own priority.
- **Adjustable task count:** daily target can be set from 1 to 10.
- **Drag-and-drop cards:** reorder quests, move between priority groups, and drag a card onto a questline.
- **Timetables:** day timings for students, with classes shown as blocks in the day view.
- **Connections:** Google Calendar and Apple Calendar/Reminders sync (OAuth). Connect screen is on the Connections page.

## Next steps
1. Confirm palette and mascot direction (review `design/palette.html`).
2. Design the Quest detail, Add task (voice), and Timetable frames.
3. Build the mascot poses as separate vectors.
4. Once light mode is signed off, create the dark-mode variables and a second page.
