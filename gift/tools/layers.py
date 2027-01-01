"""Cuts animation layers out of the approved frames. Usage: layers.py <pack folder> <output folder>

Everything visible at rest is a pixel of the approved art. Only what the frames hide is filled in,
from neighbouring pixels: plastic under the ribbon and lid, lid under the bow, shadow under the trunk.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SRC, OUT = sys.argv[1:3]
load = lambda n: np.asarray(Image.open(f'{SRC}/art/{n}.png').convert('RGB')).astype(np.float32) / 255
Y, X = np.mgrid[0:1254, 0:1254].astype(np.float32)
smooth = lambda a, b, x: (lambda u: u * u * (3 - 2 * u))(np.clip((x - a) / (b - a), 0, 1))

def box(a, r):
    """Box blur for float planes."""
    for axis in (0, 1):
        pad = [(0, 0), (0, 0)]; pad[axis] = (r + 1, r)
        c = np.cumsum(np.pad(a, pad, mode='edge').astype(np.float64), axis)
        n = a.shape[axis]; a = (np.take(c, np.arange(2 * r + 1, n + 2 * r + 1), axis) - np.take(c, np.arange(n), axis)) / (2 * r + 1)
    return a.astype(np.float32)

def poly(points, feather=1.0):
    im = Image.new('L', (2508, 2508)); ImageDraw.Draw(im).polygon([(x * 2, y * 2) for x, y in points], fill=255)
    return np.asarray(im.resize((1254, 1254), Image.LANCZOS).filter(ImageFilter.GaussianBlur(feather))).astype(np.float32) / 255

def background(img, keep):
    """Paper colour, fitted as a soft gradient to the areas where nothing is drawn."""
    A = np.stack([np.ones_like(X), X / 1254, Y / 1254, (X / 1254) ** 2, (Y / 1254) ** 2, X * Y / 1254 ** 2], -1)
    return np.stack([A @ np.linalg.lstsq(A[keep][::97], img[..., c][keep][::97], rcond=None)[0] for c in range(3)], -1)

def unmix(img, bg, floor=0.02):
    """Smallest alpha that explains the pixel over the paper, so soft edges stay soft."""
    a = np.clip(((bg - img) / bg).max(-1), 0, 1)
    return np.clip((a - floor) / (1 - floor), 0, 1)

def rgba(img, bg, a):
    f = np.where(a[..., None] > 0.004, (img - (1 - a[..., None]) * bg) / np.maximum(a[..., None], 0.004), img)
    return np.concatenate([np.clip(f, 0, 1), a[..., None]], -1)

def fill(img, hole, known):
    """Diffuses known pixels into a hole."""
    w = (known & ~hole).astype(np.float32); acc = img * w[..., None]; out = img.copy(); todo = hole.copy()
    for r in (4, 10, 24, 60, 120):
        blur = lambda a: box(a, r)
        ww = blur(w); c = np.stack([blur(acc[..., k]) for k in range(3)], -1)
        hit = todo & (ww > 0.02); out[hit] = (c[hit] / ww[hit][:, None]); todo &= ~hit
    return out

def crop(layer, box, scale):
    x0, y0, x1, y1 = box; p = layer[y0:y1, x0:x1].copy(); p[..., :3] *= p[..., 3:]
    size = (round((x1 - x0) * scale), round((y1 - y0) * scale))
    ch = [np.asarray(Image.fromarray(p[..., k]).resize(size, Image.LANCZOS)) for k in range(4)]
    return np.clip(np.stack(ch, -1), 0, 1)

def atlas(size, items, name, q):
    at = np.zeros((size, size, 4), np.float32)
    for layer, box, scale, (ox, oy) in items:
        p = crop(layer, box, scale); at[oy:oy + p.shape[0], ox:ox + p.shape[1]] = p
        print(name, box, 'at', (ox, oy), 'size', p.shape[1::-1])
    a = at[..., 3:]; at[..., :3] = np.where(a > 0.002, at[..., :3] / np.maximum(a, 0.002), 0)
    Image.fromarray((np.clip(at, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{OUT}/{name}.webp', quality=q, method=6, alpha_quality=90)

# --- 04-tree ---------------------------------------------------------------------------------
T = load('04-tree')
bg = background(T, (Y < 70) | (Y > 1235) | (X < 90) | (X > 1170))
a = unmix(T, bg, 0.035)
solid = poly([(634, 88), (734, 158), (690, 280), (765, 330), (765, 440), (815, 490), (885, 640), (890, 690), (955, 800), (955, 960), (805, 1038), (716, 1042), (716, 1124), (638, 1134), (500, 1126), (500, 1038), (298, 1038), (290, 960), (228, 990), (290, 760), (362, 690), (362, 630), (435, 540), (470, 400), (500, 330), (565, 270), (522, 158)], 3)
a = np.maximum(a, solid * smooth(0.25, 0.5, a))
trunk = poly([(440, 1000), (760, 1000), (717, 1126), (638, 1136), (500, 1128), (440, 1124)], 1.2)
low = smooth(1040, 1075, Y)
tree = rgba(T, bg, a * (1 - low * (1 - trunk)) * np.where(Y > 1062, smooth(446, 500, X), 1))
# shadow: the trunk hides its middle, bridge it from both sides
S = a.copy(); SC = T.copy(); x0, x1 = 440, 735
for y in range(1040, 1142):
    k = np.linspace(0, 1, x1 - x0)
    S[y, x0:x1] = (1 - k) * a[y, x0 - 20:x0].mean() + k * a[y, x1:x1 + 20].mean()
    SC[y, x0:x1] = (1 - k)[:, None] * T[y, x0 - 20:x0].mean(0) + k[:, None] * T[y, x1:x1 + 20].mean(0)
S = box(box(S, 4), 4)
treeShadow = rgba(SC, bg, S * smooth(1068, 1112, Y))

# --- 01-gift-idle ----------------------------------------------------------------------------
G = load('01-gift-idle')
bg = background(G, (Y < 190) | (Y > 1200) | ((Y < 800) & ((X < 190) | (X > 1060))))
a = unmix(G, bg)
violet = smooth(-0.02, 0.10, G[..., 2] - G[..., 0])
bowZone = poly([(222, 375), (222, 280), (330, 190), (600, 190), (612, 372), (665, 372), (760, 190), (1000, 200), (1002, 350), (968, 408), (922, 440), (865, 449), (795, 444), (745, 430), (697, 428), (693, 445), (664, 474), (620, 481), (600, 477), (609, 434), (560, 432), (505, 437), (460, 456), (407, 482), (345, 483), (282, 464), (246, 424)], 0.8)
overLid = smooth(425, 445, Y) * (X < 600)
bowA = bowZone * a * (1 - overLid * (1 - violet)); bowA = np.where((bowZone > .5) & (violet > .5), np.maximum(bowA, smooth(.07, .17, a) * bowZone), bowA)
bow = np.concatenate([G, bowA[..., None]], -1)

lidShape = poly([(241, 486), (246, 481), (315, 469), (729, 404), (905, 461), (1000, 492), (1006, 499), (1004, 596), (998, 603), (545, 684), (535, 684), (246, 594), (241, 586)], 0.8)
tail = poly([(690, 424), (760, 424), (860, 444), (912, 464), (880, 470), (700, 470)], 1) * smooth(.1, .3, violet) * a
hole = (bowZone > 0.3) | ((Y < 462) & (a < 0.5) & (X < 700))
L = fill(G, hole, (lidShape > 0.9) & (a > 0.3))
lidA = np.maximum(lidShape, tail)
lid = np.concatenate([L, lidA[..., None]], -1)

ribbonL = poly([(330, 560), (403, 560), (403, 994), (398, 993), (333, 965), (328, 955)], .8)
ribbonR = poly([(763, 560), (861, 560), (856, 971), (852, 975), (761, 996), (757, 992)], .8)
B = G.copy()
def bridge(img, a0, a1, rows):
    """Continues the plastic from both sides of the ribbon into the strip it covers."""
    xs = np.arange(a0, a1); k = (xs - a0) / (a1 - a0); k = (smooth(0, .3, k) if a0 < 540 else smooth(.7, 1, k))[:, None] # lean on the wider side
    for y in rows:
        l = img[y, np.maximum(2 * a0 - xs, 272 if a0 < 540 else 560)]; r = img[y, np.minimum(2 * a1 - xs, 528 if a0 < 540 else 960)]
        img[y, a0:a1] = (1 - k) * l + k * r
bridge(B, 321, 411, range(600, 1010)); bridge(B, 750, 869, range(600, 1010))
# the part of the body under the lid: mirror what is right below its lower edge
edge = np.where(X[0] < 540, 594 + (X[0] - 242) / 298 * 92, 686 - (X[0] - 540) / 462 * 80)
for x in range(250, 995):
    e = int(edge[x]) + 7
    for y in range(e - 110, e): B[y, x] = B[min(2 * e - y, 1000), x] * (0.80 + 0.2 * (1 - (e - y) / 110))
up = (Y < edge[None] + 7) & (X > 250) & (X < 995); glare = np.clip(B.min(-1) - .18, 0, 1) * up; B = B - glare[..., None] * np.array([.5, .95, .9], np.float32)
rim = [(259, 514), (540, 600), (982, 524)]
bodyShape = poly([rim[0], rim[1], rim[2], (980, 700), (973, 946), (966, 953), (543, 1050), (530, 1051), (270, 941), (262, 932)], 0.9)
line = Image.new('L', (1254, 1254)); ImageDraw.Draw(line).line(rim, fill=255, width=5)
ln = np.asarray(line.filter(ImageFilter.GaussianBlur(1.3))).astype(np.float32)[..., None] / 255
B = B * (1 - ln * .8) + np.array([1, .66, .62], np.float32) * ln * .8
body = np.concatenate([B, bodyShape[..., None]], -1)
strips = np.concatenate([G, np.maximum(ribbonL, ribbonR)[..., None]], -1)

# --- 02-gift-in-flight: its free-floating shadow ------------------------------------------------
F = load('02-gift-in-flight')
bg = background(F, (Y > 1235) | (Y < 20) | (X > 1210) | ((Y > 880) & (X < 60)))
fs = rgba(F, bg, unmix(F, bg, 0.05) * smooth(1106, 1130, Y + .093 * X) * smooth(150, 260, X) * (1 - smooth(1080, 1180, X)))

# whole frames for browsers without WebGL
for n, out in (('04-tree', 'tree-flat'), ('01-gift-idle', 'gift-flat')):
    Image.open(f'{SRC}/art/{n}.png').convert('RGB').resize((800, 800), Image.LANCZOS).save(f'{OUT}/{out}.webp', quality=82, method=6)

atlas(1024, [(tree, (80, 70, 1170, 1140), 0.8, (4, 4)), (treeShadow, (110, 1060, 1150, 1254), 0.8, (4, 864))], 'tree', 86)
atlas(2048, [(body, (250, 505, 992, 1060), 1, (4, 4)), (lid, (232, 396, 1016, 694), 1, (4, 570)), (bow, (214, 184, 1010, 490), 1, (4, 880)),
             (strips, (320, 560, 870, 1012), 1, (760, 4)), (fs, (150, 990, 1190, 1250), .8, (840, 600))], 'gift', 86)
