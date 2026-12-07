import { normalizeOrZero, vec, type Vec2 } from '@hookblast/physics';

export { add, clamp, dot, length, scale, sub, vec } from '@hookblast/physics';
export type { Vec2 } from '@hookblast/physics';

export const normalize = (value: Vec2): Vec2 => {
  const result = normalizeOrZero(value);
  return result.x === 0 && result.y === 0 ? vec(1, 0) : result;
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
