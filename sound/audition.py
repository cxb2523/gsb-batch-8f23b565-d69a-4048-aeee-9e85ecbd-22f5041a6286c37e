"""Build the listening page: python sound/audition.py   (sound/out/*.wav over the picture -> video-sound/)"""
import shutil
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / "video-sound"
MIXES = [("mix_a", "A: orchestra"), ("mix_b", "B: dark synth and organ"), ("fx", "Effects only")]
TAKES = [("music_a", "Score A, the raw take"), ("music_b", "Score B, the raw take"), ("cannon", "Main guns"),
         ("pointdefence", "Small rapid guns"), ("slug", "The killing shot"), ("frozen", "Drone while time is stopped")]
SHOTS = [(0, "The fight"), (8.5, "The kill, then freeze"), (14, "Time stopped"), (28, "Rewind"), (36, "The shot and the end")]


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


def main(OUT=OUT, MIXES=MIXES, TAKES=TAKES, SHOTS=SHOTS, title="Frozen Battle: sound trial",
         intro="A rough mix to choose a direction. Pick a version, then play; switching keeps your place.", first=0):
    OUT.mkdir(exist_ok=True)
    small = ROOT / "sound/out/picture-720.mp4"
    film = ROOT / "video-review/frozen-battle-web.mp4"
    if not small.exists() or small.stat().st_mtime < film.stat().st_mtime:
        ffmpeg("-i", str(film), "-vf", "scale=1280:-2", "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-level", "4.0", str(small))
    for name, _ in MIXES:
        ffmpeg("-i", str(small), "-i", str(HERE / f"out/{name}.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy",
               "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(OUT / f"{name}.mp4"))
    for name, _ in TAKES:
        shutil.copy(HERE / f"raw/{name}.mp3", OUT / f"{name}.mp3")
    ffmpeg("-ss", "6", "-i", str(small), "-frames:v", "1", "-q:v", "3", "-update", "1", str(OUT / "poster.jpg"))
    stamp = int(time.time())
    mixes = "".join(f'<button class="m" data-src="{n}.mp4?{stamp}" aria-pressed="{str(i == first).lower()}">{label}</button>' for i, (n, label) in enumerate(MIXES))
    shots = "".join(f'<button class="s" data-t="{t}">{label}</button>' for t, label in SHOTS)
    takes = "".join(f'<figure><figcaption>{label}</figcaption><audio controls preload="none" src="{n}.mp3?{stamp}"></audio></figure>' for n, label in TAKES)
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>{title}</title><link rel="icon" href="data:,">
<style>
body{{margin:0;background:#07080b;color:#d9dde6;font:16px/1.45 system-ui,sans-serif}}
main{{max-width:1280px;margin:0 auto;padding:16px}} h1{{font-size:22px}} h2{{font-size:18px;margin:28px 0 4px}}
video{{display:block;width:100%;aspect-ratio:16/9;background:#000}} audio{{width:100%}} figure{{margin:10px 0}}
.b{{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}}
button{{padding:10px 13px;background:#171b24;color:inherit;border:1px solid #2c3340;border-radius:6px;font:inherit}}
button[aria-pressed=true]{{background:#2b59c3;border-color:#6f97f0}}
</style></head><body><main>
<h1>{title}</h1>
<p>{intro}</p>
<div class="b">{mixes}</div>
<video id="v" controls playsinline preload="metadata" poster="poster.jpg?{stamp}" src="{MIXES[first][0]}.mp4?{stamp}"></video>
<div class="b">{shots}</div>
{"<h2>The paid takes on their own</h2>" if TAKES else ""}
{takes}
</main><script>
const v = document.getElementById('v');
const mixes = [...document.querySelectorAll('.m')];
for (const b of mixes) b.addEventListener('click', () => {{
  const at = v.currentTime, going = !v.paused;
  for (const o of mixes) o.setAttribute('aria-pressed', String(o === b));
  v.src = b.dataset.src;
  v.addEventListener('loadedmetadata', () => {{ v.currentTime = at; if (going) v.play(); }}, {{ once: true }});
}});
for (const b of document.querySelectorAll('.s')) b.addEventListener('click', () => {{ v.currentTime = +b.dataset.t; v.play(); }});
</script></body></html>"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print(OUT / "index.html", sum(p.stat().st_size for p in OUT.iterdir()) // 1_000_000, "MB")


if __name__ == "__main__":
    main()
