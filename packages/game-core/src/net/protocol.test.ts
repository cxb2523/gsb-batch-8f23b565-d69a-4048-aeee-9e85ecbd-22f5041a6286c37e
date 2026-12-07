import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_VERSION,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  sanitizePlayerName,
  type ActionCommand,
  type InputStateSample,
} from './protocol';

describe('Colyseus game protocol', () => {
  it('uses protocol version 1', () => {
    expect(PROTOCOL_VERSION).toBe(1);
  });

  it('normalizes fixed four-character room codes', () => {
    expect(normalizeRoomCode(' ab12 ')).toBe('AB12');
    expect(isValidRoomCode('AB12')).toBe(true);
    expect(isValidRoomCode('A')).toBe(false);
    expect(isValidRoomCode('ABCDE')).toBe(false);
  });

  it('generates valid server-owned room codes', () => {
    for (let index = 0; index < 100; index += 1) expect(isValidRoomCode(generateRoomCode())).toBe(true);
  });

  it('sanitizes names at game boundary', () => {
    expect(sanitizePlayerName('  Ace  ')).toBe('Ace');
    expect(sanitizePlayerName('')).toBe('GUEST');
    expect(sanitizePlayerName('x'.repeat(40))).toHaveLength(16);
  });

  it('keeps continuous state separate from ordered action identity', () => {
    const sample: InputStateSample = {
      sequence: 9,
      targetTick: 12,
      input: { moveX: 1, aimDirection: { x: 1, y: 0 }, jump: false, fire: false, hook: false },
    };
    const action: ActionCommand = {
      actionId: 37,
      targetTick: 12,
      kind: 'fire',
      pressed: true,
      aimDirection: { x: 1, y: 0 },
    };
    expect(sample.input.fire).toBe(false);
    expect(action).toMatchObject({ actionId: 37, kind: 'fire', pressed: true });
  });
});
