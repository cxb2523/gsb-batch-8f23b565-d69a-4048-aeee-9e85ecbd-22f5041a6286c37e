/**
 * Spike-resistant smoothed clock (inspired by DDNet CSmoothTime).
 * Values are in milliseconds of game timeline.
 */
export type AdjustDirection = 'up' | 'down';

export class SmoothTime {
  private snap = 0;
  private current = 0;
  private target = 0;
  private margin = 0;
  private spikeCounter = 0;
  private adjustSpeedDown = 0.3;
  private adjustSpeedUp = 0.3;

  init(targetMs: number, now = performance.now()): void {
    this.snap = now;
    this.current = targetMs;
    this.target = targetMs;
    this.margin = 0;
    this.spikeCounter = 0;
    this.adjustSpeedDown = 0.3;
    this.adjustSpeedUp = 0.3;
  }

  setAdjustSpeed(direction: AdjustDirection, value: number): void {
    if (direction === 'down') this.adjustSpeedDown = value;
    else this.adjustSpeedUp = value;
  }

  updateMargin(marginMs: number): void {
    this.margin = marginMs;
  }

  get(now = performance.now()): number {
    const c = this.current + (now - this.snap);
    const t = this.target + (now - this.snap);
    const adjustSpeed = t > c ? this.adjustSpeedUp : this.adjustSpeedDown;
    const a = Math.min(1, ((now - this.snap) / 1000) * adjustSpeed);
    return c + (t - c) * a + this.margin;
  }

  updateInt(targetMs: number, now = performance.now()): void {
    this.current = this.get(now) - this.margin;
    this.snap = now;
    this.target = targetMs;
  }

  /**
   * @param timeLeftMs Feedback: negative means late (behind schedule).
   * @param direction Which adjust-speed slot to adapt (game clock uses down, pred uses up).
   */
  update(
    targetMs: number,
    timeLeftMs: number,
    direction: AdjustDirection,
    now = performance.now(),
  ): boolean {
    let updateTimer = true;

    if (timeLeftMs < 0) {
      const isSpike = timeLeftMs < -50;
      if (isSpike) {
        this.spikeCounter = Math.min(50, this.spikeCounter + 5);
      }

      if (isSpike && this.spikeCounter < 15) {
        updateTimer = false;
      } else if (direction === 'down') {
        this.adjustSpeedDown = Math.min(30, this.adjustSpeedDown * 2);
      } else {
        this.adjustSpeedUp = Math.min(30, this.adjustSpeedUp * 2);
      }
    } else {
      if (this.spikeCounter > 0) this.spikeCounter -= 1;
      if (direction === 'down') {
        this.adjustSpeedDown = Math.max(2, this.adjustSpeedDown * 0.95);
      } else {
        this.adjustSpeedUp = Math.max(2, this.adjustSpeedUp * 0.95);
      }
    }

    if (updateTimer) this.updateInt(targetMs, now);
    return updateTimer;
  }

  /** Test helpers */
  getSpikeCounter(): number {
    return this.spikeCounter;
  }

  getAdjustSpeed(direction: AdjustDirection): number {
    return direction === 'down' ? this.adjustSpeedDown : this.adjustSpeedUp;
  }
}
