import { describe, expect, it } from 'vitest';
import { Simulation } from './Simulation';
import { DT, TUNING } from './config';
import { Grenade } from './entities';
import { framesFromInputs, type PlayerInput } from './input';
import { step } from './testStep';
import { DeathmatchMode } from './modes/DeathmatchMode';

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ moveX: 0, aimDirection: { x: 1, y: 0 }, jump: false, fire: false, hook: false, ...overrides });

describe('movement simulation', () => {
  it('constructs selected arenas with Hookcrypt as default', () => {
    expect(new Simulation().arena.id).toBe('hookcrypt');
    expect(new Simulation('skyline').arena.id).toBe('skyline');
  });

  it('accelerates and jumps from terrain', () => {
    const sim = new Simulation(); const p = sim.addPlayer({ x: 800, y: 820 });
    for (let i = 0; i < 10; i++) step(sim, new Map([[p.id, input({ moveX: 1 })]]));
    expect(p.velocity.x).toBeGreaterThan(0);
    for (let i = 0; i < 120 && !p.grounded; i++) step(sim, new Map([[p.id, input()]]));
    expect(p.grounded).toBe(true);
    const groundJump = step(sim, new Map([[p.id, input({ jump: true })]]));
    expect(p.velocity.y).toBeLessThan(-500);
    expect(groundJump.events).toContainEqual(expect.objectContaining({ type: 'jump', jumpKind: 'ground' }));
    step(sim, new Map([[p.id, input({ jump: false })]]));
    const airJump = step(sim, new Map([[p.id, input({ jump: true })]]));
    expect(airJump.events).toContainEqual(expect.objectContaining({ type: 'jump', jumpKind: 'air' }));
  });

  it('awards kills, resets victim streak, and respawns', () => {
    const sim = new Simulation();
    const attacker = sim.addPlayer({ x: 700, y: 800 }, 'A');
    const victim = sim.addPlayer({ x: 760, y: 800 }, 'B');
    victim.streak = 4;
    sim.start(new DeathmatchMode(15));
    sim.grenades.push(new Grenade(99, attacker.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    step(sim, new Map([[attacker.id, input()], [victim.id, input()]]));
    const combatEvents = sim.drainEvents();
    expect(victim.alive).toBe(false);
    expect(attacker.kills).toBe(1);
    expect(attacker.streak).toBe(1);
    expect(victim.streak).toBe(0);
    expect(combatEvents).toContainEqual(expect.objectContaining({ type: 'kill', killerId: attacker.id, victimId: victim.id }));
    for (let i = 0; i < 90; i++) step(sim, new Map([[attacker.id, input()], [victim.id, input()]]));
    expect(victim.alive).toBe(true);
    expect(victim.health).toBe(100);
  });

  it('ends deathmatch when target is reached', () => {
    const sim = new Simulation(); const a = sim.addPlayer({ x: 700, y: 800 }, 'A'); const b = sim.addPlayer({ x: 760, y: 800 }, 'B');
    const mode = new DeathmatchMode(1); sim.start(mode);
    sim.grenades.push(new Grenade(99, a.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    step(sim, new Map([[a.id, input()], [b.id, input()]]));
    expect(mode.isMatchOver()).toBe(true);
    expect(mode.getResults(sim.modeContext()).winnerId).toBe(a.id);
  });

  it.each([100, 1])('own grenade adds boosted impulse without momentum loss or self-damage at %i health', (health) => {
    const sim = new Simulation(); const p = sim.addPlayer({ x: 800, y: 800 }); p.velocity.x = 300; p.health = health;
    sim.grenades.push(new Grenade(99, p.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    step(sim, new Map([[p.id, input()]]));
    expect(p.velocity.x).toBeGreaterThan(300);
    expect(p.health).toBe(health);
    expect(p.alive).toBe(true);
    expect(sim.drainEvents().filter((event) => event.type === 'hit' || event.type === 'death')).toEqual([]);
  });

  it('enemy grenade still damages and emits a hit event', () => {
    const sim = new Simulation(); const attacker = sim.addPlayer({ x: 700, y: 800 }); const victim = sim.addPlayer({ x: 820, y: 800 });
    sim.grenades.push(new Grenade(99, attacker.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    step(sim, new Map([[attacker.id, input()], [victim.id, input()]]));
    expect(victim.health).toBeLessThan(100);
    expect(sim.drainEvents().some((event) => event.type === 'hit' && event.playerId === victim.id)).toBe(true);
  });

  it('prediction policy keeps remote collision bodies but excludes remote combat authority', () => {
    const sim = new Simulation('skyline');
    const owner = sim.addPlayer({ x: 1_000, y: 700 }, 'OWNER');
    const proxy = sim.addPlayer({ x: 1_030, y: 700 }, 'PROXY');
    owner.velocity.x = 1_000;

    sim.step(framesFromInputs([
      [owner.id, input()],
      [proxy.id, input({ fire: true })],
    ], 1), DT, { predictionOwnerId: owner.id });

    expect(owner.position.x).toBeLessThan(proxy.position.x);
    expect(Math.hypot(owner.position.x - proxy.position.x, owner.position.y - proxy.position.y)).toBeGreaterThanOrEqual(27.99);
    expect(sim.grenades).toHaveLength(0);

    sim.grenades.push(new Grenade(99, owner.id, { ...proxy.position }, { x: 0, y: 0 }, DT / 2));
    sim.step(framesFromInputs([[owner.id, input()], [proxy.id, input()]], 2), DT, { predictionOwnerId: owner.id });
    expect(proxy.health).toBe(100);
    expect(proxy.alive).toBe(true);
  });

  it('enemy blast against spawn protection emits shield feedback without damage', () => {
    const sim = new Simulation(); const attacker = sim.addPlayer({ x: 700, y: 800 }); const victim = sim.addPlayer({ x: 820, y: 800 });
    victim.invulnerability = 1;
    sim.grenades.push(new Grenade(99, attacker.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    step(sim, new Map([[attacker.id, input()], [victim.id, input()]]));
    expect(victim.health).toBe(100);
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'shieldHit', playerId: victim.id, attackerId: attacker.id }));
  });

  it('fires a TeeWorlds-speed grenade without inheriting shooter velocity', () => {
    const sim = new Simulation(); const player = sim.addPlayer({ x: 800, y: 800 });
    player.velocity.x = 400;
    step(sim, new Map([[player.id, input({ aimDirection: { x: 0, y: -1 }, fire: true })]]));
    expect(sim.grenades).toHaveLength(1);
    expect(sim.grenades[0].velocity.x).toBe(0);
    expect(sim.grenades[0].velocity.y).toBeCloseTo(-TUNING.grenade.speed + TUNING.grenade.gravity * DT);
  });

  it('explodes immediately when swept trajectory reaches an enemy', () => {
    const sim = new Simulation(); const attacker = sim.addPlayer({ x: 600, y: 800 }); const victim = sim.addPlayer({ x: 700, y: 800 });
    const inputs = new Map([[attacker.id, input({ fire: true })], [victim.id, input()]]);
    for (let tick = 0; tick < 8 && sim.explosions.length === 0; tick += 1) step(sim, inputs);
    expect(sim.explosions).toHaveLength(1);
    expect(sim.grenades).toHaveLength(0);
    expect(victim.health).toBeLessThan(100);
  });

  it('uses full inner blast force, linear falloff, and zero force outside radius', () => {
    const impulseAt = (distance: number): number => {
      const sim = new Simulation(); const owner = sim.addPlayer({ x: 800, y: 600 });
      sim.grenades.push(new Grenade(99, owner.id, { x: 800 - distance, y: 600 }, { x: 0, y: 0 }, DT / 2));
      step(sim, new Map([[owner.id, input()]]));
      return owner.velocity.x;
    };
    expect(impulseAt(TUNING.grenade.explosionInnerRadius)).toBeCloseTo(
      TUNING.grenade.impulse * TUNING.grenade.selfImpulseMultiplier,
      1,
    );
    const midpoint = (TUNING.grenade.explosionInnerRadius + TUNING.grenade.explosionRadius) / 2;
    expect(impulseAt(midpoint)).toBeCloseTo(
      TUNING.grenade.impulse * 0.5 * TUNING.grenade.selfImpulseMultiplier,
      1,
    );
    expect(impulseAt(TUNING.grenade.explosionRadius + 1)).toBe(0);
  });

  it('keeps owner immune when an older grenade explodes after respawn', () => {
    const sim = new Simulation(); const owner = sim.addPlayer({ x: 800, y: 800 });
    const respawnPoint = sim.arena.spawnPoints[0];
    sim.grenades.push(new Grenade(99, owner.id, respawnPoint, { x: 0, y: 0 }, DT * 2));
    owner.alive = false; owner.respawnTimer = DT / 2;
    step(sim, new Map([[owner.id, input()]]));
    expect(owner.alive).toBe(true);
    owner.health = 1; owner.invulnerability = 0;
    sim.drainEvents();
    step(sim, new Map([[owner.id, input()]]));
    expect(owner.health).toBe(1);
    expect(owner.alive).toBe(true);
    expect(sim.drainEvents().filter((event) => event.type === 'hit' || event.type === 'death')).toEqual([]);
  });

  it('hook attaches to geometry and release preserves velocity', () => {
    const sim = new Simulation('foundry'); const p = sim.addPlayer({ x: 800, y: 500 }); p.velocity.x = 250;
    step(sim, new Map([[p.id, input({ aimDirection: { x: 0, y: -1 }, hook: true })]]));
    expect(p.hook).toBeDefined();
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'hookLaunch', playerId: p.id }));
    const speed = Math.hypot(p.velocity.x, p.velocity.y);
    step(sim, new Map([[p.id, input({ hook: false })]]));
    expect(p.hook).toBeUndefined();
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'hookRelease', playerId: p.id }));
    expect(Math.hypot(p.velocity.x, p.velocity.y)).toBeGreaterThan(speed * 0.8);
  });

  it('treats falling as one uncredited death followed by normal respawn', () => {
    const sim = new Simulation('skyline');
    const victim = sim.addPlayer({ x: 600, y: sim.arena.fallDeathY + 1 }, 'FALLER');
    const opponent = sim.addPlayer(sim.arena.spawnPoints[1], 'OPPONENT');
    const mode = new DeathmatchMode(15);
    sim.start(mode);
    victim.streak = 4;

    step(sim, new Map([[victim.id, input()], [opponent.id, input()]]));

    expect(victim.alive).toBe(false);
    expect(victim.deaths).toBe(1);
    expect(victim.streak).toBe(0);
    expect(opponent.kills).toBe(0);
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'death', victimId: victim.id, killerId: undefined }));

    step(sim, new Map([[victim.id, input()], [opponent.id, input()]]));
    expect(victim.deaths).toBe(1);
    for (let tick = 0; tick < 90; tick += 1) step(sim, new Map([[victim.id, input()], [opponent.id, input()]]));
    expect(victim.alive).toBe(true);
    expect(victim.position).toEqual(sim.arena.spawnPoints[0]);
  });

  it('allows running off Foundry edges into a fall death', () => {
    const sim = new Simulation('foundry');
    const player = sim.addPlayer({ x: 960, y: 1166 }, 'RUNNER');

    for (let tick = 0; tick < 120 && player.alive; tick += 1) {
      step(sim, new Map([[player.id, input({ moveX: 1 })]]));
    }

    expect(player.alive).toBe(false);
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'death', victimId: player.id, killerId: undefined }));
  });

  it('allows hook recovery below old Skyline death height', () => {
    const sim = new Simulation('skyline');
    const player = sim.addPlayer({ x: 1350, y: 1640 }, 'RECOVERING');
    sim.start(new DeathmatchMode(15));

    for (let tick = 0; tick < 4; tick += 1) {
      step(sim, new Map([[player.id, input({ aimDirection: { x: 0, y: -1 }, hook: true })]]));
    }

    expect(player.alive).toBe(true);
    expect(player.hook?.phase).toBe('attached');
    expect(player.deaths).toBe(0);
  });
});
