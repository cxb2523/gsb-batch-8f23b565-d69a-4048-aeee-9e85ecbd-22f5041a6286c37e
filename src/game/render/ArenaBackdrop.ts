import { Container, Rectangle, Sprite, Texture, TilingSprite, type DestroyOptions, type Renderer } from 'pixi.js';
import type { Arena, ArenaId } from '@hookblast/game-core';
import type { ViewTransform } from '../viewMath';
import { calculateBackdropLayerTransform, type ViewportSize } from './backdropMath';

type PatternKind = 'skyline' | 'foundry' | 'circuit' | 'stone';

export const HOOKCRYPT_STONE_FRAME = 'terrain_stone_block_center' as const;
export const HOOKCRYPT_STONE_PATTERN_SIZE = 512;
export const HOOKCRYPT_STONE_CELL_SIZE = 128;

export interface ArenaBackdropAssets {
  readonly hookcryptStone: Texture;
}

export interface StoneCellTransform {
  readonly quarterTurns: 0 | 1 | 2 | 3;
  readonly flipX: 1 | -1;
  readonly flipY: 1 | -1;
}

export const HOOKCRYPT_STONE_TRANSFORMS: readonly StoneCellTransform[] = [
  { quarterTurns: 0, flipX: 1, flipY: 1 },
  { quarterTurns: 1, flipX: -1, flipY: 1 },
  { quarterTurns: 3, flipX: 1, flipY: -1 },
  { quarterTurns: 2, flipX: -1, flipY: -1 },
  { quarterTurns: 2, flipX: 1, flipY: -1 },
  { quarterTurns: 0, flipX: -1, flipY: 1 },
  { quarterTurns: 1, flipX: 1, flipY: 1 },
  { quarterTurns: 3, flipX: -1, flipY: -1 },
  { quarterTurns: 1, flipX: 1, flipY: -1 },
  { quarterTurns: 3, flipX: -1, flipY: 1 },
  { quarterTurns: 2, flipX: 1, flipY: 1 },
  { quarterTurns: 0, flipX: -1, flipY: -1 },
  { quarterTurns: 3, flipX: 1, flipY: 1 },
  { quarterTurns: 2, flipX: -1, flipY: 1 },
  { quarterTurns: 0, flipX: 1, flipY: -1 },
  { quarterTurns: 1, flipX: -1, flipY: -1 },
] as const;

// Parallax design guardrails:
// - Prefer sparse, abstract geometry over literal scenery silhouettes; repeated buildings read as wallpaper.
// - Keep motifs low-contrast and less dense than Pixel Plate so gameplay stays visually dominant.
// - Make every edge-crossing stroke continue exactly across the opposite tile edge; otherwise keep edges empty.
// - Vary recognizable motifs within larger tiles so repetition stays hard to spot at all viewport shapes.
interface BackdropTheme {
  readonly layerCount: 1 | 2;
  readonly base: number;
  readonly farColor: string;
  readonly nearColor: string;
  readonly accentColor: string;
  readonly pattern: PatternKind;
  readonly farParallax: number;
  readonly nearParallax: number;
  readonly farScale: number;
  readonly nearScale: number;
  readonly farAlpha: number;
  readonly nearAlpha: number;
  readonly farTint: number;
  readonly nearTint: number;
  readonly farOffsetX: number;
  readonly farOffsetY: number;
  readonly nearOffsetX: number;
  readonly nearOffsetY: number;
}

const BACKDROP_THEMES: Record<ArenaId, BackdropTheme> = {
  skyline: {
    layerCount: 2,
    base: 0x080d27,
    farColor: '#273865',
    nearColor: '#182754',
    accentColor: '#79a9ff',
    pattern: 'skyline',
    farParallax: 0.1,
    nearParallax: 0.24,
    farScale: 1,
    nearScale: 1.15,
    farAlpha: 0.72,
    nearAlpha: 0.82,
    farTint: 0xffffff,
    nearTint: 0xffffff,
    farOffsetX: 0,
    farOffsetY: 0,
    nearOffsetX: 0,
    nearOffsetY: 0,
  },
  foundry: {
    layerCount: 2,
    base: 0x130a08,
    farColor: '#46241b',
    nearColor: '#32170f',
    accentColor: '#ff8950',
    pattern: 'foundry',
    farParallax: 0.08,
    nearParallax: 0.22,
    farScale: 1.05,
    nearScale: 1.2,
    farAlpha: 0.72,
    nearAlpha: 0.82,
    farTint: 0xffffff,
    nearTint: 0xffffff,
    farOffsetX: 0,
    farOffsetY: 0,
    nearOffsetX: 0,
    nearOffsetY: 0,
  },
  hookcrypt: {
    layerCount: 1,
    base: 0x0f1420,
    farColor: '#4b5368',
    nearColor: '#697286',
    accentColor: '#ff8a4a',
    pattern: 'stone',
    farParallax: 0.08,
    nearParallax: 0.18,
    farScale: 1,
    nearScale: 0.85,
    farAlpha: 0.24,
    nearAlpha: 0.09,
    farTint: 0x4b5368,
    nearTint: 0x697286,
    farOffsetX: 0,
    farOffsetY: 0,
    nearOffsetX: HOOKCRYPT_STONE_CELL_SIZE / 2,
    nearOffsetY: HOOKCRYPT_STONE_CELL_SIZE / 2,
  },
};

interface PatternTextures {
  readonly far: Texture;
  readonly near?: Texture;
}

export class ArenaBackdrop extends Container {
  private readonly base = new Sprite(Texture.WHITE);
  private textureCache = new Map<ArenaId, PatternTextures>();
  private ownedTextures = new Set<Texture>();
  private hookcryptStonePattern: Texture | null = null;
  private far: TilingSprite | null = null;
  private near: TilingSprite | null = null;
  private arenaId: ArenaId | null = null;

  constructor() {
    super();
    this.eventMode = 'none';
    this.addChild(this.base);
  }

  init(renderer: Pick<Renderer, 'generateTexture'>, assets: ArenaBackdropAssets): void {
    if (this.hookcryptStonePattern) return;
    this.hookcryptStonePattern = createHookcryptStonePattern(renderer, assets.hookcryptStone);
    this.ownedTextures.add(this.hookcryptStonePattern);
    this.textureCache.set('hookcrypt', {
      far: this.hookcryptStonePattern,
    });
  }

  sync(arena: Arena): void {
    if (arena.id === this.arenaId) return;
    this.arenaId = arena.id;
    const theme = BACKDROP_THEMES[arena.id];
    const textures = this.textureCache.get(arena.id) ?? this.createAndCacheTextures(arena.id, theme);
    this.far?.destroy();
    this.near?.destroy();
    this.far = new TilingSprite({ texture: textures.far, width: 1, height: 1 });
    this.near = theme.layerCount === 2 && textures.near
      ? new TilingSprite({ texture: textures.near, width: 1, height: 1 })
      : null;
    this.far.alpha = theme.farAlpha;
    this.far.tint = theme.farTint;
    this.addChild(this.far);
    if (this.near) {
      this.near.alpha = theme.nearAlpha;
      this.near.tint = theme.nearTint;
      this.addChild(this.near);
    }
  }

  updateCamera(transform: ViewTransform, viewport: ViewportSize): void {
    if (!this.arenaId || !this.far) return;
    const theme = BACKDROP_THEMES[this.arenaId];
    this.base.tint = theme.base;
    this.base.width = viewport.x;
    this.base.height = viewport.y;
    this.far.setSize(viewport.x, viewport.y);

    const far = calculateBackdropLayerTransform(
      transform,
      theme.farParallax,
      theme.farScale,
      theme.farOffsetX,
      theme.farOffsetY,
    );
    this.far.tilePosition.set(far.x, far.y);
    this.far.tileScale.set(far.scale);
    if (this.near) {
      this.near.setSize(viewport.x, viewport.y);
      const near = calculateBackdropLayerTransform(
        transform,
        theme.nearParallax,
        theme.nearScale,
        theme.nearOffsetX,
        theme.nearOffsetY,
      );
      this.near.tilePosition.set(near.x, near.y);
      this.near.tileScale.set(near.scale);
    }
  }

  private createAndCacheTextures(arenaId: ArenaId, theme: BackdropTheme): PatternTextures {
    if (theme.pattern === 'stone') {
      if (!this.hookcryptStonePattern) throw new Error('[ArenaBackdrop] Hookcrypt stone texture unavailable before init');
      return { far: this.hookcryptStonePattern };
    }
    const textures = {
      far: createPatternTexture(theme, 'far'),
      near: createPatternTexture(theme, 'near'),
    };
    this.ownedTextures.add(textures.far);
    this.ownedTextures.add(textures.near);
    this.textureCache.set(arenaId, textures);
    return textures;
  }

  override destroy(_options?: DestroyOptions): void {
    this.far = null;
    this.near = null;
    super.destroy({ children: true });
    for (const texture of this.ownedTextures) {
      if (texture !== Texture.EMPTY) texture.destroy(true);
    }
    this.ownedTextures = new Set<Texture>();
    this.textureCache = new Map<ArenaId, PatternTextures>();
    this.hookcryptStonePattern = null;
  }
}

export function createHookcryptStonePattern(
  renderer: Pick<Renderer, 'generateTexture'>,
  stoneTexture: Texture,
): Texture {
  const mosaic = new Container();
  for (let index = 0; index < HOOKCRYPT_STONE_TRANSFORMS.length; index += 1) {
    const transform = HOOKCRYPT_STONE_TRANSFORMS[index]!;
    const column = index % 4;
    const row = Math.floor(index / 4);
    const stone = new Sprite(stoneTexture);
    stone.anchor.set(0.5);
    stone.width = HOOKCRYPT_STONE_CELL_SIZE + 1;
    stone.height = HOOKCRYPT_STONE_CELL_SIZE + 1;
    stone.scale.x *= transform.flipX;
    stone.scale.y *= transform.flipY;
    stone.rotation = transform.quarterTurns * Math.PI / 2;
    stone.position.set(
      column * HOOKCRYPT_STONE_CELL_SIZE + HOOKCRYPT_STONE_CELL_SIZE / 2,
      row * HOOKCRYPT_STONE_CELL_SIZE + HOOKCRYPT_STONE_CELL_SIZE / 2,
    );
    mosaic.addChild(stone);
  }
  const texture = renderer.generateTexture({
    target: mosaic,
    frame: new Rectangle(0, 0, HOOKCRYPT_STONE_PATTERN_SIZE, HOOKCRYPT_STONE_PATTERN_SIZE),
    resolution: 1,
  });
  texture.label = 'arena-hookcrypt-stone';
  mosaic.destroy({ children: true });
  return texture;
}

function createPatternTexture(theme: BackdropTheme, layer: 'far' | 'near'): Texture {
  const canvas = document.createElement('canvas');
  // Pixel Plate circuits repeat cleanly at 256px. More recognizable motifs need 512px to hide their cadence.
  const size = theme.pattern === 'circuit' ? 256 : 512;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return Texture.EMPTY;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const color = layer === 'far' ? theme.farColor : theme.nearColor;

  switch (theme.pattern) {
    case 'skyline':
      drawSkylinePattern(context, color, theme.accentColor, layer);
      break;
    case 'foundry':
      drawFoundryPattern(context, color, theme.accentColor, layer);
      break;
    case 'circuit':
      drawCircuitPattern(context, color, theme.accentColor, layer);
      break;
    case 'stone':
      throw new Error('[ArenaBackdrop] stone pattern requires renderer-backed texture');
  }

  return Texture.from({ resource: canvas, label: `arena-${theme.pattern}-${layer}` }, true);
}

function drawSkylinePattern(
  context: CanvasRenderingContext2D,
  color: string,
  accent: string,
  layer: 'far' | 'near',
): void {
  if (layer === 'far') {
    context.fillStyle = color;
    context.globalAlpha = 0.52;
    for (const [x, y, radius] of [
      [18, 28, 0.8], [52, 174, 1.2], [92, 76, 0.7], [126, 262, 1],
      [166, 38, 1.3], [208, 142, 0.8], [238, 338, 1.1], [276, 214, 0.7],
      [318, 62, 1], [354, 454, 1.2], [398, 286, 0.8], [432, 122, 1.1],
      [472, 382, 0.7], [496, 236, 1],
    ] as const) {
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
    }
    return;
  }

  context.strokeStyle = color;
  context.globalAlpha = 0.48;
  context.lineWidth = 1.5;
  const constellations = [
    [[42, 70], [96, 70], [96, 110], [138, 110]],
    [[206, 52], [206, 94], [250, 94], [250, 132], [292, 132]],
    [[352, 218], [402, 218], [402, 178], [466, 178]],
    [[74, 350], [126, 350], [126, 394], [184, 394], [184, 430]],
    [[294, 398], [340, 398], [340, 356], [388, 356], [388, 320], [454, 320]],
  ] as const;
  for (const points of constellations) {
    context.beginPath();
    points.forEach(([x, y], index) => index === 0 ? context.moveTo(x, y) : context.lineTo(x, y));
    context.stroke();
  }
  context.fillStyle = accent;
  context.globalAlpha = 0.3;
  for (const points of constellations) {
    points.forEach(([x, y], index) => {
      context.beginPath();
      context.arc(x, y, index === points.length - 1 ? 3 : 2, 0, Math.PI * 2);
      context.fill();
    });
  }
}

function drawFoundryPattern(
  context: CanvasRenderingContext2D,
  color: string,
  accent: string,
  layer: 'far' | 'near',
): void {
  if (layer === 'far') {
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.globalAlpha = 0.42;
    for (const position of [96, 256, 416]) {
      context.beginPath();
      context.moveTo(position, 0);
      context.lineTo(position, 512);
      context.stroke();
    }
    for (const position of [112, 288, 464]) {
      context.beginPath();
      context.moveTo(0, position);
      context.lineTo(512, position);
      context.stroke();
    }
    return;
  }

  context.strokeStyle = color;
  context.lineWidth = 5;
  context.globalAlpha = 0.58;
  const pipeRuns = [
    [[42, 56], [116, 56], [116, 110], [166, 110]],
    [[252, 42], [252, 96], [304, 96], [304, 140], [350, 140]],
    [[74, 334], [136, 334], [136, 290], [190, 290]],
    [[330, 438], [330, 388], [388, 388], [388, 344], [460, 344]],
  ] as const;
  for (const points of pipeRuns) {
    context.beginPath();
    points.forEach(([x, y], index) => index === 0 ? context.moveTo(x, y) : context.lineTo(x, y));
    context.stroke();
  }

  context.fillStyle = accent;
  context.globalAlpha = 0.25;
  for (const [x, y] of [
    [96, 112], [256, 112], [416, 112],
    [96, 288], [256, 288], [416, 288],
    [96, 464], [256, 464], [416, 464],
  ] as const) {
    context.beginPath();
    context.arc(x, y, 3.5, 0, Math.PI * 2);
    context.fill();
  }
}

function drawCircuitPattern(
  context: CanvasRenderingContext2D,
  color: string,
  accent: string,
  layer: 'far' | 'near',
): void {
  context.strokeStyle = color;
  context.lineWidth = layer === 'far' ? 1 : 3;
  context.globalAlpha = layer === 'far' ? 0.5 : 0.7;
  const paths = layer === 'far'
    ? [[[0, 64], [96, 64], [128, 96], [256, 96]], [[32, 256], [32, 176], [80, 128], [80, 0]]]
    : [[[0, 188], [72, 188], [104, 156], [180, 156], [216, 120], [256, 120]], [[156, 256], [156, 220], [196, 180]]];
  for (const points of paths) {
    context.beginPath();
    points.forEach(([x, y], index) => index === 0 ? context.moveTo(x!, y!) : context.lineTo(x!, y!));
    context.stroke();
  }
  context.fillStyle = layer === 'far' ? color : accent;
  context.globalAlpha = layer === 'far' ? 0.5 : 0.28;
  for (const [x, y] of [[32, 176], [80, 128], [128, 96], [104, 156], [196, 180], [216, 120]] as const) {
    context.beginPath();
    context.arc(x, y, layer === 'far' ? 3 : 5, 0, Math.PI * 2);
    context.fill();
  }
}
