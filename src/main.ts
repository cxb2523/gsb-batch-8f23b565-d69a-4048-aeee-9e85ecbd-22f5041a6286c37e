import './style.css';
import { GameApp } from './game/GameApp';
import { GameRenderer } from './game/Renderer';

const host = document.querySelector<HTMLElement>('#app');
if (!host) throw new Error('Missing #app host');

const renderer = new GameRenderer();
void new GameApp(host, renderer).init().catch((error: unknown) => {
  console.error('Failed to initialize Hookblast', error);
});
