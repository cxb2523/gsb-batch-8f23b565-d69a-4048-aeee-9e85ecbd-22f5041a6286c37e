import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildKenneyTilesAtlas } from './build-kenney-tiles.mjs';

const root = path.resolve(process.cwd());
const sheetPng = path.join(root, 'assets/packs/kenney-new-platformer-pack/Spritesheets/spritesheet-tiles-double.png');
const sheetXml = path.join(root, 'assets/packs/kenney-new-platformer-pack/Spritesheets/spritesheet-tiles-double.xml');

describe('build-kenney-tiles', () => {
  it('converts Kenney XML to deterministic Pixi atlas metadata', () => {
    const xml = readFileSync(sheetXml, 'utf8');
    const pngBytes = readFileSync(sheetPng);
    const first = buildKenneyTilesAtlas({ xml, pngBytes });
    const second = buildKenneyTilesAtlas({ xml, pngBytes });

    expect(first.frameIds).toHaveLength(314);
    expect(first.frameIds).toEqual([...first.frameIds].sort((a, b) => a.localeCompare(b)));
    expect(first.framesTs).toBe(second.framesTs);
    expect(JSON.stringify(first.atlas)).toBe(JSON.stringify(second.atlas));
    // 128 source minus 1px UV inset on each edge (avoids transparent gutters).
    expect(first.atlas.frames.terrain_grass_horizontal_left.frame).toMatchObject({
      w: 126,
      h: 126,
    });
    expect(first.imageWidth).toBe(2321);
    expect(first.imageHeight).toBe(2321);
  });

  it('rejects duplicate frame names', () => {
    const xml = `<?xml version="1.0"?>
<TextureAtlas imagePath="spritesheet-tiles-double.png">
  <SubTexture name="dup" x="0" y="0" width="128" height="128"/>
  <SubTexture name="dup" x="129" y="0" width="128" height="128"/>
</TextureAtlas>`;
    const pngBytes = readFileSync(sheetPng);
    expect(() => buildKenneyTilesAtlas({ xml, pngBytes })).toThrow('duplicate frame');
  });
});
