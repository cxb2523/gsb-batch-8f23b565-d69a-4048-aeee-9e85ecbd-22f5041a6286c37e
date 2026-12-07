import { PALETTE } from './palette';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const RING_SEGMENTS = [
  'M -6.45 -10.13 A 12 12 0 0 1 6.45 -10.13',
  'M 10.13 -6.45 A 12 12 0 0 1 10.13 6.45',
  'M 6.45 10.13 A 12 12 0 0 1 -6.45 10.13',
  'M -10.13 6.45 A 12 12 0 0 1 -10.13 -6.45',
].join(' ');

export interface CrosshairUpdate {
  visible: boolean;
  x: number;
  y: number;
}

function cssHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

function createRingPath(role: string, className: string, width: number): SVGPathElement {
  const path = document.createElementNS(SVG_NAMESPACE, 'path');
  path.dataset.role = role;
  path.setAttribute('class', className);
  path.setAttribute('d', RING_SEGMENTS);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke-width', String(width));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  return path;
}

function createPin(role: string, className: string, radius: number): SVGCircleElement {
  const pin = document.createElementNS(SVG_NAMESPACE, 'circle');
  pin.dataset.role = role;
  pin.setAttribute('class', className);
  pin.setAttribute('cx', '0');
  pin.setAttribute('cy', '0');
  pin.setAttribute('r', String(radius));
  return pin;
}

export class CrosshairView {
  readonly element = document.createElement('div');

  private isVisible = false;
  private lastX = Number.NaN;
  private lastY = Number.NaN;

  constructor() {
    const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
    svg.setAttribute('viewBox', '-20 -20 40 40');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.append(
      createRingPath('ring-outline', 'crosshair-ring-outline', 7),
      createRingPath('ring-fill', 'crosshair-ring-fill', 3.5),
      createPin('pin-outline', 'crosshair-pin-outline', 3.75),
      createPin('pin', 'crosshair-pin', 1.75),
    );

    this.element.className = 'native-crosshair';
    this.element.hidden = true;
    this.element.setAttribute('aria-hidden', 'true');
    this.element.style.setProperty('--crosshair-ink', cssHex(PALETTE.cartoonInk));
    this.element.style.setProperty('--crosshair-white', cssHex(PALETTE.selfMarker));
    this.element.appendChild(svg);
  }

  update(update: CrosshairUpdate): void {
    if (update.visible !== this.isVisible) {
      this.isVisible = update.visible;
      this.element.hidden = !update.visible;
    }
    if (!update.visible) return;

    if (update.x !== this.lastX || update.y !== this.lastY) {
      this.lastX = update.x;
      this.lastY = update.y;
      this.element.style.transform = `translate3d(${update.x}px,${update.y}px,0)`;
    }
  }
}
