/** @vitest-environment happy-dom */
import { describe, expect, it } from 'vitest';
import { CrosshairView } from './CrosshairView';
import { PALETTE } from './palette';

const cssHex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

describe('CrosshairView', () => {
  it('builds one smooth four-segment Kenney ring with a centered cream pin', () => {
    const view = new CrosshairView();
    const svg = view.element.querySelector('svg');
    const outline = view.element.querySelector<SVGPathElement>('[data-role="ring-outline"]');
    const fill = view.element.querySelector<SVGPathElement>('[data-role="ring-fill"]');
    const pin = view.element.querySelector<SVGCircleElement>('[data-role="pin"]');

    expect(svg?.getAttribute('viewBox')).toBe('-20 -20 40 40');
    expect(outline?.getAttribute('d')?.match(/\bM\b/g)).toHaveLength(4);
    expect(fill?.getAttribute('d')).toBe(outline?.getAttribute('d'));
    expect(outline?.getAttribute('stroke-linecap')).toBe('round');
    expect(fill?.getAttribute('stroke-linejoin')).toBe('round');
    expect(pin?.getAttribute('cx')).toBe('0');
    expect(pin?.getAttribute('cy')).toBe('0');
    expect(view.element.style.getPropertyValue('--crosshair-ink')).toBe(cssHex(PALETTE.cartoonInk));
    expect(view.element.style.getPropertyValue('--crosshair-white')).toBe(cssHex(PALETTE.selfMarker));
  });

  it('updates position and visibility without rebuilding SVG', () => {
    const view = new CrosshairView();
    const svg = view.element.firstElementChild;

    view.update({ visible: true, x: 120.5, y: 240.25 });

    expect(view.element.firstElementChild).toBe(svg);
    view.update({ visible: true, x: 130, y: 460 });

    expect(view.element.hidden).toBe(false);
    expect(view.element.style.transform).toBe('translate3d(130px,460px,0)');

    view.update({ visible: false, x: 0, y: 0 });
    expect(view.element.hidden).toBe(true);
  });
});
