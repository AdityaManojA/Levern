CLARITY UPGRADE - MOCHI / COOKIE

RECOMMENDED FOR THE APP
Use app-2x for the existing idle, reactive and click animations. These transparent
PNGs are exactly twice the original width and height. Keep the on-screen display
size and animation timing unchanged. For atlas/strip slicing, multiply source
pixel coordinates and source frame sizes by 2. Individual images can be displayed
at the previous CSS size. These files have not been wired into TaskFlow's runtime.

MASTERS
masters-4x contains the same asset inventory at exactly four times the original
width and height, including full 6144x4096 reference atlases. Use the smaller
app-2x assets for normal UI rendering to reduce decoded image memory.
For masters, source coordinates and frame dimensions scale by 4.

WHAT WAS DONE
Each of the 13 available transparent source atlases was restored once using the
local Real-ESRGAN realesr-animevideov3 x4 model. Every original crop was then
re-extracted at the exact scaled coordinates; individual frames were not redrawn
independently. The 2x versions were downsampled from the 4x masters with Lanczos.
Fully transparent RGB pixels were normalized without changing their opacity.
The result has cleaner outlines and small details while retaining frame order,
pose placement, effects, props and transparency. Neural restoration may still
infer small details; it cannot reconstruct information absent from the source.

VALIDATION
All 13 source sheets completed without processing errors. Every crop's original
dimensions were checked before scaling. The restored opacity masks were compared
with the source at source resolution; average differences stayed below 1/255.
The asset manifest records dimensions and opacity checks. Representative sprites
were compared at UI size on light and dark backgrounds. Full playback inside the
TaskFlow app has not been tested, so animation timing/flicker is not certified.

SOURCE LIMITATIONS STILL APPLY
Cookie sets 57-84 are missing from the supplied originals. Existing grouped
cutouts remain grouped. The candidate individual sprite labels, unequal canvas
sizes, inconsistent source frame counts and tiny-frame limitations remain as
documented in the previous extraction README. These are enhanced images, not a
new rig or a complete animation-timing specification.

FILES
asset-manifest.json: exact source, 4x and 2x image dimensions.
validation.json: output counts and opacity comparison summary.
original-crop-manifest.csv: original coordinates (multiply as described above).
Clarity-comparison.png: visual comparison; its solid backgrounds are preview only.

COUNTS
Cookie: 481 master PNGs and 477 app PNGs.
Mochi: 1294 master PNGs and 1285 app PNGs.
Full atlases are included only in masters-4x; previews are not animation assets.

METHOD REFERENCES
https://github.com/xinntao/Real-ESRGAN
https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan
Local ncnn executable: official 20220424 Windows distribution; animation model
realesr-animevideov3, scale 4, tile 64. Failed batch experiments and generative
redraw tests were excluded from the deliverables.
