import type { GameEvent, Vec2 } from '@hookblast/game-core';
import type { GameEventBus } from './events/GameEventBus';

export type AudioCue =
  | 'launcherFire'
  | 'explosion'
  | 'hookAttach'
  | 'hookRelease'
  | 'groundJump'
  | 'airJump'
  | 'hit'
  | 'hitConfirm'
  | 'death'
  | 'playerDeath'
  | 'kill'
  | 'respawn'
  | 'victory'
  | 'uiSelect';

type AudioBus = 'combat' | 'movement' | 'ui';

interface SampleLayer {
  files: readonly string[];
  volume: number;
  rate?: number;
}

interface SynthLayer {
  frequency: number;
  endFrequency: number;
  duration: number;
  volume: number;
  type: OscillatorType;
}

interface CueSpec {
  bus: AudioBus;
  volume: number;
  pitchVariance: number;
  maxVoices: number;
  spatial: boolean;
  samples: readonly SampleLayer[];
  synth?: readonly SynthLayer[];
}

export interface SpatialMix {
  pan: number;
  gain: number;
}

const audioFiles = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `/audio/${prefix}-${index + 1}.ogg`);

const CONFIRM_FILES = audioFiles('confirm', 3);

export const AUDIO_CUES: Readonly<Record<AudioCue, CueSpec>> = {
  launcherFire: {
    bus: 'combat', volume: 0.72, pitchVariance: 0.025, maxVoices: 6, spatial: true,
    samples: [{ files: audioFiles('launcher-fire', 3), volume: 1 }],
  },
  explosion: {
    bus: 'combat', volume: 0.74, pitchVariance: 0.025, maxVoices: 6, spatial: true,
    samples: [{ files: audioFiles('explosion', 3), volume: 1 }],
  },
  hookAttach: {
    bus: 'movement', volume: 0.72, pitchVariance: 0.06, maxVoices: 8, spatial: true,
    samples: [{ files: audioFiles('hook-attach', 3), volume: 1 }],
  },
  hookRelease: {
    bus: 'movement', volume: 0, pitchVariance: 0, maxVoices: 1, spatial: true,
    samples: [],
  },
  groundJump: {
    bus: 'movement', volume: 0.36, pitchVariance: 0.05, maxVoices: 6, spatial: true,
    samples: [{ files: audioFiles('ground-jump', 4), volume: 1 }],
  },
  airJump: {
    bus: 'movement', volume: 0.36, pitchVariance: 0.05, maxVoices: 6, spatial: true,
    samples: [{ files: audioFiles('air-jump', 3), volume: 1 }],
  },
  hit: {
    bus: 'combat', volume: 0.6, pitchVariance: 0.06, maxVoices: 10, spatial: true,
    samples: [{ files: audioFiles('player-hit', 3), volume: 1 }],
  },
  hitConfirm: {
    bus: 'ui', volume: 0.34, pitchVariance: 0.025, maxVoices: 6, spatial: false,
    samples: [{ files: audioFiles('player-hit', 3), volume: 1 }],
  },
  death: {
    bus: 'combat', volume: 0.65, pitchVariance: 0, maxVoices: 6, spatial: true,
    samples: [{ files: audioFiles('death', 4), volume: 1 }],
  },
  playerDeath: {
    bus: 'combat', volume: 0.92, pitchVariance: 0, maxVoices: 3, spatial: false,
    samples: [{ files: audioFiles('death', 4), volume: 1 }],
  },
  kill: {
    bus: 'ui', volume: 0.74, pitchVariance: 0.02, maxVoices: 3, spatial: false,
    samples: [{ files: CONFIRM_FILES, volume: 1, rate: 0.78 }],
  },
  respawn: {
    bus: 'movement', volume: 0.54, pitchVariance: 0.025, maxVoices: 5, spatial: true,
    samples: [{ files: audioFiles('respawn', 3), volume: 1 }],
  },
  victory: {
    bus: 'ui', volume: 0.8, pitchVariance: 0, maxVoices: 2, spatial: false,
    samples: [{ files: CONFIRM_FILES, volume: 1, rate: 0.9 }],
  },
  uiSelect: {
    bus: 'ui', volume: 0.28, pitchVariance: 0.025, maxVoices: 3, spatial: false,
    samples: [{ files: CONFIRM_FILES, volume: 1, rate: 1.38 }],
    synth: [{ frequency: 620, endFrequency: 760, duration: 0.045, volume: 0.025, type: 'triangle' }],
  },
};

export function resolveAudioCue(event: GameEvent, listenerId: number, killConfirmationSound = false): AudioCue | undefined {
  switch (event.type) {
    case 'fire': return 'launcherFire';
    case 'explosion': return 'explosion';
    case 'hookLaunch': return undefined;
    case 'hookAttach': return 'hookAttach';
    case 'hookRelease': return 'hookRelease';
    case 'jump': return event.jumpKind === 'ground' ? 'groundJump' : 'airJump';
    case 'shieldHit': return undefined;
    case 'respawn': return 'respawn';
    case 'hit':
      if (event.playerId === listenerId) return 'hit';
      return event.attackerId === listenerId ? 'hitConfirm' : 'hit';
    // Current simulation emits uncredited deaths only when player crosses fallDeathY.
    case 'death':
      if (event.killerId !== undefined) return undefined;
      return event.victimId === listenerId ? 'playerDeath' : 'death';
    case 'kill': return killConfirmationSound && event.killerId === listenerId ? 'kill' : undefined;
    case 'streak': return undefined;
    case 'victory': return 'victory';
  }
}

export function calculateSpatialMix(source: Vec2, listener: Vec2): SpatialMix {
  const dx = source.x - listener.x;
  const distance = Math.hypot(dx, source.y - listener.y);
  return {
    pan: Math.max(-1, Math.min(1, dx / 650)),
    gain: Math.max(0, Math.min(1, 1 - Math.max(0, distance - 120) / 1_500)),
  };
}

export class AudioSystem {
  private context?: AudioContext;
  private masterGain?: GainNode;
  private sfxGain?: GainNode;
  private busGains?: Record<AudioBus, GainNode>;
  private masterVolume = 0.8;
  private sfxVolume = 1;
  private killConfirmationSound = false;
  private listenerId = -1;
  private listenerPosition: Vec2 = { x: 0, y: 0 };
  private readonly rawAssets = new Map<string, ArrayBuffer>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly decoding = new Set<string>();
  private readonly activeVoices = new Map<AudioCue, number>();
  private preloadPromise?: Promise<void>;

  preload(): Promise<void> {
    this.preloadPromise ??= Promise.allSettled(this.assetUrls().map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Audio fetch failed: ${url}`);
      this.rawAssets.set(url, await response.arrayBuffer());
    })).then(() => this.decodeAssets());
    return this.preloadPromise;
  }

  unlock(): void {
    if (!this.context) this.createGraph();
    void this.context?.resume();
    void this.preload();
    void this.decodeAssets();
  }

  setListener(position: Vec2, playerId: number): void {
    this.listenerPosition = { ...position };
    this.listenerId = playerId;
  }

  setVolumes(masterVolume: number, sfxVolume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, masterVolume));
    this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));
    if (!this.context) return;
    const now = this.context.currentTime;
    this.masterGain?.gain.setTargetAtTime(this.masterVolume, now, 0.015);
    this.sfxGain?.gain.setTargetAtTime(this.sfxVolume, now, 0.015);
  }

  setKillConfirmationSound(enabled: boolean): void {
    this.killConfirmationSound = enabled;
  }

  bindEvents(bus: GameEventBus): () => void {
    return bus.subscribe((events) => {
      for (const event of events) this.play(event);
    });
  }

  play(event: GameEvent): void {
    const cue = resolveAudioCue(event, this.listenerId, this.killConfirmationSound);
    if (!cue) return;
    this.playCue(cue, event.position);
  }

  playUi(): void {
    this.playCue('uiSelect');
  }

  private createGraph(): void {
    this.context = new AudioContext();
    this.masterGain = this.context.createGain();
    this.sfxGain = this.context.createGain();
    const compressor = this.context.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 10;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.2;
    this.busGains = {
      combat: this.context.createGain(),
      movement: this.context.createGain(),
      ui: this.context.createGain(),
    };
    this.busGains.combat.gain.value = 1;
    this.busGains.movement.gain.value = 0.82;
    this.busGains.ui.gain.value = 0.9;
    for (const bus of Object.values(this.busGains)) bus.connect(this.sfxGain);
    this.sfxGain.connect(compressor).connect(this.masterGain).connect(this.context.destination);
    this.masterGain.gain.value = this.masterVolume;
    this.sfxGain.gain.value = this.sfxVolume;
  }

  private playCue(cue: AudioCue, position?: Vec2): void {
    if (!this.context || this.context.state !== 'running' || !this.busGains) return;
    const spec = AUDIO_CUES[cue];
    if ((this.activeVoices.get(cue) ?? 0) >= spec.maxVoices) return;
    const spatial = spec.spatial && position ? calculateSpatialMix(position, this.listenerPosition) : { pan: 0, gain: 1 };
    if (spatial.gain <= 0) return;
    for (const layer of spec.samples) this.playSample(cue, spec, layer, spatial);
    for (const layer of spec.synth ?? []) this.playSynth(spec, layer, spatial);
  }

  private playSample(cue: AudioCue, spec: CueSpec, layer: SampleLayer, spatial: SpatialMix): void {
    if (!this.context || !this.busGains) return;
    const file = layer.files[Math.floor(Math.random() * layer.files.length)];
    const buffer = this.buffers.get(file);
    if (!buffer) return;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    const panner = this.context.createStereoPanner();
    source.buffer = buffer;
    source.playbackRate.value = (layer.rate ?? 1) * (1 + (Math.random() * 2 - 1) * spec.pitchVariance);
    gain.gain.value = spec.volume * layer.volume * spatial.gain;
    panner.pan.value = spatial.pan;
    source.connect(gain).connect(panner).connect(this.busGains[spec.bus]);
    this.activeVoices.set(cue, (this.activeVoices.get(cue) ?? 0) + 1);
    source.onended = () => this.activeVoices.set(cue, Math.max(0, (this.activeVoices.get(cue) ?? 1) - 1));
    source.start();
  }

  private playSynth(spec: CueSpec, layer: SynthLayer, spatial: SpatialMix): void {
    if (!this.context || !this.busGains) return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const panner = this.context.createStereoPanner();
    oscillator.type = layer.type;
    oscillator.frequency.setValueAtTime(layer.frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, layer.endFrequency), now + layer.duration);
    gain.gain.setValueAtTime(layer.volume * spatial.gain, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + layer.duration);
    panner.pan.value = spatial.pan;
    oscillator.connect(gain).connect(panner).connect(this.busGains[spec.bus]);
    oscillator.start(now);
    oscillator.stop(now + layer.duration);
  }

  private async decodeAssets(): Promise<void> {
    if (!this.context) return;
    await Promise.all([...this.rawAssets.entries()].map(async ([url, bytes]) => {
      if (this.buffers.has(url) || this.decoding.has(url)) return;
      this.decoding.add(url);
      try {
        this.buffers.set(url, await this.context!.decodeAudioData(bytes.slice(0)));
      } catch {
        // Synth layers remain available if one browser cannot decode an asset.
      } finally {
        this.decoding.delete(url);
      }
    }));
  }

  private assetUrls(): string[] {
    return [...new Set(Object.values(AUDIO_CUES).flatMap((spec) => spec.samples.flatMap((sample) => sample.files)))];
  }
}
