export function mixColor(from: number, to: number, amount: number): number {
  const t = Math.max(0, Math.min(1, amount));
  const channel = (shift: number): number => Math.round(
    ((from >> shift) & 0xff) * (1 - t) + ((to >> shift) & 0xff) * t,
  );
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}
