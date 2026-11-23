#!/usr/bin/env python3
"""Phase 02: how often a fast fling shows an empty transcript (cells the JS thread has not rendered yet).

gfxinfo cannot see this — the UI thread keeps scrolling smoothly over blank space. So after every fling
this takes a raw screenshot (`screencap` without -p: a small header, then RGBA) at a fixed delay and
measures how much of the list area differs from the background. Same flings, same delay, every build.

    measure-scroll-blank.py <label> [--serial S] [--flings 40]

The transcript of the seeded 2-hour meeting must be open. Writes runs/<label>.txt.
"""
import argparse, os, statistics, subprocess, time
import numpy as np

p = argparse.ArgumentParser()
p.add_argument('label')
p.add_argument('--serial', default=os.environ.get('ADB_SERIAL'))
p.add_argument('--flings', type=int, default=40)
p.add_argument('--delay', type=float, default=0.12, help='seconds between the fling and the capture')
p.add_argument('--top', default='902,198', help='x,y of the "Đầu" (scroll to top) button')
a = p.parse_args()
adb = ['adb'] + (['-s', a.serial] if a.serial else [])
run = lambda *args: subprocess.run(adb + list(args), check=True, capture_output=True).stdout


def capture() -> np.ndarray:
    raw = run('exec-out', 'screencap')
    w, h = int.from_bytes(raw[0:4], 'little'), int.from_bytes(raw[4:8], 'little')
    pixels = np.frombuffer(raw[len(raw) - w * h * 4:], dtype=np.uint8).reshape(h, w, 4)[:, :, :3]
    return pixels


def content_ratio(img: np.ndarray, background: np.ndarray) -> float:
    h = img.shape[0]
    area = img[int(h * 0.20):int(h * 0.84)]           # the list, between the search field and the player
    diff = np.abs(area.astype(int) - background).sum(axis=2)
    return float((diff > 40).mean())                   # text, cards, separators — anything not background


run('shell', 'input', 'tap', *a.top.split(',')); time.sleep(2)
first = capture()
background = np.median(first[int(first.shape[0] * 0.20):int(first.shape[0] * 0.84)].reshape(-1, 3), axis=0)
ratios = []
for direction in ('down', 'up'):
    frm, to = (2100, 700) if direction == 'down' else (700, 2100)
    for _ in range(a.flings):
        run('shell', 'input', 'swipe', '610', str(frm), '610', str(to), '60')
        time.sleep(a.delay)
        ratios.append(content_ratio(capture(), background))
blank = [r for r in ratios if r < 0.03]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'runs', f'{a.label}.txt')
with open(out, 'w') as f:
    f.write(f'label: {a.label}\nsamples: {len(ratios)} ({a.flings} flings down + {a.flings} up, capture {a.delay}s after each)\n')
    f.write(f'blank_captures (content < 3% of list area): {len(blank)} ({100 * len(blank) / len(ratios):.1f}%)\n')
    f.write(f'content_ratio median: {statistics.median(ratios):.3f}  min: {min(ratios):.3f}  p10: {sorted(ratios)[len(ratios) // 10]:.3f}\n')
print(open(out).read())
