import {
  EMPTY_INPUT,
  ARENA_LIST,
  HookblastRoomState,
  MAX_INPUT_BATCH,
  MAX_ROOM_PLAYERS,
  PlayerStateSchema,
  RoomAuthority,
  generateRoomCode,
  sanitizePlayerName,
  writeSnapshotToRoomState,
  type ArenaId,
  type EntityId,
  type GameEvent,
  type LobbyPlayer,
  type PlayerInput,
  type RoomKind,
  type ServerPayload,
  type TickInputFrame,
} from '@hookblast/game-core';
import { Room, type Client } from 'colyseus';
import { z } from 'zod';
import { metrics } from './metrics';

const ROOM_CODES_KEY = 'hookblast:room-codes';
const RECONNECT_SECONDS = 10;
const EVENT_RING_CAPACITY = 512;
export const PUBLIC_WAIT_MS = 10_000;
export const PUBLIC_INTERMISSION_MS = 5_000;
const PUBLIC_KILL_TARGET = 15;

type HookblastClient = Client<{ userData: { playerId: EntityId } }>;

const finite = z.number().finite();
const inputSchema = z.object({
  epoch: z.number().int().nonnegative(),
  ackTick: z.number().int().nonnegative(),
  lastEventId: z.number().int().nonnegative().default(0),
  session: z.number().int().nonnegative().optional(),
  sample: z.object({
    sequence: z.number().int().nonnegative(),
    targetTick: z.number().int().nonnegative(),
    input: z.object({
      moveX: finite.min(-1).max(1),
      aimDirection: z.object({ x: finite.min(-1).max(1), y: finite.min(-1).max(1) }),
      aimDistance: finite.nonnegative().optional(),
      jump: z.boolean(),
      fire: z.boolean(),
      hook: z.boolean(),
    }),
  }),
  actions: z.array(z.object({
    actionId: z.number().int().positive(),
    targetTick: z.number().int().nonnegative(),
    kind: z.enum(['jump', 'fire', 'hook']),
    pressed: z.boolean(),
    aimDirection: z.object({ x: finite.min(-1).max(1), y: finite.min(-1).max(1) }),
    aimDistance: finite.nonnegative().optional(),
  })).max(MAX_INPUT_BATCH - 1),
});

const startSchema = z.object({
  arenaId: z.enum(['hookcrypt', 'skyline', 'foundry']),
  killTarget: z.number().int().min(1).max(50),
});

const pingSchema = z.object({ nonce: z.number().int().nonnegative(), clientSendMs: finite });
const replaySchema = z.object({ lastEventId: z.number().int().nonnegative() });

interface EventBatch {
  epoch: number;
  fromEventId: number;
  toEventId: number;
  events: GameEvent[];
}

export class MatchRoom extends Room<{ state: HookblastRoomState; client: HookblastClient }> {
  maxClients = MAX_ROOM_PLAYERS;
  maxMessagesPerSecond = 90;
  state = new HookblastRoomState();

  private authority!: RoomAuthority;
  private epoch = 0;
  private eventRing: GameEvent[] = [];
  private readonly wireInput = new Map<EntityId, PlayerInput>();
  private readonly lastActionId = new Map<EntityId, number>();
  private roomKind: RoomKind = 'private';
  private publicStartsAtMs = 0;
  private publicWaitStartedAtMs = 0;
  private publicIntermission = false;
  private publicStatus: 'waiting' | 'active' | null = null;
  private lastPublicArena: ArenaId | null = null;
  private nextPublicArena: ArenaId | null = null;

  async onCreate(options?: { kind?: RoomKind }): Promise<void> {
    metrics.rooms += 1;
    this.roomKind = options?.kind === 'public' ? 'public' : 'private';
    this.state.roomKind = this.roomKind;
    if (this.roomKind === 'public') {
      this.publicStatus = 'waiting';
      metrics.waitingPublicRooms += 1;
    }
    this.roomId = await this.allocateRoomCode();
    this.state.roomCode = this.roomId;
    if (this.roomKind === 'private') await this.setPrivate(true);
    this.setPatchRate(1000 / 60);
    this.authority = new RoomAuthority({
      now: () => performance.now(),
      send: (playerId, message) => this.sendToPlayer(playerId, message),
      broadcast: (message) => this.broadcastPayload(message),
    }, this.roomId);

    this.onMessage('start', startSchema, (client, message) => {
      if (this.roomKind === 'public') {
        client.send('error', { message: 'Public matches start automatically' });
        return;
      }
      const result = this.authority.start(client.userData!.playerId, message.arenaId as ArenaId, message.killTarget);
      if (!result.ok) client.send('error', { message: result.error });
      else void this.lock();
    });
    this.onMessage('input', inputSchema, (client, message) => {
      this.handleInputPacket(client, client.userData!.playerId, { ...message, lastEventId: message.lastEventId ?? 0 });
    });
    this.onMessage('ping', pingSchema, (client, message) => {
      const serverReceiveMs = performance.now();
      client.send('pong', {
        nonce: message.nonce,
        clientSendMs: message.clientSendMs,
        serverReceiveMs,
        serverSendMs: performance.now(),
      });
    });
    this.onMessage('resync.request', replaySchema, (client, message) => {
      this.sendCheckpoint(client, message.lastEventId);
    });
    this.onMessage('events.replay', replaySchema, (client, message) => {
      this.replayEvents(client, message.lastEventId);
    });

    // Callback only wakes monotonic authority. Authority decides 0..N fixed steps.
    this.setSimulationInterval(() => {
      const started = performance.now();
      const result = this.authority.wake();
      metrics.recordTick(performance.now() - started, 0, result.catchUpTicks, result.overloadRebased);
      this.tickPublicLifecycle(performance.now());
    }, 1000 / 60);
  }

  onJoin(client: HookblastClient, options?: { name?: string; avatarStyle?: string; avatarSeed?: string; themeId?: string }): void {
    const appearance = options?.avatarStyle && options?.avatarSeed
      ? { avatarStyle: options.avatarStyle, avatarSeed: options.avatarSeed, themeId: options.themeId }
      : undefined;
    const activePublicJoin = this.roomKind === 'public'
      && (this.authority.phase === 'countdown' || this.authority.phase === 'playing');
    const result = activePublicJoin
      ? this.authority.joinActive(sanitizePlayerName(options?.name ?? 'PLAYER'), appearance)
      : this.authority.join(sanitizePlayerName(options?.name ?? 'PLAYER'), appearance);
    if (!result.ok) {
      metrics.rejectedJoins += 1;
      throw new Error(result.error);
    }
    client.userData = { playerId: result.player.id };
    metrics.connections += 1;
    metrics.players += 1;
    if (this.roomKind === 'public') {
      metrics.publicHumans += 1;
      if (activePublicJoin) {
        metrics.publicMidMatchJoins += 1;
        if ('outcome' in result && result.outcome === 'bot-replaced') {
          metrics.publicBotReplacements += 1;
          metrics.publicBots = Math.max(0, metrics.publicBots - 1);
        }
      } else if (this.publicStartsAtMs === 0) {
        this.schedulePublicStart(PUBLIC_WAIT_MS);
      }
    }
    if (activePublicJoin) this.authority.finalizeActiveJoin(result.player);
    else this.authority.finalizeJoin(result.player);
    if (activePublicJoin && this.authority.humanCount >= MAX_ROOM_PLAYERS && !this.locked) void this.lock();
    this.tickPublicLifecycle(performance.now());
  }

  onDrop(client: HookblastClient): void {
    const playerId = client.userData?.playerId;
    if (playerId === undefined) return;
    const player = this.state.players.get(String(playerId));
    if (player) player.connected = false;
    // Release held state while the seat is reserved for reconnection. This
    // bypasses the sequence channel: injecting a synthetic input frame could be
    // rejected as stale (or bump the sequence past the reconnected client's).
    this.authority.releasePlayerInput(playerId);
    this.wireInput.set(playerId, { ...EMPTY_INPUT, aimDirection: { ...EMPTY_INPUT.aimDirection } });
    this.lastActionId.delete(playerId);
    this.allowReconnection(client, RECONNECT_SECONDS).catch(() => undefined);
  }

  onReconnect(client: HookblastClient): void {
    const playerId = client.userData?.playerId;
    if (playerId === undefined) return;
    const player = this.state.players.get(String(playerId));
    if (player) player.connected = true;
    // Fresh input session: the client resumes a new sequence range and every
    // frame from before the drop is discarded by the authority.
    this.authority.reconnect(playerId);
    this.wireInput.set(playerId, { ...EMPTY_INPUT, aimDirection: { ...EMPTY_INPUT.aimDirection } });
    this.lastActionId.delete(playerId);
    this.sendCheckpoint(client, Math.max(0, this.state.nextEventId - 1));
  }

  onLeave(client: HookblastClient): void {
    const playerId = client.userData?.playerId;
    metrics.connections = Math.max(0, metrics.connections - 1);
    if (playerId === undefined) return;
    metrics.players = Math.max(0, metrics.players - 1);
    if (this.roomKind === 'public') metrics.publicHumans = Math.max(0, metrics.publicHumans - 1);
    this.authority.disconnect(playerId);
    this.wireInput.delete(playerId);
    this.lastActionId.delete(playerId);
    if (
      this.roomKind === 'public'
      && (this.authority.phase === 'countdown' || this.authority.phase === 'playing')
      && this.authority.humanCount < MAX_ROOM_PLAYERS
      && this.locked
    ) void this.unlock();
  }

  onDispose(): void {
    metrics.rooms = Math.max(0, metrics.rooms - 1);
    if (this.publicStatus === 'waiting') metrics.waitingPublicRooms = Math.max(0, metrics.waitingPublicRooms - 1);
    if (this.publicStatus === 'active') {
      metrics.activePublicMatches = Math.max(0, metrics.activePublicMatches - 1);
      metrics.publicBots = Math.max(0, metrics.publicBots - this.authority.botCount);
    }
    void this.presence.srem(ROOM_CODES_KEY, this.roomId);
  }

  private async allocateRoomCode(): Promise<string> {
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const code = generateRoomCode(4);
      if (!(await this.presence.sismember(ROOM_CODES_KEY, code))) {
        await this.presence.sadd(ROOM_CODES_KEY, code);
        return code;
      }
    }
    throw new Error('Could not allocate room code');
  }

  private playerClient(playerId: EntityId): HookblastClient | undefined {
    return this.clients.find((client) => client.userData?.playerId === playerId);
  }

  private sendToPlayer(playerId: EntityId, message: ServerPayload): void {
    const client = this.playerClient(playerId);
    if (!client) return;
    if (message.type === 'match.start' && this.state.matchEpoch !== message.eventEpoch) {
      this.epoch = message.eventEpoch;
      this.eventRing = [];
      this.lastActionId.clear();
      this.wireInput.clear();
      for (const player of this.authority.players) {
        this.wireInput.set(player.id, { ...EMPTY_INPUT, aimDirection: { ...EMPTY_INPUT.aimDirection } });
      }
      writeSnapshotToRoomState(this.state, message.snapshot, {
        phase: this.authority.phase,
        matchEpoch: message.eventEpoch,
        serverNowMs: message.serverNowMs ?? performance.now(),
        tickOriginMs: message.tickOriginMs ?? this.authority.tickOriginMs,
      });
      this.applyActionCursors();
    }
    this.deliverPayload(client, message);
  }

  private broadcastPayload(message: ServerPayload): void {
    if (message.type === 'match.end' && this.roomKind === 'public') this.beginPublicIntermission();
    if (message.type === 'state' || message.type === 'match.start' || message.type === 'match.end') {
      const snapshot = message.snapshot;
      const epoch = message.eventEpoch;
      this.epoch = epoch;
      writeSnapshotToRoomState(this.state, snapshot, {
        phase: message.type === 'match.end' ? 'results' : this.authority.phase,
        matchEpoch: epoch,
        serverNowMs: message.serverNowMs ?? performance.now(),
        tickOriginMs: message.tickOriginMs ?? this.authority.tickOriginMs,
      });
      this.applyActionCursors();
      metrics.recordSnapshot(JSON.stringify(snapshot).length);
      if (message.type === 'state' && message.events.length > 0) this.publishEvents(message.events);
    }

    if (message.type === 'lobby') {
      this.syncLobby(message.players, message.hostId, message.settings);
      if (this.roomKind === 'private' && this.locked) void this.unlock();
      return;
    }
    if (message.type === 'state') return;
    for (const client of this.clients) this.deliverPayload(client, message);
  }

  private deliverPayload(client: HookblastClient, message: ServerPayload): void {
    switch (message.type) {
      case 'welcome':
        client.send('welcome', message);
        return;
      case 'match.start':
        client.send('match.start', {
          localPlayerId: message.localPlayerId,
          eventEpoch: message.eventEpoch,
          snapshot: message.snapshot,
          ...(message.inputSession === undefined ? {} : { inputSession: message.inputSession }),
        }, { afterNextPatch: true });
        return;
      case 'match.end':
        client.send('match.end', {
          snapshot: message.snapshot,
          results: message.results,
          eventEpoch: message.eventEpoch,
          ...(this.nextPublicArena ? { nextArenaId: this.nextPublicArena } : {}),
        }, { afterNextPatch: true });
        return;
      case 'resync.full':
        client.send('resync.full', message);
        return;
      case 'inputTiming':
        client.send('inputTiming', message);
        return;
      case 'remote_input':
        client.send('remote_input', message);
        return;
      case 'error':
        client.send('error', message);
        return;
      case 'lobby':
      case 'state':
        return;
    }
  }

  private syncLobby(players: LobbyPlayer[], hostId: EntityId, settings?: { arenaId: ArenaId; killTarget: number }): void {
    this.state.phase = 'lobby';
    this.state.roomKind = this.roomKind;
    this.state.startsAtMs = this.publicStartsAtMs;
    this.state.serverNowMs = performance.now();
    this.state.hostId = hostId;
    if (settings) {
      this.state.arenaId = settings.arenaId;
      this.state.killTarget = settings.killTarget;
    }
    const live = new Set(players.map((player) => String(player.id)));
    for (const key of [...this.state.players.keys()]) if (!live.has(key)) this.state.players.delete(key);
    for (const lobbyPlayer of players) {
      const key = String(lobbyPlayer.id);
      let player = this.state.players.get(key);
      if (!player || !(player instanceof PlayerStateSchema)) {
        player = new PlayerStateSchema();
        this.state.players.set(key, player);
      }
      player.id = lobbyPlayer.id;
      player.name = lobbyPlayer.name;
      player.color = lobbyPlayer.color;
      player.avatarStyle = lobbyPlayer.appearance.avatarStyle;
      player.avatarSeed = lobbyPlayer.appearance.avatarSeed;
      player.connected = true;
      player.isBot = lobbyPlayer.isBot ?? false;
    }
    this.state.stateRevision += 1;
  }

  private schedulePublicStart(delayMs: number): void {
    const now = performance.now();
    this.publicStartsAtMs = now + delayMs;
    this.publicWaitStartedAtMs = now;
    this.state.startsAtMs = this.publicStartsAtMs;
    this.state.serverNowMs = now;
  }

  private beginPublicIntermission(): void {
    const bots = this.authority.botCount;
    if (this.publicStatus === 'active') metrics.activePublicMatches = Math.max(0, metrics.activePublicMatches - 1);
    metrics.publicBots = Math.max(0, metrics.publicBots - bots);
    metrics.waitingPublicRooms += 1;
    this.publicStatus = 'waiting';
    this.publicIntermission = true;
    const nextArena = this.pickNextPublicArena();
    this.nextPublicArena = nextArena;
    this.lastPublicArena = nextArena;
    this.authority.settings = { ...this.authority.settings, arenaId: nextArena };
    this.schedulePublicStart(PUBLIC_INTERMISSION_MS);
  }

  private pickNextPublicArena(): ArenaId {
    const choices = ARENA_LIST.filter((arena) => arena.id !== this.lastPublicArena);
    return (choices[Math.floor(Math.random() * choices.length)] ?? ARENA_LIST[0]!).id;
  }

  private tickPublicLifecycle(now: number): void {
    if (this.roomKind !== 'public' || this.authority.phase !== 'lobby' || this.authority.humanCount === 0) return;
    if (this.publicStartsAtMs === 0) this.schedulePublicStart(PUBLIC_WAIT_MS);
    const fullOfHumans = this.authority.humanCount >= MAX_ROOM_PLAYERS;
    if ((!this.publicIntermission && fullOfHumans) || now >= this.publicStartsAtMs) {
      this.startPublicRound(now);
      return;
    }
    if (this.locked) void this.unlock();
  }

  private startPublicRound(now: number): void {
    const hostId = this.authority.players.find((player) => !player.isBot)?.id;
    if (hostId === undefined) return;
    this.authority.fillWithBots(MAX_ROOM_PLAYERS);
    const arenaId = this.nextPublicArena ?? this.pickNextPublicArena();
    this.nextPublicArena = null;
    const result = this.authority.start(hostId, arenaId, PUBLIC_KILL_TARGET);
    if (!result.ok) return;

    this.lastPublicArena = arenaId;
    this.publicIntermission = false;
    this.publicStartsAtMs = 0;
    this.state.startsAtMs = 0;
    if (this.publicStatus === 'waiting') metrics.waitingPublicRooms = Math.max(0, metrics.waitingPublicRooms - 1);
    this.publicStatus = 'active';
    metrics.activePublicMatches += 1;
    metrics.publicBots += this.authority.botCount;
    metrics.publicMatchesStarted += 1;
    metrics.publicWaitMs += Math.max(0, now - this.publicWaitStartedAtMs);
    if (this.authority.humanCount >= MAX_ROOM_PLAYERS) void this.lock();
    else if (this.locked) void this.unlock();
  }

  private handleInputPacket(
    client: HookblastClient,
    playerId: EntityId,
    packet: z.infer<typeof inputSchema>,
  ): void {
    if (packet.epoch !== this.epoch) return;
    const sample = packet.sample;
    const held = this.wireInput.get(playerId) ?? { ...EMPTY_INPUT, aimDirection: { ...EMPTY_INPUT.aimDirection } };
    const frames: TickInputFrame[] = [];
    const currentTick = this.authority.simulation?.currentTick ?? 0;
    // Frames from a superseded connection never advance the wire held-state or
    // action cursor; they are dropped before touching room-level mirrors.
    if (packet.session !== undefined) {
      const activeSession = this.authority.simulation?.inputSessionFor(playerId) ?? 0;
      if (activeSession > 0 && packet.session !== activeSession) return;
    }
    let nextTick = currentTick + 1;
    let latestAction = this.lastActionId.get(playerId) ?? 0;
    let acceptedActions = 0;

    for (const action of [...packet.actions].sort((a, b) => a.actionId - b.actionId)) {
      if (action.actionId <= latestAction) continue;
      latestAction = action.actionId;
      if (action.targetTick < currentTick - 8 || action.targetTick > currentTick + 8 || acceptedActions >= 4) continue;
      held[action.kind] = action.pressed;
      held.aimDirection = { ...action.aimDirection };
      held.aimDistance = action.aimDistance;
      const targetTick = Math.max(nextTick, action.targetTick);
      frames.push({
        intendedTick: targetTick,
        sequence: Math.floor(action.actionId / 4),
        input: { ...held, moveX: sample.input.moveX, aimDirection: { ...held.aimDirection } },
      });
      nextTick = targetTick + 1;
      acceptedActions += 1;
    }

    const finalInput: PlayerInput = { ...sample.input, aimDirection: { ...sample.input.aimDirection } };
    const lastFrame = frames.at(-1);
    const needsFinalState = !lastFrame
      || lastFrame.input.jump !== finalInput.jump
      || lastFrame.input.fire !== finalInput.fire
      || lastFrame.input.hook !== finalInput.hook
      || sample.targetTick >= nextTick;
    if (needsFinalState) {
      frames.push({ intendedTick: Math.max(sample.targetTick, nextTick), sequence: sample.sequence, input: finalInput });
    }
    // Stamp the packet's session so the authority can drop frames from a
    // superseded connection even when their sequence looks newer.
    if (packet.session !== undefined && frames.length > 0) {
      for (const frame of frames) frame.session = packet.session;
    }
    this.wireInput.set(playerId, finalInput);
    this.lastActionId.set(playerId, latestAction);
    this.authority.handleInput(playerId, packet.ackTick, frames);

    const playing = this.authority.phase === 'countdown' || this.authority.phase === 'playing';
    if (playing && frames.length > 0) {
      this.broadcast('remote_input', {
        epoch: packet.epoch,
        playerId,
        frames,
      }, { except: client });
    }
  }

  private applyActionCursors(): void {
    for (const [playerId, actionId] of this.lastActionId) {
      const player = this.state.players.get(String(playerId));
      if (player) player.lastActionId = actionId;
    }
  }

  private publishEvents(events: GameEvent[]): void {
    this.eventRing.push(...events);
    if (this.eventRing.length > EVENT_RING_CAPACITY) this.eventRing.splice(0, this.eventRing.length - EVENT_RING_CAPACITY);
    const batch: EventBatch = {
      epoch: this.epoch,
      fromEventId: events[0]!.id,
      toEventId: events.at(-1)!.id,
      events,
    };
    this.broadcast('events', batch);
  }

  private replayEvents(client: HookblastClient, lastEventId: number): void {
    const first = this.eventRing[0]?.id ?? this.state.nextEventId;
    if (lastEventId + 1 < first) {
      this.sendCheckpoint(client, lastEventId);
      return;
    }
    const events = this.eventRing.filter((event) => event.id > lastEventId);
    if (events.length === 0) return;
    client.send('events', {
      epoch: this.epoch,
      fromEventId: events[0]!.id,
      toEventId: events.at(-1)!.id,
      events,
    } satisfies EventBatch);
  }

  private sendCheckpoint(client: HookblastClient, _lastEventId: number): void {
    const payload = this.authority.createResyncPayload();
    if (payload?.type === 'resync.full') {
      client.send('resync.full', payload);
      return;
    }
    client.send('checkpoint', {
      epoch: this.epoch,
      stateRevision: this.state.stateRevision,
      lastEventId: Math.max(0, this.state.nextEventId - 1),
    }, { afterNextPatch: true });
  }
}
