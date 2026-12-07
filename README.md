# Hookblast

**v0.1.0**

Fast 2D free-for-all arena combat. Grenades. Grappling hooks. Momentum that actually sticks around.

## [▶ Play Now](https://hookblast.krxteam.com/)

![Hookblast gameplay — blob fighters blasting in a stone arena](docs/media/gameplay.png)

## What is this?

Hookblast is a quick little browser game where you swing, blast, and yeet yourself (and everyone else) around cute little arenas.

Controls are tiny. The chaos is not. Chain a hook swing into a grenade jump and suddenly you’re flying — or you miss and invent a new crater. Either way, it’s funny.

Play solo against bots, jump into **Quick Play**, or spin up a **private room** with friends.

> Easy to understand in seconds. Satisfying within minutes. Still making you look silly after hundreds of matches.

## How to play

First to the kill target wins. Don’t fall off the map. Do fall *on* people with style.

| Action | Keyboard / mouse | Controller |
| --- | --- | --- |
| Move | A / D | Left stick |
| Jump (ground or air) | Space | A |
| Aim | Mouse | Right stick |
| Grenade | Left click | RT |
| Hook | Right click | LT |

## What’s in the box

- Hook + grenade movement that rewards chaining momentum
- Bot matches when you just want to goof around
- Online **Quick Play** (public rooms; bots fill empty seats)
- **Private rooms** with a shareable lobby code
- Multiple arenas and a short results screen before the next round
- Keyboard/mouse and controller support

## Run it locally

Needs **Node.js 20+**.

```bash
npm install
npm run dev
```

Open the URL Vite prints. For online multiplayer locally:

```bash
npm run dev:online
```

That starts the match server and the game client together. `npm run dev` alone is offline / local-bot play.

## Want to help?

Yes please. You don’t need to be a netcode wizard.

- Play and file bugs / weird moments
- Map ideas, arena sketches, “this corner feels unfair” notes
- Art, UI polish, SFX, music
- Code, docs, or “I tried to run it and…” feedback

Open a GitHub issue and say hi. Beginners welcome — curiosity counts.

## Credits

Code is [MIT](LICENSE). Bundled assets keep their own licenses:

- Platform art: [Kenney](https://www.kenney.nl) New Platformer Pack (CC0)
- Gameplay audio adaptations: DDNet / Teeworlds samples ([CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)) — see [`public/audio/LICENSE-DDNET.txt`](public/audio/LICENSE-DDNET.txt)

---

## For tinkerers

Stack: TypeScript, Vite, PixiJS, Colyseus. Gameplay simulation lives in [`@hookblast/game-core`](packages/game-core/README.md); movement in [`@hookblast/physics`](packages/physics/README.md). Design notes: [`docs/DESIGN.md`](docs/DESIGN.md).

```bash
npm test
npm run build
npm run preview
```

**Offline static host (Cloudflare Workers):** `npm run deploy` serves `dist/` — no online multiplayer on this path.

**Online (VPS, Node 20+):** `npm install && npm run build && npm start` — serves the client, Colyseus, `/api/health`, and `/api/metrics` on `PORT` (default `8787`). Reverse-proxy the whole origin so WebSockets work. Optional: `docker build -t hookblast .` then `-p 8787:8787`.

If the client is hosted separately from the match server, set `VITE_MATCH_ORIGIN` (e.g. `https://games.example.com`).
