export interface Vec2 {
  x: number;
  y: number;
}

export const vec = (x = 0, y = 0): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (value: Vec2, factor: number): Vec2 => ({ x: value.x * factor, y: value.y * factor });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const lengthSquared = (value: Vec2): number => dot(value, value);
export const length = (value: Vec2): number => Math.hypot(value.x, value.y);
export const distance = (a: Vec2, b: Vec2): number => length(sub(a, b));
export const clamp = (value: number, minimum: number, maximum: number): number => Math.max(minimum, Math.min(maximum, value));
export const normalizeOrZero = (value: Vec2): Vec2 => {
  const magnitude = length(value);
  return magnitude > 1e-8 ? scale(value, 1 / magnitude) : vec();
};
export const clampLength = (value: Vec2, maximum: number): Vec2 => {
  const magnitude = length(value);
  return magnitude > maximum ? scale(value, maximum / magnitude) : { ...value };
};

