export interface MenuScreen {
  mount(root: HTMLElement): void;
  unmount(): void;
}

export abstract class BaseMenuScreen implements MenuScreen {
  protected abort: AbortController | null = null;
  protected root: HTMLElement | null = null;

  abstract mount(root: HTMLElement): void;

  unmount(): void {
    this.abort?.abort();
    this.abort = null;
    if (this.root) this.root.innerHTML = '';
    this.root = null;
  }

  protected beginMount(root: HTMLElement): AbortSignal {
    this.unmount();
    this.root = root;
    this.abort = new AbortController();
    return this.abort.signal;
  }

  protected onClick(selector: string, handler: () => void, signal: AbortSignal): void {
    this.root?.querySelector(selector)?.addEventListener('click', handler, { signal });
  }
}
