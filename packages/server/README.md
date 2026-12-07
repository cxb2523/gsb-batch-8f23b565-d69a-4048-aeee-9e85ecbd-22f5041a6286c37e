# `@hookblast/server`

Colyseus match server for Hookblast. Serves the built client (`dist/`), WebSocket rooms, `/api/health`, and `/api/metrics`.

```bash
# from repo root
npm run dev:online   # server + Vite
npm start            # production-style: build first, then start this workspace
```

Default listen: `HOST` / `PORT` (defaults `0.0.0.0` / `8787`).

## Online manual checklist

Use after `npm run dev:online` with two browsers (or one + network throttle).

1. **Local feel** — Self movement/jump/hook should feel close to offline; no constant rubber-banding.
2. **Remote motion** — Other players should slide continuously (not stutter) between snapshots.
3. **Edges** — Jump / fire / hook press edges still register under catch-up (not lost to latest-only input).
4. **Grenades** — Local grenades should not duplicate/flicker on reconcile. Local nade boom should feel near-offline from prediction; no double blast when auth catches up.
5. **FX timing** — Death/hit audio/VFX should not lead remote body motion by a full interp delay.
6. **RTT throttle** — Chrome DevTools Network: add 80–150 ms latency; pred depth stays bounded; no runaway desync.
7. **Countdown** — No huge prediction burst during countdown; clocks arm when the match starts playing.
8. **ESC settings** — ESC opens settings without disconnecting; match continues for others; Resume returns; Leave Room is explicit.
9. **Server health** — `GET http://127.0.0.1:8787/api/health` reports `ok: true` while online.
10. **Idle / close** — Closing a tab removes the player from lobby; unexpected disconnect returns to ONLINE with an error.
