#!/usr/bin/env python3
"""Make the ElevenLabs takes for the film (needs your own ElevenLabs API key):

    python3 generate.py OUTDIR --only name,name

The key is read from ~/.config/elevenlabs/api_key and never printed or written. Only the names asked for are
made, files that already exist are not made (or paid for) again, and nothing is retried on its own.
"""
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

KEY = (Path.home() / ".config" / "elevenlabs" / "api_key").read_text(encoding="utf-8").strip()

# the picture's beats, so a take can sit under the cut without much editing
SHAPE = ("Instrumental, no vocals, no choir words. Timeline of the piece: 0 to 7 seconds the battle is already "
         "raging with a driving rhythm; 7 to 10 seconds rising dread, building fast; at 10 seconds one enormous "
         "impact hit; 10 to 13 seconds everything slows down and falls away; 13 to 28 seconds near silence, one very "
         "quiet sustained note and a few fragile high tones, no percussion; 28 to 36 seconds a slowly swelling rise "
         "that sounds like it is being sucked backwards; 36 to 39 seconds a fast urgent build; at 39 seconds one "
         "huge impact hit; 39 to 43 seconds a heavy climax climbing higher; at 43 seconds the biggest final hit; "
         "43 to 48 seconds a long ringing decay that sustains to the very end.")

MUSIC = {
    "music_a": "Epic orchestral score for a science fiction space battle: full symphony with a driving low string "
               "ostinato, thundering timpani and taiko, heroic then tragic brass, D minor, about 130 BPM. " + SHAPE,
    "music_b": "Dark hybrid cinematic score for a space battle: deep analog synth pulse, ticking ostinato, huge "
               "pipe organ and low brass swells, sparse solo cello, tense and awestruck rather than heroic, "
               "C minor, about 100 BPM. " + SHAPE,
}

# name: (seconds, prompt_influence, description)
SFX = {
    "cannon": (2.5, 0.45, "Heavy science fiction warship main gun firing three shots in quick succession, deep punchy "
                          "boom with a bright plasma crack and a short mechanical recoil clank, powerful and weighty, "
                          "no voices, no music"),
    "pointdefence": (2.0, 0.45, "Science fiction rapid fire defence gun burst, fast tight punchy energy thuds, a "
                                "little distant, no voices, no music"),
    "slug": (4.0, 0.45, "Enormous science fiction railgun, a deep rumbling electrical build for two seconds then one "
                        "colossal thunderous discharge with a sharp crack and a long low tail, no voices, no music"),
    "frozen": (8.0, 0.4, "Deep space stillness, a low sub drone with slow distant metal creaks and groans, calm and "
                         "eerie, no voices, no music"),
}


def call(path, payload=None):
    req = urllib.request.Request("https://api.elevenlabs.io" + path,
                                 data=None if payload is None else json.dumps(payload).encode(),
                                 headers={"xi-api-key": KEY, "Content-Type": "application/json",
                                          "User-Agent": "film-sound/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        # no automatic retry: a repeated paid request could be billed twice
        raise SystemExit("HTTP %d from %s: %s" % (e.code, path, e.read().decode("utf-8", "replace")[:400]))


def credits():
    d = json.loads(call("/v1/user/subscription"))
    return d["character_count"], d["character_limit"]


def main():
    out = Path(sys.argv[1])
    only = set(sys.argv[sys.argv.index("--only") + 1].split(","))
    out.mkdir(parents=True, exist_ok=True)
    used0, limit = credits()
    print("credits left before", limit - used0)
    jobs = [(n, "/v1/music?output_format=mp3_44100_192",
             {"prompt": p, "music_length_ms": 48000, "model_id": "music_v2_5", "force_instrumental": True})
            for n, p in MUSIC.items()]
    jobs += [(n, "/v1/sound-generation?output_format=mp3_44100_192",
              {"text": d, "duration_seconds": s, "prompt_influence": i, "model_id": "eleven_text_to_sound_v2"})
             for n, (s, i, d) in SFX.items()]
    for name, path, payload in jobs:
        if name not in only:
            continue
        dst = out / (name + ".mp3")
        if dst.exists() and dst.stat().st_size > 1024:
            print("kept", name)
            continue
        data = call(path, payload)
        if len(data) < 1024:
            raise SystemExit("short reply for %s: %r" % (name, data[:200]))
        dst.write_bytes(data)
        with open(out / "PROMPTS.md", "a", encoding="utf-8") as f:
            f.write("- %s.mp3 (%s, %s): %s\n" % (name, payload["model_id"], time.strftime("%Y-%m-%d %H:%M"),
                                              payload.get("prompt") or payload.get("text")))
        print("made", name, len(data), "bytes")
    used1 = credits()[0]
    print("credits left after", limit - used1, "| used by this run", used1 - used0)


if __name__ == "__main__":
    main()
