# Builds review/index.html: each new still over the old one with a drag-to-compare slider.
# Usage: python tools/compare-page.py   (old stills: checkpoints/1-detail-stills, new: stills-work/after)
import html
import pathlib
import shutil
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
OLD, NEW, OUT = ROOT / "checkpoints/1-detail-stills", ROOT / "stills-work/after", ROOT / "review"

FILM = [
    ("01-engagement", "3 s. The engagement", "New gun bolts with a white core, fired in short salvos. More storms and bands on the planet."),
    ("02-impact", "10.4 s. The shot hits", "The spiked starburst is now a ragged hot flash."),
    ("03-frozen", "13 s. Time stops", "Darker smoke around brighter fire. A blue glow marks where the slug went in."),
    ("04-crew-adrift", "16.2 s. Into the wreck, crew adrift", "Fire with structure, cooler fill light, fewer tiny shards."),
    ("05-into-the-break", "17.5 s. Into the break", ""),
    ("06-through-the-fire", "19 s. Past the main fireball", ""),
    ("07-opened-decks", "21 s. The aft decks laid open", ""),
    ("08-around-the-wreck", "26.6 s. Around the wreck", ""),
    ("09-rewound", "31.2 s. Whole again", "Calmer paint, new tower."),
    ("09b-escorts", "33.9 s. NEW: enemy escorts on the ride back", "Three of them. They pass fast, so expect motion blur."),
    ("10-the-shooter", "36.2 s. The ship that fired", ""),
    ("11-it-fires", "36.9 s. It fires", "No more spiked star at the muzzle. Also new here: one of the escorts coming into view at top left; it stays until the cut at 38.4 s."),
    ("12-release", "38.8 s. Back on the target", ""),
    ("13-she-goes", "44.5 s. The end", "The final blast now has a hot core, separate lobes and streamers."),
]
CLOSE = [
    ("14-closeup-flagship-tower", "Flagship tower", "Stacked boxes replaced by a tapered tower with an overhanging bridge."),
    ("15-closeup-flagship-flank", "Flagship flank", "Large armour slabs, with the busy detail gathered in trenches."),
    ("16-closeup-enemy-tower", "Enemy capital ship tower", "Same redesign, in the enemy's colours."),
]


def shrink(src, dst):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(src), "-vf", "scale=1280:-1", "-q:v", "3", str(dst)], check=True)


def main():
    if OUT.exists():
        shutil.rmtree(OUT, ignore_errors=True)
    for d in ("old", "new", "full-old", "full-new"):
        (OUT / d).mkdir(parents=True, exist_ok=True)
    stamp = int(time.time())

    def card(name, title, note):
        new, old = NEW / f"{name}.jpg", OLD / f"{name}.jpg"
        shutil.copy(new, OUT / "full-new" / new.name)
        shrink(new, OUT / "new" / new.name)
        has_old = old.exists()
        if has_old:
            shutil.copy(old, OUT / "full-old" / old.name)
            shrink(old, OUT / "old" / old.name)
        links = f'<a href="full-new/{name}.jpg?{stamp}">new, full size</a>'
        pic = f'<img loading="lazy" src="new/{name}.jpg?{stamp}" alt="new: {html.escape(title)}">'
        if has_old:
            links += f' · <a href="full-old/{name}.jpg?{stamp}">old, full size</a>'
            pic += (f'<img class="old" loading="lazy" src="old/{name}.jpg?{stamp}" alt="old: {html.escape(title)}">'
                    '<span class="line"></span><span class="tag l">before</span><span class="tag r">after</span>'
                    '<input type="range" min="0" max="100" value="50" aria-label="compare before and after">')
        buttons = '<div class="b"><button data-v="100">Before</button><button data-v="50">Split</button><button data-v="0">After</button></div>' if has_old else ""
        return (f'<section><h3>{html.escape(title)}</h3>{f"<p>{html.escape(note)}</p>" if note else ""}'
                f'<div class="cmp">{pic}</div>{buttons}<p class="small">{links}</p></section>')

    body = "".join(card(*x) for x in FILM)
    close = "".join(card(*x) for x in CLOSE)
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Frozen Battle: polish, before and after</title>
<style>
body{{margin:0;background:#07080b;color:#d9dde6;font:16px/1.45 system-ui,sans-serif}}
main{{max-width:1280px;margin:0 auto;padding:16px}}
h1{{font-size:22px}} h2{{margin-top:40px;border-bottom:1px solid #252a35;padding-bottom:6px}} h3{{margin:28px 0 4px;font-size:17px}}
p{{margin:4px 0 8px}} .small{{font-size:13px;opacity:.75}} a{{color:#8ab4ff}}
.cmp{{position:relative;aspect-ratio:16/9;background:#000;overflow:hidden;--x:50%}}
.cmp img{{position:absolute;inset:0;width:100%;height:100%}}
.cmp .old{{clip-path:inset(0 calc(100% - var(--x)) 0 0)}}
.line{{position:absolute;top:0;bottom:0;left:var(--x);width:2px;margin-left:-1px;background:#fff8;pointer-events:none}}
.tag{{position:absolute;bottom:8px;padding:2px 8px;background:#000a;border-radius:4px;font-size:12px;pointer-events:none}}
.tag.l{{left:8px}} .tag.r{{right:8px}}
input[type=range]{{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize;touch-action:pan-y}}
.b{{display:flex;gap:8px;margin-top:8px}} button{{flex:1;padding:9px;background:#171b24;color:inherit;border:1px solid #2c3340;border-radius:6px;font:inherit}}
</style></head><body><main>
<h1>Frozen Battle: polish, before and after</h1>
<p>Drag across a picture, or use the buttons. All stills are from the production build at 1080p. No video has been rendered yet.</p>
<h2>Film frames, in order</h2>{body}
<h2>Close-ups for judging detail (not shots in the film)</h2>{close}
</main>
<script>
for (const s of document.querySelectorAll('section')) {{
  const cmp = s.querySelector('.cmp'), range = s.querySelector('input');
  if (!range) continue;
  const set = (v) => {{ range.value = v; cmp.style.setProperty('--x', v + '%'); }};
  range.addEventListener('input', () => set(range.value));
  s.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => set(b.dataset.v)));
}}
// the preview server drops bursts of requests over the phone link: ask again
for (const img of document.images) {{
  let tries = 0;
  const again = () => {{ if (tries++ > 8) return; setTimeout(() => {{ img.src = img.src.split('&r=')[0] + '&r=' + tries; }}, 600 * tries + Math.random() * 900); }};
  img.addEventListener('error', again);
  if (img.complete && !img.naturalWidth && img.loading !== 'lazy') again();
}}
</script>
</body></html>"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print(f"{OUT / 'index.html'}: {len(FILM)} film frames, {len(CLOSE)} close-ups")


if __name__ == "__main__":
    main()
