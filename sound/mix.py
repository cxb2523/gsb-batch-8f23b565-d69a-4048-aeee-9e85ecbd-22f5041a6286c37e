"""Mix the soundtrack: python sound/mix.py <score: music_a | music_b | none> <out.wav> [noise-dB noise-cutoff-Hz]

The effects are laid out on the battle clock, the same one the picture runs on, and then read back through it.
So they grind to a stop with the picture, play backwards in the rewind and start again at the release without a
single hand-placed cut. The score follows the same clock until the release. Reads sound/events.json
(node sound/cues.mjs), sound/raw/ (ElevenLabs takes) and sound/mixkit/ (recordings).
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SR = 44100
T_HIT, T_FIRE, T_FREEZE, DUR = 10.0, 7.5, 11.4, 45.0


def load(name, af=None):
    path = HERE / name
    cmd = ["ffmpeg", "-v", "error", "-i", str(path)] + (["-af", af] if af else []) + ["-ac", "2", "-ar", str(SR), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, np.float32).reshape(-1, 2).astype(np.float64)


def mk(i, af=None):
    p = next((HERE / "mixkit").glob(f"{i}.*"))
    return load(f"mixkit/{p.name}", af)


def cut(x, start=0.0, dur=None, fade_in=0.004, fade_out=0.15, peak=True):
    a = int(start * SR)
    y = x[a: a + int(dur * SR) if dur else None].copy()
    n_in, n_out = min(len(y), int(fade_in * SR)), min(len(y), int(fade_out * SR))
    y[:n_in] *= np.linspace(0, 1, n_in)[:, None]
    y[len(y) - n_out:] *= np.linspace(1, 0, n_out)[:, None] ** 2
    return y / (np.abs(y).max() + 1e-9) if peak else y


def speed(x, rate):
    idx = np.arange(0, len(x) - 1, rate)
    return np.stack([np.interp(idx, np.arange(len(x)), x[:, c]) for c in (0, 1)], axis=1)


def put(bus, x, at, gain=1.0, pan=0.0):
    a = int(round(at * SR))
    if a < 0:
        x, a = x[-a:], 0
    n = min(len(x), len(bus) - a)
    if n <= 0:
        return
    bus[a:a + n] += x[:n] * gain * np.array([min(1.0, 1 - pan), min(1.0, 1 + pan)])


def loop(x, seconds, overlap=1.0):
    """Repeat a texture with equal-power crossfades."""
    o = int(overlap * SR)
    ramp = np.sin(np.linspace(0, np.pi / 2, o))[:, None]
    out = np.zeros((int(seconds * SR) + len(x), 2))
    at = 0
    while at < int(seconds * SR):
        y = x.copy()
        if at:
            y[:o] *= ramp
        y[-o:] *= ramp[::-1]
        out[at:at + len(y)] += y
        at += len(y) - o
    return out[:int(seconds * SR)]


def level(x, db):
    """Set the overall (RMS) level of a long layer."""
    return x * (10 ** (db / 20) / (np.sqrt(np.mean(x ** 2)) + 1e-9))


def smooth(u):
    u = np.clip(u, 0, 1)
    return u * u * (3 - 2 * u)


def average(x, seconds):
    """Moving average, in one pass whatever the width."""
    k = int(seconds * SR)
    total = np.cumsum(np.concatenate([np.zeros(k // 2 + 1), x, np.zeros(k - k // 2 - 1)]))
    return (total[k:] - total[:-k]) / k


def gate_of(pos, t0, t):
    """As time stops, so does the sound. Eased over 30 ms: the picture can stop dead, and a dead stop clicks."""
    gate = average(np.clip(np.abs(np.gradient(pos)) / 0.18, 0, 1), 0.03)
    return gate * smooth((t - t0) / 0.012) if t0 else gate


def battle_time(t):
    """The picture's clock, as in film/src/timeline.js."""
    u = (t - T_HIT) / 2.6
    slowing = T_HIT + (u ** 3 - 2 * u ** 2 + u) * 2.6 + (-2 * u ** 3 + 3 * u ** 2) * (T_FREEZE - T_HIT)
    v = (t - 28) / 8
    rewind = np.where(v < 0.38, T_FREEZE - (T_FREEZE - T_HIT) * np.clip(v / 0.38, 0, None) ** 1.7,
                      np.where(v < 0.92, T_HIT - (T_HIT - T_FIRE) * smooth((v - 0.38) / 0.54),
                               T_FIRE - 0.2 * smooth((v - 0.92) / 0.08)))
    return np.select([t <= T_HIT, t < 12.6, t < 28, t < 36], [t, slowing, np.full_like(t, T_FREEZE), rewind],
                     T_FIRE - 0.2 + np.maximum(0, t - 36.4))


data = json.loads((HERE / "events.json").read_text())
FRAMES = data["frames"]
T = np.arange(int(DUR * SR)) / SR
TAU = battle_time(T)
assert max(abs(battle_time(np.array([f / 30]))[0] - FRAMES[f]["tau"]) for f in range(len(FRAMES))) < 1e-6, "clock differs from the film"

ACTS = {"first": (0.0, 12.6), "rewind": (28.0, 36.4), "release": (36.4, 45.0)}
LOUD = {"first": 1.0, "rewind": 0.6, "release": 0.9}      # the rewind stays under the score
LAST = [e for e in data["events"] if e["kind"] == "boom" and e["size"] >= 45 and e["tau"] > T_FREEZE]  # seen only after the release
LAST_AT = min(e["tau"] for e in LAST)


def last_breath(tau):
    """Everything draws back before the last great blast, so that it lands."""
    return 1 - 0.45 * smooth((tau - (LAST_AT - 0.75)) / 0.55) * smooth((LAST_AT - tau) / 0.02)


def heard(act, e):
    """Loudness and left/right of an event from where the camera is when the clock passes it in this act."""
    t0, t1 = ACTS[act]
    span = range(int(t0 * 30), int(t1 * 30))
    f = FRAMES[min(span, key=lambda k: abs(FRAMES[k]["tau"] - e["tau"]))]
    d = np.array(e["p"]) - np.array(f["pos"])
    dist = float(np.linalg.norm(d))
    return min(1.0, 170 / (110 + dist)), float(np.dot(d, f["right"]) / (dist + 1e-9)) * 0.75


def effects():
    gun = cut(load("raw/cannon.mp3"), 0, 0.75, fade_out=0.4)
    enemy = cut(speed(load("raw/cannon.mp3", "lowpass=f=2600"), 0.72), 0, 0.8, fade_out=0.45)
    pd = cut(load("raw/pointdefence.mp3"), 0.1, 0.8, fade_out=0.3)
    slug = load("raw/slug.mp3")
    shellhit = cut(mk(2758), 0, 0.9, fade_out=0.5)
    big = [cut(mk(1704), 0.04, 4.5, fade_out=2.0), cut(mk(2777), 0, 4.5, fade_out=2.0), cut(mk(2800), 0, 3.2, fade_out=1.2), cut(mk(1705), 0.05, 2.9, fade_out=1.0)]
    mid = [cut(mk(1703), 0.04, 2.8, fade_out=1.4), cut(mk(2758), 0, 2.4, fade_out=1.2)]
    small = cut(mk(1690), 0.1, 1.2, fade_out=0.7)
    strike = [(cut(mk(1687), 0, 3.8, fade_out=1.5), 1.0), (cut(mk(774), 0.06, 4.0, fade_out=2.0), 0.9), (cut(mk(783), 0, 5.0, fade_out=2.5), 0.45)]
    tearing = cut(mk(2958), 0, 5.5, fade_in=0.2, fade_out=2.0)
    finale = cut(mk(2800), 0, 3.2, fade_out=1.4)
    rumble = level(loop(mk(2297, "lowpass=f=220"), 18.0), -34)

    out, blows = np.zeros((len(T), 2)), np.zeros((len(T), 2))
    for act, (t0, t1) in ACTS.items():
        bus, struck = np.zeros((int(24 * SR), 2)), np.zeros((int(24 * SR), 2))
        r = np.random.default_rng(5)
        put(bus, rumble, 0.0)
        for i, e in enumerate(data["events"]):
            rate = 1 + r.uniform(-0.09, 0.09)
            kind, tau, size = e["kind"], e["tau"], e["size"]
            if act == "first" and tau > T_FREEZE:
                continue
            if act == "release" and kind == "slugfire":     # placed by hand, with its charge
                continue
            g, pan = heard(act, e)
            if kind == "gun":
                put(bus, speed(gun, rate * (1.12 - 0.12 * size)), tau, 0.26 * size * g, pan)
            elif kind == "enemyfire":
                put(bus, speed(enemy, rate), tau, 0.2 * g, pan)
            elif kind == "pointdefence":
                put(bus, speed(pd, rate), tau, 0.11 * g, pan)
            elif kind == "shellhit":
                put(bus, speed(shellhit, rate * 1.15), tau, 0.13 * g, pan)
            elif kind == "boom":
                if size >= 25:
                    put(bus, speed(big[i % 4], rate * 0.92), tau, 0.9 * max(g, 0.4), pan * 0.6)
                    if act == "release" and e in LAST:
                        put(struck, speed(finale, 0.85), tau, 0.5, pan * 0.3)
                elif size >= 10:
                    put(bus, speed(mid[i % 2], rate), tau, 0.5 * g, pan)
                else:
                    put(bus, speed(small, rate), tau, 0.24 * g, pan)
            elif kind == "slughit":
                for x, a in strike:
                    put(struck, x, tau, 0.62 * a, pan * 0.3)
                put(bus, tearing, tau + 0.15, 0.4, 0.0)
            elif kind == "slugfire":
                put(bus, cut(slug, 1.72, 2.2, fade_out=1.0), tau, 0.8 * max(g, 0.2), pan * 0.5)
        # read the bus back through the picture's clock
        span = (T >= t0) & (T < t1)
        pos = TAU[span] * SR
        gate = gate_of(pos, t0, T[span])
        # everything else draws a breath just before the slug lands, going forward
        breath = 1 - 0.5 * smooth((pos / SR - 9.45) / 0.5) * smooth((10.0 - pos / SR) / 0.02) if act != "rewind" else 1.0
        if act == "release":
            breath = breath * last_breath(pos / SR)
        for c in (0, 1):
            out[span, c] += np.interp(pos, np.arange(len(bus)), bus[:, c]) * gate * LOUD[act] * breath
            blows[span, c] += np.interp(pos, np.arange(len(struck)), struck[:, c]) * gate * LOUD[act]
    # hold the big pile-ups down (3 to 1 above -15 dB) so they do not swallow the score
    env = np.sqrt(np.maximum(average((out ** 2).mean(axis=1), 0.12), 1e-12))
    out *= np.minimum(1.0, (10 ** (-15 / 20) / env) ** (2 / 3))[:, None]
    out += blows                                          # the slug's strike is left to be the biggest thing

    # the stillness: a low drone while the clock is stopped
    drone = load("raw/frozen.mp3")
    # two copies of different lengths, one an octave down, so no repeat can be picked out
    still = level(loop(drone[int(1.4 * SR):int(7.2 * SR)], 17.0, 2.0), -35) + level(loop(speed(drone[int(1.0 * SR):], 0.5), 17.0, 3.0), -36)
    env = smooth((np.arange(len(still)) / SR) / 1.2) * smooth((17.0 - np.arange(len(still)) / SR) / 1.6)
    put(out, still * env[:, None], 11.7)
    # time seizes and runs back
    put(out, cut(mk(774), 0.06, 2.4, fade_in=0.01, fade_out=0.2)[::-1], 28.35 - 2.4, 0.3)
    # the charge builds out of the stopped moment and the gun fires 0.2 s after time restarts
    put(out, cut(slug, 0.0, 1.72, fade_in=0.9, fade_out=0.02), 36.6 - 1.72, 0.26)
    put(out, cut(slug, 1.72, 2.28, fade_out=0.8), 36.6, 0.65)
    return out


def score(name):
    out = np.zeros((len(T), 2))
    if name == "none":
        return out
    take = level(load(f"raw/{name}.mp3"), -17)
    lead = 0.22 if name == "music_b" else 0.0             # puts a beat of its pulse on the strike at 10 s
    # act one and the rewind: the score is part of the world, so it stops and reverses with it
    for t0, t1, gain in ((0.0, 12.6, 1.0), (28.0, 36.0, 0.8)):
        span = (T >= t0) & (T < t1)
        pos = TAU[span] * SR
        gate = gate_of(pos, t0, T[span])
        edge = smooth((T[span] - t0) / 0.6) if t0 else np.ones(span.sum())
        for c in (0, 1):
            out[span, c] = np.interp(pos + lead * SR, np.arange(len(take)), take[:, c]) * gate * edge * gain
    # release: forward again, swelling into the strike at 39.1 s and ringing out at the end
    start = 18.0 if name == "music_a" else 19.972         # a stretch in full flight, a beat on the strike
    seg = take[int(start * SR): int((start + 8.6) * SR)].copy()
    t = 36.4 + np.arange(len(seg)) / SR
    env = (0.45 + 0.75 * smooth((t - 36.4) / 2.7)) * smooth((t - 36.4) / 0.3) * smooth((45.0 - t) / 1.6)
    env *= last_breath(T_FIRE - 0.2 + (t - 36.4))
    put(out, seg * env[:, None], 36.4)
    return out


def air(db, cutoff):
    """Muffled white noise wherever the picture's clock stops, so that stillness is not dead silence."""
    n = len(T)
    spec = np.fft.rfft(np.random.default_rng(11).standard_normal((n, 2)), axis=0)    # its own noise each side
    f = np.fft.rfftfreq(n, 1 / SR)
    shape = (1 / np.sqrt(1 + (f / cutoff) ** 4)) * (f ** 2 / (f ** 2 + 60 ** 2))
    x = level(np.fft.irfft(spec * shape[:, None], n, axis=0), db)
    # up as the sound drains into the freeze and away as the rewind takes over; again in each short stop after
    frozen = smooth((T - 11.7) / 1.2) * smooth((28.5 - T) / 0.7)
    stopped = 1 - np.clip(np.abs(np.gradient(TAU)) * SR / 0.18, 0, 1)
    stalls = average(stopped * ((T > 28.5) & (T < 36.4)), 0.25)
    return x * np.maximum(frozen, stalls)[:, None]


def write(path, x):
    """Bring to -17 LUFS and hold the peaks under -1 dB."""
    raw = np.clip(x / max(1.0, np.abs(x).max()), -1, 1).astype(np.float32).tobytes()
    pipe = ["ffmpeg", "-v", "info", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-i", "-"]
    seen = subprocess.run(pipe + ["-af", "ebur128", "-f", "null", "-"], input=raw, capture_output=True, check=True).stderr.decode()
    lufs = float(seen.rsplit("I:", 1)[1].split("LUFS")[0])
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-i", "-", "-af",
                    f"highpass=f=22,volume={-17 - lufs:.2f}dB,alimiter=limit=0.89:attack=3:release=120:level=false", "-ar", "48000", str(path)], input=raw, check=True)
    seen = subprocess.run(["ffmpeg", "-v", "info", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, check=True).stderr.decode()
    tail = seen.rsplit("Summary:", 1)[1]
    print(path.name, "loudness", tail.split("I:")[1].split("LUFS")[0].strip(), "LUFS, true peak", tail.split("Peak:")[1].split("dBFS")[0].strip(), "dB")


def main():
    name, out = sys.argv[1], Path(sys.argv[2]).resolve()
    fx, music = effects(), score(name)
    # the score makes room when something big goes off
    loud = np.sqrt(np.maximum(average((fx ** 2).mean(axis=1), 0.05), 0))
    duck = average(np.maximum(0.6, 1 / (1 + 0.5 * np.maximum(0, loud - 0.18) / 0.18)), 0.25)
    mix = fx + music * duck[:, None]
    mix += air(*(float(v) for v in sys.argv[3:5])) if len(sys.argv) > 4 else air(-31, 600)
    mix *= smooth((DUR - T) / 1.2)[:, None]            # the picture cuts mid-blast: ring down to nothing there
    out.parent.mkdir(parents=True, exist_ok=True)
    write(out, mix)


if __name__ == "__main__":
    main()
