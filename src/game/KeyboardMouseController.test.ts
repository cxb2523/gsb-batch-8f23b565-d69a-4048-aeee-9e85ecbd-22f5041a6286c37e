import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeyboardMouseController } from './KeyboardMouseController';

class FakeDocument extends EventTarget {
  pointerLockElement: EventTarget | null = null;
  exitPointerLock = (): void => {
    this.pointerLockElement = null;
    this.dispatchEvent(new Event('pointerlockchange'));
  };
}

class FakeCanvas extends EventTarget {
  constructor(private readonly fakeDocument: FakeDocument, private readonly rejects = false) { super(); }
  requestPointerLock = async (): Promise<void> => {
    if (this.rejects) throw new Error('blocked');
    this.fakeDocument.pointerLockElement = this;
    this.fakeDocument.dispatchEvent(new Event('pointerlockchange'));
  };
}

const pointerEvent = (type: string, values: Record<string, number>): Event => Object.assign(new Event(type), values);

describe('keyboard and mouse controller', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('captures pointer, applies sensitivity to relative aim, and reports release', async () => {
    const fakeDocument = new FakeDocument();
    const canvas = new FakeCanvas(fakeDocument);
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', new EventTarget());
    const changes: boolean[] = [];
    const controller = new KeyboardMouseController(canvas as unknown as HTMLCanvasElement, (point) => point, (delta) => delta);
    controller.onPointerLockChange((locked) => changes.push(locked));
    controller.setSensitivity(0.5);
    controller.resetAim({ x: 1, y: 0 }, 100);

    expect(await controller.requestPointerLock()).toBe(true);
    canvas.dispatchEvent(pointerEvent('pointermove', { movementX: 20, movementY: 0, clientX: 0, clientY: 0 }));
    expect(controller.read({ x: 0, y: 0 }).aimDistance).toBe(110);
    controller.releasePointerLock();
    canvas.dispatchEvent(pointerEvent('mousedown', { button: 0 }));
    await Promise.resolve();
    expect(controller.isPointerLocked()).toBe(true);
    expect(controller.read({ x: 0, y: 0 }).fire).toBe(false);
    expect(changes).toEqual([true, false, true]);
  });

  it('consumes capture click and falls back to absolute aim after lock failure', async () => {
    const fakeDocument = new FakeDocument();
    const canvas = new FakeCanvas(fakeDocument, true);
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', new EventTarget());
    let failures = 0;
    const controller = new KeyboardMouseController(canvas as unknown as HTMLCanvasElement, (point) => point, (delta) => delta);
    controller.onPointerLockError(() => failures++);

    expect(await controller.requestPointerLock()).toBe(false);
    canvas.dispatchEvent(pointerEvent('pointermove', { movementX: 0, movementY: 0, clientX: 200, clientY: 0 }));
    canvas.dispatchEvent(pointerEvent('mousedown', { button: 0 }));
    expect(controller.read({ x: 0, y: 0 }).fire).toBe(true);
    expect(controller.read({ x: 0, y: 0 }).aimDistance).toBe(200);
    expect(failures).toBe(1);
  });

  it('tracks fire and hook independently when both mouse buttons are held', async () => {
    const fakeDocument = new FakeDocument();
    const canvas = new FakeCanvas(fakeDocument);
    const fakeWindow = new EventTarget();
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', fakeWindow);
    const controller = new KeyboardMouseController(canvas as unknown as HTMLCanvasElement, (point) => point, (delta) => delta);

    expect(await controller.requestPointerLock()).toBe(true);
    canvas.dispatchEvent(pointerEvent('mousedown', { button: 2 }));
    canvas.dispatchEvent(pointerEvent('mousedown', { button: 0 }));
    expect(controller.read({ x: 0, y: 0 })).toMatchObject({ fire: true, hook: true });

    fakeWindow.dispatchEvent(pointerEvent('mouseup', { button: 0 }));
    expect(controller.read({ x: 0, y: 0 })).toMatchObject({ fire: false, hook: true });
    fakeWindow.dispatchEvent(pointerEvent('mouseup', { button: 2 }));
    expect(controller.read({ x: 0, y: 0 })).toMatchObject({ fire: false, hook: false });
  });
});
