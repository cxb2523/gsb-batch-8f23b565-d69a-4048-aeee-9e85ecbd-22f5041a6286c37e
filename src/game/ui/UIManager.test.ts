/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { AVATAR_CREDIT, playerAppearance } from '@hookblast/game-core';
import { UIManager } from './UIManager';
import { formatRoundDuration } from './menus/ResultsMenu';
import { DEFAULT_GAME_SETTINGS } from '../settings';

describe('UIManager', () => {
  it('mounts title and fires navigation actions', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const onQuickPlay = vi.fn();
    const onPractice = vi.fn();
    const onPrivateRooms = vi.fn();
    const onCustomize = vi.fn();
    const onSettings = vi.fn();
    const titleProps = { playerName: 'Guest 0042' };
    const titleActions = { onQuickPlay, onPractice, onPrivateRooms, onCustomize, onSettings };
    ui.showTitle(titleProps, titleActions);

    expect(ui.element.querySelector('.game-title')).toBeTruthy();
    expect(ui.element.dataset.screen).toBe('title');
    expect((ui.element.querySelector('.title-bomb') as HTMLImageElement).src).toContain('bomb.png');
    expect(ui.element.textContent).toContain('PLAYING AS Guest 0042');
    (ui.element.querySelector('#quick-play') as HTMLButtonElement).click();
    expect(onQuickPlay).toHaveBeenCalledOnce();
    ui.showTitle(titleProps, titleActions);
    (ui.element.querySelector('#goto-play') as HTMLButtonElement).click();
    expect(onPractice).toHaveBeenCalledOnce();
    ui.showTitle(titleProps, titleActions);
    (ui.element.querySelector('#goto-online') as HTMLButtonElement).click();
    expect(onPrivateRooms).toHaveBeenCalledOnce();
    ui.hide();
    expect(ui.element.innerHTML).toBe('');
    expect(ui.element.dataset.screen).toBeUndefined();
    ui.element.remove();
  });

  it('mounts play menu and returns match settings on start', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const onStart = vi.fn();
    ui.showPlay(
      { bots: 2, arena: 'skyline', target: 10 },
      { onStart, onBack: () => undefined },
    );
    expect((ui.element.querySelector('#bots') as HTMLSelectElement).value).toBe('2');
    (ui.element.querySelector('#start') as HTMLButtonElement).click();
    expect(onStart).toHaveBeenCalledWith({ bots: 2, arena: 'skyline', target: 10 });
    ui.hide();
    ui.element.remove();
  });

  it('plays ui click callback for buttons', () => {
    const onUiClick = vi.fn();
    const ui = new UIManager(onUiClick);
    document.body.append(ui.element);
    ui.showSettings(DEFAULT_GAME_SETTINGS, {
      onBack: () => undefined,
      onSettingsChanged: () => undefined,
    });
    (ui.element.querySelector('#back-menu') as HTMLButtonElement).click();
    expect(onUiClick).toHaveBeenCalled();
    ui.hide();
    ui.element.remove();
  });

  it('exposes kill confirmation sound setting', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const onSettingsChanged = vi.fn();
    ui.showSettings(DEFAULT_GAME_SETTINGS, { onBack: () => undefined, onSettingsChanged });
    const toggle = ui.element.querySelector('#kill-confirmation-sound') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    toggle.click();
    expect(onSettingsChanged).toHaveBeenLastCalledWith(expect.objectContaining({ killConfirmationSound: true }));
    ui.hide();
    ui.element.remove();
  });

  it('exposes persisted HUD scale and emits changes live', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const onSettingsChanged = vi.fn();
    ui.showSettings(DEFAULT_GAME_SETTINGS, { onBack: () => undefined, onSettingsChanged });
    const scale = ui.element.querySelector('#hud-scale') as HTMLInputElement;
    const output = ui.element.querySelector('#hud-scale-value') as HTMLOutputElement;
    expect(scale.value).toBe('1');
    scale.value = '1.25';
    scale.dispatchEvent(new Event('input'));
    expect(output.value).toBe('125%');
    expect(onSettingsChanged).toHaveBeenLastCalledWith(expect.objectContaining({ hudScale: 1.25 }));
    ui.hide();
    ui.element.remove();
  });

  it('previews, randomizes, and credits the local DiceBear face', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const onRandomize = vi.fn(() => playerAppearance('second-face'));
    const onThemeChange = vi.fn((themeId: 'blue' | 'red' | 'green' | 'yellow') => (
      playerAppearance('second-face', undefined, themeId)
    ));
    const onNameChange = vi.fn((name: string) => name.trim() || 'Guest 0042');
    const onBack = vi.fn();
    ui.showCustomize('Guest 0001', playerAppearance('first-face'), { onNameChange, onRandomize, onThemeChange, onBack });
    const preview = ui.element.querySelector('#avatar-preview') as HTMLImageElement;
    const firstSrc = preview.src;
    expect(firstSrc).toContain('data:image/svg+xml');
    expect(ui.element.textContent).toContain(AVATAR_CREDIT.creator);
    expect(ui.element.querySelector(`a[href="${AVATAR_CREDIT.licenseUrl}"]`)).toBeTruthy();
    (ui.element.querySelector('#randomize-avatar') as HTMLButtonElement).click();
    expect(onRandomize).toHaveBeenCalledOnce();
    expect(preview.src).not.toBe(firstSrc);
    const green = ui.element.querySelector<HTMLButtonElement>('[data-theme-id="green"]')!;
    green.click();
    expect(onThemeChange).toHaveBeenCalledWith('green');
    expect(green.getAttribute('aria-pressed')).toBe('true');
    expect(preview.src).toContain('2cc987');
    const nameInput = ui.element.querySelector('#customize-player-name') as HTMLInputElement;
    nameInput.value = '  Ace  ';
    nameInput.dispatchEvent(new Event('change'));
    expect(onNameChange).toHaveBeenLastCalledWith('  Ace  ');
    expect(nameInput.value).toBe('Ace');
    nameInput.value = 'Nova';
    nameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onNameChange).toHaveBeenLastCalledWith('Nova');
    nameInput.value = '';
    (ui.element.querySelector('#back-menu') as HTMLButtonElement).click();
    expect(onNameChange).toHaveBeenLastCalledWith('');
    expect(nameInput.value).toBe('Guest 0042');
    expect(onBack).toHaveBeenCalledOnce();
    ui.hide();
    ui.element.remove();
  });

  it('marks every menu state and uses semantic Kenney assets', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const noop = () => undefined;
    const appearance = playerAppearance('menu-test');

    ui.showPlay({ bots: 3, arena: 'hookcrypt', target: 15 }, { onStart: noop, onBack: noop });
    expect(ui.element.dataset.screen).toBe('play');
    expect(ui.element.querySelectorAll('.option-cell')).toHaveLength(3);
    ui.showOnline({ playerName: 'YOU', lobbyError: '' }, { onCreateRoom: noop, onJoinRoom: noop, onBack: noop });
    expect(ui.element.dataset.screen).toBe('online');
    expect((ui.element.querySelector('.heading-icon') as HTMLImageElement).src).toContain('lock_blue.png');
    ui.showLobby({
      roomCode: 'ABCD', players: [{ id: 1, name: 'YOU', color: 0x419fdd, appearance }],
      localPlayerId: 1, hostId: 1, arena: 'hookcrypt', target: 15, lobbyError: '', roomKind: 'private', startsInMs: 0,
    }, { onStart: noop, onLeave: noop });
    expect(ui.element.dataset.screen).toBe('lobby');
    expect((ui.element.querySelector('.heading-icon') as HTMLImageElement).src).toContain('flag_blue_a.png');
    ui.showCustomize('Guest 0042', appearance, { onNameChange: () => 'Guest 0042', onRandomize: () => appearance, onThemeChange: () => appearance, onBack: noop });
    expect(ui.element.dataset.screen).toBe('customize');
    ui.showSettings(DEFAULT_GAME_SETTINGS, { onBack: noop, onSettingsChanged: noop });
    expect(ui.element.dataset.screen).toBe('settings');
    ui.showPause({ online: false, settings: DEFAULT_GAME_SETTINGS }, { onResume: noop, onLeaveOrMenu: noop, onSettingsChanged: noop });
    expect(ui.element.dataset.screen).toBe('pause');
    ui.showResults({ winnerName: 'YOU', humanId: 1, standings: [], mode: 'local' }, { onMenu: noop });
    expect(ui.element.dataset.screen).toBe('results');
    expect((ui.element.querySelector('.winner-star') as HTMLImageElement).src).toContain('star.png');
    ui.showConnecting();
    expect(ui.element.dataset.screen).toBe('connecting');
    expect(ui.element.querySelectorAll('.connecting-dots i')).toHaveLength(3);
    ui.hide();
    ui.element.remove();
  });

  it('escapes network-provided menu strings', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const appearance = playerAppearance('safe-menu');
    const attack = '<img src=x onerror=alert(1)>';
    const noop = () => undefined;
    ui.showTitle({ playerName: attack }, {
      onQuickPlay: noop, onPractice: noop, onPrivateRooms: noop, onCustomize: noop, onSettings: noop,
    });
    expect(ui.element.querySelector('img[src="x"]')).toBeNull();
    expect(ui.element.textContent).toContain(attack);
    ui.showCustomize(attack, appearance, {
      onNameChange: (name) => name, onRandomize: () => appearance, onThemeChange: () => appearance, onBack: noop,
    });
    expect((ui.element.querySelector('#customize-player-name') as HTMLInputElement).value).toBe(attack);
    expect(ui.element.querySelector('img[src="x"]')).toBeNull();
    ui.showLobby({
      roomCode: attack, players: [{ id: 1, name: attack, color: 0x419fdd, appearance }],
      localPlayerId: 1, hostId: 1, arena: 'hookcrypt', target: 15, lobbyError: attack, roomKind: 'private', startsInMs: 0,
    }, { onStart: () => undefined, onLeave: () => undefined });
    expect(ui.element.querySelector('img[src="x"]')).toBeNull();
    expect(ui.element.textContent).toContain(attack);
    ui.showResults({
      winnerName: attack, humanId: 1,
      standings: [{ id: 1, name: attack, kills: 1, deaths: 0, bestStreak: 1 }], mode: 'local',
    }, { onMenu: () => undefined });
    expect(ui.element.querySelector('img[src="x"]')).toBeNull();
    expect(ui.element.textContent).toContain(attack);
    ui.hide();
    ui.element.remove();
  });

  it('renders automatic public lobby and results countdowns without host controls', () => {
    const ui = new UIManager(() => undefined);
    document.body.append(ui.element);
    const appearance = playerAppearance('public-player');
    ui.showLobby({
      roomCode: 'PUB1',
      players: [{ id: 1, name: 'YOU', color: 0x419fdd, appearance, isBot: false }],
      localPlayerId: 1,
      hostId: 1,
      arena: 'hookcrypt',
      target: 15,
      lobbyError: '',
      roomKind: 'public',
      startsInMs: 10_000,
    }, { onStart: vi.fn(), onLeave: vi.fn() });
    expect(ui.element.textContent).toContain('bots fill empty seats');
    expect(ui.element.textContent).toContain('MATCH STARTS IN 10');
    expect(ui.element.querySelector('#start-online')).toBeNull();

    ui.showResults({
      winnerName: 'YOU',
      humanId: 1,
      standings: [],
      mode: 'online',
      durationMs: 102_000,
      nextArenaName: 'THE FOUNDRY',
      nextRoundInMs: 3_000,
    }, { onMenu: vi.fn() });
    expect(ui.element.textContent).toContain('ROUND TIME 1:42');
    expect(ui.element.textContent).toContain('NEXT MAP · THE FOUNDRY');
    expect(ui.element.textContent).toContain('NEXT ROUND IN 3');
    expect(ui.element.querySelector('#back-lobby')).toBeNull();
    ui.hide();
    ui.element.remove();
  });

  it('defines chunky responsive menu controls without neon styling', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toContain('font-family: var(--font-hud)');
    expect(css).toContain('border: 5px solid var(--menu-ink)');
    expect(css).toContain('box-shadow: 7px 8px 0 var(--menu-ink)');
    expect(css).toContain('@media (max-width: 640px)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).not.toContain('radial-gradient(circle at 50% 35%');
    expect(css).not.toContain('rgba(108, 246, 255, 0.2)');
  });

  it('formats round duration as M:SS', () => {
    expect(formatRoundDuration(0)).toBe('0:00');
    expect(formatRoundDuration(1_000)).toBe('0:01');
    expect(formatRoundDuration(102_000)).toBe('1:42');
  });
});
