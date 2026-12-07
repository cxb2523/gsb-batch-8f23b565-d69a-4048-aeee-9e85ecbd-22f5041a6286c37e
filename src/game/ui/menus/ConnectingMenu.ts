import { BaseMenuScreen } from '../MenuScreen';

export class ConnectingMenu extends BaseMenuScreen {
  constructor(private readonly onCancel?: () => void) { super(); }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    root.innerHTML = `<section class="panel connecting-panel"><div class="eyebrow">ONLINE</div><h2 class="menu-heading">CONNECTING</h2><div class="connecting-dots" aria-hidden="true"><i></i><i></i><i></i></div>${this.onCancel ? '<button id="cancel-connect" class="btn-ghost" type="button">CANCEL</button>' : ''}</section>`;
    if (this.onCancel) this.onClick('#cancel-connect', this.onCancel, signal);
  }
}
