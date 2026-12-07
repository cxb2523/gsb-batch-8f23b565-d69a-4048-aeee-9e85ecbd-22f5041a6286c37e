import { BaseMenuScreen } from '../MenuScreen';

export class CountdownBanner extends BaseMenuScreen {
  private valueEl: HTMLElement | null = null;

  mount(root: HTMLElement): void {
    this.beginMount(root);
    root.innerHTML = '<div class="countdown-banner"><span id="countdown-value">3</span></div>';
    this.valueEl = root.querySelector('#countdown-value');
  }

  setText(text: string): void {
    if (this.valueEl) this.valueEl.textContent = text;
  }

  override unmount(): void {
    this.valueEl = null;
    super.unmount();
  }
}
