import { ARENA_LIST, type ArenaId } from '@hookblast/game-core';
import { BaseMenuScreen } from '../MenuScreen';

export interface MatchSettingsFields {
  bots: number;
  target: number;
  arena: ArenaId;
}

export interface PlayMenuActions {
  onStart: (settings: MatchSettingsFields) => void;
  onBack: () => void;
}

export class PlayMenu extends BaseMenuScreen {
  constructor(
    private readonly settings: MatchSettingsFields,
    private readonly actions: PlayMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    root.innerHTML = `
      <section class="panel menu-panel">
        <div class="eyebrow">LOCAL MATCH</div>
        <h2 class="menu-heading">PLAY</h2>
        <p class="tagline">Fight bots. Tune the match. Go.</p>
        <div class="settings-grid match-options">
          <label class="field-label option-cell"><span>BOTS</span><select id="bots" class="field-select"><option>1</option><option>2</option><option selected>3</option><option>4</option></select></label>
          <label class="field-label option-cell"><span>ARENA</span><select id="arena" class="field-select">${ARENA_LIST.map((arena) => `<option value="${arena.id}">${arena.name}</option>`).join('')}</select></label>
          <label class="field-label option-cell"><span>KILL TARGET</span><select id="target" class="field-select"><option>5</option><option>10</option><option selected>15</option></select></label>
        </div>
        <div class="menu-actions">
          <button id="start" class="btn-primary" type="button">START MATCH</button>
          <button id="back-menu" class="btn-ghost" type="button">BACK</button>
        </div>
        <p class="controls-hint">Move · Jump · Aim · Hook · Blast</p>
      </section>`;
    (root.querySelector('#bots') as HTMLSelectElement).value = String(this.settings.bots);
    (root.querySelector('#arena') as HTMLSelectElement).value = this.settings.arena;
    (root.querySelector('#target') as HTMLSelectElement).value = String(this.settings.target);
    this.onClick('#start', () => this.actions.onStart(this.readFields()), signal);
    this.onClick('#back-menu', this.actions.onBack, signal);
  }

  private readFields(): MatchSettingsFields {
    const bots = this.root!.querySelector('#bots') as HTMLSelectElement;
    const arena = this.root!.querySelector('#arena') as HTMLSelectElement;
    const target = this.root!.querySelector('#target') as HTMLSelectElement;
    return {
      bots: Number(bots.value),
      arena: arena.value as ArenaId,
      target: Number(target.value),
    };
  }
}
