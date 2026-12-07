"""Loudness over time of each file, to compare a take with the picture's beats (nothing here is heard).
Usage: python envelope.py out.png file [file ...]"""
import subprocess, sys
import numpy as np
from PIL import Image, ImageDraw

SR = 22050
out, files = sys.argv[1], sys.argv[2:]
W, H = 1200, 110
img = Image.new('RGB', (W, H * len(files)), (12, 12, 16))
d = ImageDraw.Draw(img)
for row, path in enumerate(files):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32)
    dur = len(x) / SR
    span = max(dur, 48) if dur > 20 else dur
    y0 = row * H
    for k in range(W):
        a, b = int(k / W * span * SR), int((k + 1) / W * span * SR)
        seg = x[a:b]
        if not len(seg):
            break
        rms = 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-6)
        h = int(max(0, (rms + 50) / 50) * (H - 18))
        d.line([(k, y0 + H - 2), (k, y0 + H - 2 - h)], fill=(120, 200, 255))
    if span > 20:
        for t in (7, 10, 13, 28, 36, 39, 43):
            px = int(t / span * W)
            d.line([(px, y0 + 14), (px, y0 + H)], fill=(255, 200, 60))
            d.text((px + 2, y0 + 14), str(t), fill=(255, 200, 60))
    d.text((4, y0 + 2), f'{path}  {dur:.1f} s', fill=(255, 255, 255))
img.save(out)
