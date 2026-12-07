"""Listening page for how much muffled noise fills the stillness: python sound/air_page.py   (-> video-air/)
Make the versions first: python sound/mix.py music_b sound/out/air_a.wav -36 600   (b: -31 600, c: -31 250)"""
import audition

audition.main(
    OUT=audition.ROOT / "video-air",
    MIXES=[("air_before", "Before (silent)"), ("air_a", "A: faint"), ("air_b", "B: medium"), ("air_c", "C: medium, deeper")],
    TAKES=[],
    SHOTS=[(10.5, "Into the freeze"), (18, "Time stopped"), (26, "Into the rewind"), (34, "The short stops")],
    title="Frozen Battle: noise in the silence",
    intro="Muffled noise now fills the places where time stops. Pick a version, then play; switching keeps your place.",
    first=2,
)
