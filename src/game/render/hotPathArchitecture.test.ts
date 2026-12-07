import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const steadyStateFiles = [
  './ArenaBackdrop.ts',
  './ArenaView.ts',
  './CharacterRig.ts',
  './GrenadeView.ts',
  './HookView.ts',
  './PlayerPlate.ts',
  './PlayerEmote.ts',
  './PlayerView.ts',
  './ShieldView.ts',
  './StreakView.ts',
];

describe('render hot-path architecture', () => {
  it('does not clear and rebuild vector geometry during steady-state rendering', () => {
    for (const relativePath of steadyStateFiles) {
      const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
      expect(source, relativePath).not.toMatch(/\.clear\(\)/);
    }
  });

  it('uses ring/free-list operations instead of shifting hot particle and trail arrays', () => {
    for (const relativePath of ['./GrenadeView.ts', './ParticleSystem.ts']) {
      const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
      expect(source, relativePath).not.toMatch(/\.shift\(\)/);
    }
  });

  it('recreates cached player views when self ownership changes', () => {
    const source = readFileSync(new URL('../Renderer.ts', import.meta.url), 'utf8');
    expect(source).toContain('view.isSelf !== isSelf');
    expect(source).toContain("document.fonts.load('700 11px Fredoka')");
  });

  it('does not emit continuous streak particles from the renderer hot path', () => {
    const source = readFileSync(new URL('../Renderer.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('emitStreakFlame');
  });

  it('splits streak glow behind the rig and accents in front', () => {
    const source = readFileSync(new URL('./PlayerView.ts', import.meta.url), 'utf8');
    expect(source).toContain('this.streak.rear,');
    expect(source).toMatch(/this\.streak\.rear,[\s\S]*this\.shield,[\s\S]*this\.rig,[\s\S]*this\.streak\.front,[\s\S]*this\.plate/);
  });

  it('creates the shared streak glow only during renderer initialization', () => {
    const renderer = readFileSync(new URL('../Renderer.ts', import.meta.url), 'utf8');
    const streak = readFileSync(new URL('./StreakView.ts', import.meta.url), 'utf8');
    expect(renderer).toContain('createStreakGlowTexture(this.app.renderer)');
    expect(streak).toContain("sprite.blendMode = 'add'");
    expect(streak).not.toMatch(/update\([\s\S]*new (Graphics|Sprite|Container)/);
  });

  it('renders the emote above front accents, plate, and self chevron', () => {
    const source = readFileSync(new URL('./PlayerView.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/this\.streak\.front,[\s\S]*this\.plate,[\s\S]*this\.container\.addChild\(this\.emote\)/);
    expect(source).toMatch(/this\.container\.addChild\(this\.chevron\);[\s\S]*this\.container\.addChild\(this\.emote\)/);
  });

  it('keeps KO cloud deterministic and inside preallocated effects', () => {
    const source = readFileSync(new URL('./EffectsLayer.ts', import.meta.url), 'utf8');
    const start = source.indexOf('private spawnDeath');
    const end = source.indexOf('private spawnRing', start);
    const spawnDeath = source.slice(start, end);
    expect(spawnDeath).not.toContain('Math.random');
    expect(spawnDeath).not.toContain('spawnTimed');
    expect(spawnDeath).not.toContain('particles.spawnBurst');
    expect(spawnDeath).not.toContain('spawnCartoon');
    expect(source).toContain('DEATH_CLOUD_POOL_SIZE');
  });

  it('renders KO cloud above grenade and glow effects', () => {
    const source = readFileSync(new URL('../Renderer.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/this\.effects\.cartoonLayer,[\s\S]*this\.glowLayer,[\s\S]*this\.effects\.deathOverlayLayer,[\s\S]*this\.hitmark/);
  });

  it('uses two reusable Kenney tiling sprites for the Y-death floor', () => {
    const arena = readFileSync(new URL('./ArenaView.ts', import.meta.url), 'utf8');
    const renderer = readFileSync(new URL('../Renderer.ts', import.meta.url), 'utf8');
    const updateStart = arena.indexOf('updateCamera(');
    const updateEnd = arena.indexOf('private syncDeathTileScale', updateStart);
    const update = arena.slice(updateStart, updateEnd);
    expect(renderer).toContain("getKenneyTileTexture(kenneySheet, 'lava_top')");
    expect(renderer).toContain("getKenneyTileTexture(kenneySheet, 'lava')");
    expect(arena.match(/new TilingSprite/g)).toHaveLength(2);
    expect(update).not.toMatch(/new (TilingSprite|Sprite|Graphics|Container)/);
    expect(arena).not.toContain('GraphicsContext');
  });

  it('renders lava in front of players and grenades but behind combat feedback', () => {
    const source = readFileSync(new URL('../Renderer.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/this\.playerLayer,[\s\S]*this\.grenadeLayer,[\s\S]*this\.arenaView\.deathOverlayLayer,[\s\S]*this\.effects\.cartoonLayer,[\s\S]*this\.glowLayer/);
  });
});
