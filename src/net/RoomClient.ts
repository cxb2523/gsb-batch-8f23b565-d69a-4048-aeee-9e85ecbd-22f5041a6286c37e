import { Client, type Room } from '@colyseus/sdk';
import {
  HookblastRoomState,
  isValidRoomCode,
  normalizeRoomCode,
  roomStateToSnapshot,
  type ArenaId,
  type ActionCommand,
  type GameEvent,
  type PlayerInput,
  type ServerMessage,
  type SimulationTick,
  type TickInputFrame,
  type PlayerAppearance,
  type RoomKind,
} from '@hookblast/game-core';

export interface ClockSample {
  clientSendMs: number;
  serverReceiveMs: number;
  serverSendMs: number;
  clientReceiveMs: number;
}

export interface RoomClientHandlers {
  onMessage: (message: ServerMessage) => void;
  onClose?: () => void;
  onDrop?: () => void;
  onReconnect?: () => void;
  onError?: (message: string) => void;
  onPong?: (rttMs: number, sample?: ClockSample) => void;
}

interface EventBatch {
  epoch: number;
  fromEventId: number;
  toEventId: number;
  events: GameEvent[];
}

const HEARTBEAT_INTERVAL_MS = 2_000;

function matchEndpoint(): string {
  const configured = import.meta.env.VITE_MATCH_ORIGIN as string | undefined;
  if (configured && configured.length > 0) return configured.replace(/\/$/, '');
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    return `${location.protocol}//${location.hostname}:8787`;
  }
  return location.origin.replace(/\/$/, '');
}

export class RoomClient {
  private room: Room<unknown, HookblastRoomState> | null = null;
  private roomCode = '';
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private pingNonce = 0;
  private lastRevision = -1;
  private pendingEvents: GameEvent[] = [];
  private lastEventId = 0;
  private localPlayerId = 0;
  private epoch = 0;
  private pendingActions: ActionCommand[] = [];
  private previousWireButtons = { jump: false, fire: false, hook: false };
  private kind: RoomKind = 'private';
  private inputSession = 0;

  get code(): string { return this.roomCode; }
  get connected(): boolean { return this.room?.connection.isOpen ?? false; }
  get roomKind(): RoomKind { return this.kind; }

  /** Empty code tells SDK to create a new server-owned room. */
  static createCode(): string { return ''; }

  async connect(
    roomCode: string,
    handlers: RoomClientHandlers,
    playerName = 'GUEST',
    appearance?: PlayerAppearance,
  ): Promise<void> {
    return this.connectPrivate(roomCode, handlers, playerName, appearance);
  }

  async connectPrivate(
    roomCode: string,
    handlers: RoomClientHandlers,
    playerName = 'GUEST',
    appearance?: PlayerAppearance,
  ): Promise<void> {
    return this.openRoom({ kind: 'private', roomCode }, handlers, playerName, appearance);
  }

  async quickPlay(
    handlers: RoomClientHandlers,
    playerName = 'GUEST',
    appearance?: PlayerAppearance,
  ): Promise<void> {
    return this.openRoom({ kind: 'public' }, handlers, playerName, appearance);
  }

  private async openRoom(
    request: { kind: 'public' } | { kind: 'private'; roomCode: string },
    handlers: RoomClientHandlers,
    playerName: string,
    appearance?: PlayerAppearance,
  ): Promise<void> {
    this.disconnect();
    const normalized = request.kind === 'private' ? normalizeRoomCode(request.roomCode) : '';
    if (normalized && !isValidRoomCode(normalized)) throw new Error('Invalid room code');

    const sdk = new Client(matchEndpoint());
    const options = { kind: request.kind, name: playerName, ...appearance };
    const room = request.kind === 'public'
      ? await sdk.joinOrCreate<HookblastRoomState>('hookblast', options, HookblastRoomState)
      : normalized
        ? await sdk.joinById<HookblastRoomState>(normalized, options, HookblastRoomState)
        : await sdk.create<HookblastRoomState>('hookblast', options, HookblastRoomState);
    this.room = room;
    this.kind = room.state.roomKind === 'public' ? 'public' : request.kind;
    this.roomCode = room.roomId;
    this.lastRevision = -1;
    this.pendingEvents = [];
    this.lastEventId = 0;
    this.localPlayerId = 0;
    this.epoch = 0;
    this.pendingActions = [];
    this.previousWireButtons = { jump: false, fire: false, hook: false };

    room.reconnection.enabled = true;
    room.reconnection.minUptime = 0;
    room.reconnection.minDelay = 100;
    room.reconnection.maxDelay = 1_000;
    room.reconnection.maxRetries = 20;
    room.reconnection.maxEnqueuedMessages = 0;

    room.onMessage('welcome', (message: Extract<ServerMessage, { type: 'welcome' }>) => {
      this.localPlayerId = message.playerId;
      handlers.onMessage({ ...message, type: 'welcome' });
    });
    room.onMessage('match.start', (message: Omit<Extract<ServerMessage, { type: 'match.start' }>, 'type'>) => {
      this.inputSession = message.inputSession ?? 0;
      this.resetMatchCursor(message.eventEpoch, message.snapshot.nextEventId);
      handlers.onMessage({ ...message, type: 'match.start' });
    });
    room.onMessage('match.end', (message: Omit<Extract<ServerMessage, { type: 'match.end' }>, 'type'>) => {
      handlers.onMessage({ ...message, type: 'match.end' });
    });
    room.onMessage('events', (batch: EventBatch) => this.acceptEvents(batch, handlers));
    room.onMessage('inputTiming', (message: Omit<Extract<ServerMessage, { type: 'inputTiming' }>, 'type'>) => {
      handlers.onMessage({ ...message, type: 'inputTiming' });
    });
    room.onMessage('remote_input', (message: Omit<Extract<ServerMessage, { type: 'remote_input' }>, 'type'>) => {
      handlers.onMessage({ ...message, type: 'remote_input' });
    });
    room.onMessage('resync.full', (message: Omit<Extract<ServerMessage, { type: 'resync.full' }>, 'type'>) => {
      this.pendingEvents = [];
      this.lastEventId = message.lastEventId;
      this.epoch = message.eventEpoch;
      this.pendingActions = [];
      // Re-baseline button edges with the server's cleared wire state so held
      // controls are re-announced once after a resync.
      this.previousWireButtons = { jump: false, fire: false, hook: false };
      const session = message.inputSessions?.[String(this.localPlayerId)];
      if (session !== undefined) this.inputSession = session;
      handlers.onMessage({ ...message, type: 'resync.full' });
    });
    room.onMessage('checkpoint', () => this.emitState(room, handlers));
    room.onMessage('error', (message: { message: string }) => handlers.onError?.(message.message));
    room.onMessage('pong', (message: { nonce: number; clientSendMs: number; serverReceiveMs: number; serverSendMs: number }) => {
      void message.nonce;
      const clientReceiveMs = performance.now();
      const sample = { ...message, clientReceiveMs };
      const rttMs = Math.max(0, clientReceiveMs - message.clientSendMs - (message.serverSendMs - message.serverReceiveMs));
      handlers.onPong?.(rttMs, sample);
    });
    room.onStateChange((state) => this.emitState(room, handlers, state));
    room.onDrop(() => {
      this.clearHeartbeat();
      this.pendingActions = [];
      this.previousWireButtons = { jump: false, fire: false, hook: false };
      handlers.onDrop?.();
    });
    room.onReconnect(() => {
      this.startHeartbeat(room);
      room.send('resync.request', { lastEventId: this.lastEventId });
      handlers.onReconnect?.();
    });
    room.onLeave(() => {
      this.clearHeartbeat();
      if (this.room === room) this.room = null;
      handlers.onClose?.();
    });
    room.onError((_code, message) => handlers.onError?.(message ?? 'Connection error'));

    this.startHeartbeat(room);
  }

  /** Join happens during Colyseus matchmaking. Kept for session adapter compatibility. */
  join(_name: string): void {}

  start(arenaId: ArenaId, killTarget: number): void {
    this.room?.send('start', { arenaId, killTarget });
  }

  sendInputBatch(ackTick: SimulationTick, frames: TickInputFrame[]): boolean {
    if (frames.length === 0) return true;
    if (!this.connected) return false;
    const ordered = [...frames].sort((a, b) => a.sequence - b.sequence);
    const actionKinds = ['jump', 'fire', 'hook'] as const;
    for (const frame of ordered) {
      for (let index = 0; index < actionKinds.length; index += 1) {
        const kind = actionKinds[index]!;
        const pressed = frame.input[kind];
        if (pressed === this.previousWireButtons[kind]) continue;
        this.pendingActions.push({
          actionId: frame.sequence * 4 + index + 1,
          targetTick: frame.intendedTick,
          kind,
          pressed,
          aimDirection: { ...frame.input.aimDirection },
          aimDistance: frame.input.aimDistance,
        });
        this.previousWireButtons[kind] = pressed;
      }
    }
    if (this.pendingActions.length > 32) {
      this.pendingActions.splice(0, this.pendingActions.length - 32);
      this.room!.send('resync.request', { lastEventId: this.lastEventId });
    }
    const newest = ordered.at(-1)!;
    // Colyseus WebSocketTransport does not implement unreliable delivery; its
    // sendUnreliable() deliberately drops the packet. WebSocket already gives
    // us one ordered stream, so keep input packets compact and send normally.
    this.room!.send('input', {
      epoch: this.epoch,
      ackTick,
      lastEventId: this.lastEventId,
      ...(this.inputSession > 0 ? { session: this.inputSession } : {}),
      sample: {
        sequence: newest.sequence,
        targetTick: newest.intendedTick,
        input: newest.input,
      },
      actions: this.pendingActions.slice(0, 11),
    });
    return true;
  }

  /** @deprecated prefer sendInputBatch */
  sendInput(input: PlayerInput, sequence = 1, intendedTick = sequence, ackTick = 0): void {
    this.sendInputBatch(ackTick, [{ intendedTick, sequence, input }]);
  }

  disconnect(): void {
    this.clearHeartbeat();
    const room = this.room;
    this.room = null;
    if (room) void room.leave(true);
  }

  requestResync(_lastSnapshotTick: SimulationTick, lastEventId = this.lastEventId): boolean {
    if (!this.connected) return false;
    this.room!.send('resync.request', { lastEventId });
    return true;
  }

  private startHeartbeat(room: Room<unknown, HookblastRoomState>): void {
    this.clearHeartbeat();
    const ping = (): void => room.send('ping', { nonce: ++this.pingNonce, clientSendMs: performance.now() });
    ping();
    this.heartbeat = setInterval(ping, HEARTBEAT_INTERVAL_MS);
  }

  private clearHeartbeat(): void {
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private resetMatchCursor(eventEpoch: number, nextEventId: number): void {
    this.epoch = eventEpoch;
    this.pendingEvents = [];
    this.lastEventId = Math.max(0, nextEventId - 1);
    this.pendingActions = [];
    this.previousWireButtons = { jump: false, fire: false, hook: false };
  }

  resetInputSession(): void {
    this.inputSession = 0;
    this.pendingActions = [];
    this.previousWireButtons = { jump: false, fire: false, hook: false };
  }

  private acceptEvents(batch: EventBatch, handlers: RoomClientHandlers): void {
    if (batch.epoch < this.epoch) return;
    if (batch.epoch > this.epoch) {
      this.epoch = batch.epoch;
      this.lastEventId = 0;
      this.pendingEvents = [];
    }
    if (batch.toEventId <= this.lastEventId) return;
    if (batch.fromEventId > this.lastEventId + 1 && this.lastEventId > 0) {
      this.room?.send('events.replay', { lastEventId: this.lastEventId });
      return;
    }
    for (const event of batch.events) {
      if (event.id <= this.lastEventId) continue;
      this.pendingEvents.push(event);
      this.lastEventId = event.id;
    }
    if (this.room) this.emitState(this.room, handlers);
  }

  private emitState(
    room: Room<unknown, HookblastRoomState>,
    handlers: RoomClientHandlers,
    state = room.state,
  ): void {
    if (!state || state.stateRevision === this.lastRevision) return;
    this.kind = state.roomKind === 'public' ? 'public' : 'private';
    this.lastRevision = state.stateRevision;
    this.epoch = state.matchEpoch;
    const local = state.players.get(String(this.localPlayerId));
    if (local) this.pendingActions = this.pendingActions.filter((action) => action.actionId > local.lastActionId);
    const players = [...state.players.values()]
      .sort((a, b) => a.id - b.id)
      .map((player) => ({
        id: player.id,
        name: player.name,
        color: player.color,
          appearance: {
          avatarStyle: player.avatarStyle as PlayerAppearance['avatarStyle'],
          avatarSeed: player.avatarSeed,
          themeId: player.themeId as PlayerAppearance['themeId'],
          },
          isBot: player.isBot ?? false,
        }));
    if (state.phase === 'lobby') {
      handlers.onMessage({
        type: 'lobby',
        players,
        hostId: state.hostId,
        settings: { arenaId: state.arenaId as ArenaId, killTarget: state.killTarget },
        roomKind: state.roomKind === 'public' ? 'public' : 'private',
        startsInMs: Math.max(0, state.startsAtMs - state.serverNowMs),
      });
      return;
    }
    const snapshot = roomStateToSnapshot(state);
    const events = this.pendingEvents.filter((event) => event.tick <= snapshot.tick);
    this.pendingEvents = this.pendingEvents.filter((event) => event.tick > snapshot.tick);
    handlers.onMessage({
      type: 'state',
      snapshot,
      events,
      serverNowMs: state.serverNowMs,
      tickOriginMs: state.tickOriginMs,
      eventEpoch: state.matchEpoch,
      lastProcessedInputByPlayer: Object.fromEntries(
        [...state.players.values()].map((player) => [String(player.id), player.inputSequence]),
      ),
    });
  }
}
