"""Download the hand-picked Mixkit recordings used in the soundtrack: python -I sound/fetch_mixkit.py

Mixkit Sound Effects Free License (https://mixkit.co/license/#sfxFree): free to use inside a video, not to be
passed on as files. Their terms forbid mass scraping, so this takes only the short list below, one at a time.
Files already present are not fetched again.
"""
import os
import re
import time
import urllib.request

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mixkit")

# id: (Mixkit title, what it may be used for)
PICKS = {
    1687: ("Dramatic metal explosion impact", "the slug striking"), 788: ("Big cinematic impact", "the slug striking"),
    774: ("Space impact", "the slug striking"), 2800: ("Bomb explosion in battle", "final blast"),
    1705: ("Fuel explosion", "final blast"), 1703: ("Explosion with rocks debris", "debris"),
    1704: ("Explosion hit", "enemy ship breaking"), 2777: ("Masive explosion in battle", "enemy ship breaking"),
    1690: ("Distant explosion", "distant hits"), 2758: ("Explosive impact from afar", "distant hits"),
    783: ("Submarine metal impact", "hull metal"), 2958: ("Collapsing structure", "hull tearing"),
    2297: ("Bass rumble hum", "engines"), 1715: ("Rocket engine ignition rumble", "engines"),
}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "film-sound/1.0"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read()


def path_of(sid):
    for ext in ("wav", "mp3"):
        p = os.path.join(OUT, f"{sid}.{ext}")
        if os.path.exists(p) and os.path.getsize(p) > 2000:
            return p
    return None


def main():
    os.makedirs(OUT, exist_ok=True)
    for sid, (title, use) in PICKS.items():
        if path_of(sid):
            continue
        try:
            # the address behind the item's own Download button
            page = get(f"https://mixkit.co/free-sound-effects/download/{sid}/").decode("utf-8", "replace")
            m = re.search(r'data-download--modal-url-value="(https://assets\.mixkit\.co/[^"]+\.(wav|mp3))"', page)
            if not m:
                print("no download link", sid, title)
                continue
            data = get(m.group(1))
        except Exception as e:
            print("failed", sid, title, e)
            continue
        ext = m.group(2)
        ok = data[:4] == b"RIFF" if ext == "wav" else (data[:3] == b"ID3" or data[:1] == b"\xff")
        if len(data) < 2000 or not ok:
            print("not audio", sid, title, data[:40])
            continue
        with open(os.path.join(OUT, f"{sid}.{ext}"), "wb") as f:
            f.write(data)
        print("got", sid, title, ext, len(data))
        time.sleep(1.5)
    print(f"{sum(path_of(s) is not None for s in PICKS)} of {len(PICKS)} present")


if __name__ == "__main__":
    main()
