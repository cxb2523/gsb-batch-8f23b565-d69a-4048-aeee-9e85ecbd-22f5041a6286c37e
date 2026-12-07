# Encode the preview sections of the film into short clips and a page to watch them on.
# Usage: python tools/clips.py   (render/clip-frames -> video-guns/)
import time

from encode import COLOUR, ROOT, ffmpeg

FRAMES, OUT = ROOT / "render/clip-frames", ROOT / "video-guns"
# file, first frame, frame count, heading, what to look for
PARTS = [
    ("opening", 0, 360, "1. The fight, 0 to 12 s",
     "The flagship fires from its turrets. The enemy ship at upper right breaks up at about 4.6 s. Then the killing shot."),
    ("rewind", 915, 61, "2. Rewind, 30.5 to 32.5 s", "The same guns running backwards."),
    ("release", 1152, 48, "3. Release, 38.4 to 40 s", "Still firing when the shot arrives."),
]


def main():
    OUT.mkdir(exist_ok=True)
    stamp = int(time.time())
    blocks = []
    for name, first, count, heading, note in PARTS:
        ffmpeg("-framerate", "30", "-start_number", str(first), "-i", str(FRAMES / "%04d.png"), "-frames:v", str(count),
               *COLOUR, "-c:v", "libx264", "-preset", "slow", "-crf", "19", "-maxrate", "18M", "-bufsize", "36M",
               "-level", "4.1", "-refs", "4", "-movflags", "+faststart", str(OUT / f"{name}.mp4"))
        ffmpeg("-i", str(FRAMES / f"{first + count // 3:04d}.png"), "-vf", "scale=1280:-1", "-q:v", "3", "-update", "1",
               str(OUT / f"{name}.jpg"))
        loop = "" if name == "opening" else " autoplay muted loop"
        blocks.append(f'<h2>{heading}</h2><p>{note}</p>'
                      f'<video controls playsinline{loop} preload="metadata" poster="{name}.jpg?{stamp}" src="{name}.mp4?{stamp}"></video>')
        print(f"{name}.mp4: {(OUT / f'{name}.mp4').stat().st_size / 1e6:.0f} MB")
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Frozen Battle: the flagship fights back</title><link rel="icon" href="data:,">
<style>
body{{margin:0;background:#07080b;color:#d9dde6;font:16px/1.45 system-ui,sans-serif}}
main{{max-width:1280px;margin:0 auto;padding:16px}} h1{{font-size:22px}} h2{{font-size:18px;margin:28px 0 4px}} p{{margin:4px 0 10px}}
video{{display:block;width:100%;aspect-ratio:16/9;background:#000}}
</style></head><body><main>
<h1>The flagship's broadside: preview (silent)</h1>
{"".join(blocks)}
</main></body></html>"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print(OUT / "index.html")


if __name__ == "__main__":
    main()
