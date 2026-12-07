# Encode the rendered frames into the silent film and a lighter copy for the web, plus the review page.
# Usage: python tools/encode.py   (render/frames -> video-review/)
import pathlib
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
FRAMES, OUT = ROOT / "render/frames", ROOT / "video-review"
MASTER, WEB = "frozen-battle-1080p-silent.mp4", "frozen-battle-web.mp4"
# RGB to HD video colour (BT.709): without saying so ffmpeg uses the SD matrix and the colours shift
COLOUR = ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_range", "tv",
          "-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1"]


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


def encode(name, quality):
    ffmpeg("-framerate", "30", "-i", str(FRAMES / "%04d.png"), *COLOUR, "-c:v", "libx264", "-preset", "slow",
           *quality, "-movflags", "+faststart", str(OUT / name))
    print(f"{name}: {(OUT / name).stat().st_size / 1e6:.0f} MB")


def flame():
    """Before and after stills of the straight-edged flame, if they are there."""
    if not (OUT / "flame").is_dir():
        return ""
    figures = "".join(
        f'<figure><a href="flame/{k}-{n}.jpg"><img src="flame/{k}-{n}.jpg" alt="{k}, {t} s" loading="lazy"></a><figcaption>{k.title()}, {t} s</figcaption></figure>'
        for n, t in (("f1950", "19.5"), ("f1975", "19.75")) for k in ("before", "after"))
    return f'<h2>The flame with the straight edge</h2><p>Tap a still to open it full size.</p><div class="p">{figures}</div>'


def main():
    OUT.mkdir(exist_ok=True)
    encode(MASTER, ["-crf", "15"])
    # level 4.1 and 4 reference frames: what phones and TVs accept without question
    encode(WEB, ["-crf", "20", "-maxrate", "18M", "-bufsize", "36M", "-level", "4.1", "-refs", "4"])
    ffmpeg("-i", str(FRAMES / "0390.png"), "-vf", "scale=1280:-1", "-q:v", "3", "-update", "1", str(OUT / "poster.jpg"))
    stamp = int(time.time())
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Frozen Battle: third cut</title><link rel="icon" href="data:,">
<style>
body{{margin:0;background:#07080b;color:#d9dde6;font:16px/1.45 system-ui,sans-serif}}
main{{max-width:1280px;margin:0 auto;padding:16px}} h1{{font-size:22px}} a{{color:#8ab4ff}}
video{{display:block;width:100%;aspect-ratio:16/9;background:#000}}
.b{{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}}
h2{{font-size:18px;margin:28px 0 4px}} .p{{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}} @media(max-width:640px){{.p{{grid-template-columns:1fr}}}}
figure{{margin:0}} img{{display:block;width:100%}}
button{{padding:9px 12px;background:#171b24;color:inherit;border:1px solid #2c3340;border-radius:6px;font:inherit}}
</style></head><body><main>
<h1>Frozen Battle: third cut (silent)</h1>
<video id="v" controls playsinline preload="metadata" poster="poster.jpg?{stamp}" src="{WEB}?{stamp}"></video>
<div class="b">
<button data-t="0">The engagement</button><button data-t="7">The kill, then freeze</button>
<button data-t="8">The fighters at 8-10 s</button><button data-t="14">Inside the instant</button><button data-t="21">Around the wreck</button>
<button data-t="28">Rewind to the shooter</button><button data-t="36">Release</button>
</div>
<p>45 s, 1920×1080, 30 frames per second. No sound yet. <a href="{MASTER}?{stamp}">Full-quality file</a></p>
{flame()}
</main><script>
const v = document.getElementById('v');
for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => {{ v.currentTime = +b.dataset.t; v.play(); }});
</script></body></html>"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print(OUT / "index.html")


if __name__ == "__main__":
    main()
