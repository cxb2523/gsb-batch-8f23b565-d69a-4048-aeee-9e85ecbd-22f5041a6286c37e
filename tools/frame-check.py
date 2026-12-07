# Look for missing, black, washed-out or popping frames in a render. Usage: python tools/frame-check.py [framesDir]
# "Popping" = one frame changes far more than its neighbours do, which stills 0.25 s apart cannot show.
import pathlib
import re
import statistics
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
FRAMES = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "render/frames"
TOTAL = 1350
CUTS = {210, 1152}  # the first frame after each cut (7 s and 38.4 s)


def luma(extra):
    chain = f"scale=480:270,format=yuv420p,{extra}signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-"
    out = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-framerate", "30", "-i", str(FRAMES / "%04d.png"), "-vf", chain, "-f", "null", "-"],
        capture_output=True, text=True, check=True).stdout
    return [float(v) for v in re.findall(r"YAVG=([\d.]+)", out)]


def around(values, i, reach=6):
    return statistics.median(values[max(0, i - reach):i] + values[i + 1:i + 1 + reach])


def main():
    missing = [i for i in range(TOTAL) if not (FRAMES / f"{i:04d}.png").exists()]
    if missing:
        sys.exit(f"{len(missing)} frames missing, first {missing[:5]}")
    bright = luma("")
    change = [0.0] + luma("tblend=all_mode=difference,")
    print(f"{len(bright)} frames, brightness {min(bright):.1f} to {max(bright):.1f} (0-255)")
    bad = [i for i, v in enumerate(bright) if v < 18 or v > 190]
    print("very dark or very bright:", [(i, round(bright[i], 1)) for i in bad][:20] or "none")
    flashes = [i for i in range(1, TOTAL - 1) if i not in CUTS and abs(bright[i] - around(bright, i)) > 7]
    print("brightness jumps:", [(i, f"{i / 30:.2f}s", round(bright[i] - around(bright, i), 1)) for i in flashes][:20] or "none")
    pops = [(change[i] / (around(change, i) + 0.5), i) for i in range(1, TOTAL) if i not in CUTS and change[i] > 4]
    pops = sorted((p for p in pops if p[0] > 1.8), reverse=True)
    print("popping frames (times the usual change, frame, time):",
          [(round(r, 1), i, f"{i / 30:.2f}s") for r, i in pops][:20] or "none")


if __name__ == "__main__":
    main()
