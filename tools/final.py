"""Put the finished soundtrack on the approved picture and build its page. The picture is copied, not re-encoded.
Usage: python sound/mix.py music_b sound/out/mix_b.wav && python tools/final.py   (-> video-final/)"""
import shutil
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SILENT, OUT = ROOT / "video-review", ROOT / "video-final"
MIX = ROOT / "sound/out/mix_b.wav"
MASTER, WEB = "frozen-battle-1080p.mp4", "frozen-battle-web.mp4"
MOMENTS = [(0, "The engagement"), (8.5, "The kill, then freeze"), (14, "Inside the instant"), (28, "Rewind"),
           (36, "Release"), (41.5, "The last blast")]


def mux(picture, out, rate):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(picture), "-i", str(MIX), "-map", "0:v", "-map", "1:a",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", rate, "-ar", "48000", "-movflags", "+faststart", str(out)], check=True)
    print(f"{out.name}: {out.stat().st_size / 1e6:.0f} MB")


def main():
    OUT.mkdir(exist_ok=True)
    mux(SILENT / "frozen-battle-1080p-silent.mp4", OUT / MASTER, "320k")
    mux(SILENT / "frozen-battle-web.mp4", OUT / WEB, "256k")
    shutil.copy(SILENT / "poster.jpg", OUT / "poster.jpg")
    stamp = int(time.time())
    moments = "".join(f'<button data-t="{t}">{label}</button>' for t, label in MOMENTS)
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Frozen Battle</title><link rel="icon" href="data:,">
<style>
body{{margin:0;background:#07080b;color:#d9dde6;font:16px/1.45 system-ui,sans-serif}}
main{{max-width:1280px;margin:0 auto;padding:16px}} h1{{font-size:22px}} a{{color:#8ab4ff}}
video{{display:block;width:100%;aspect-ratio:16/9;background:#000}}
.b{{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}}
button{{padding:9px 12px;background:#171b24;color:inherit;border:1px solid #2c3340;border-radius:6px;font:inherit}}
small{{display:block;color:#8d94a3;margin-top:24px}}
</style></head><body><main>
<h1>Frozen Battle</h1>
<video id="v" controls playsinline preload="metadata" poster="poster.jpg?{stamp}" src="{WEB}?{stamp}"></video>
<div class="b">{moments}</div>
<p>45 s, 1920×1080, 30 frames per second, with sound. <a href="{MASTER}?{stamp}" download>Download the full-quality file</a></p>
<small>Picture made with Three.js. Score and sci-fi effects made with ElevenLabs. Explosion and metal recordings from Mixkit.</small>
</main><script>
const v = document.getElementById('v');
for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => {{ v.currentTime = +b.dataset.t; v.play(); }});
</script></body></html>"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print(OUT / "index.html")


if __name__ == "__main__":
    main()
