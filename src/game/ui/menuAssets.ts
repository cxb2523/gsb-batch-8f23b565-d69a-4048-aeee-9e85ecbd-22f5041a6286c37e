export const MENU_BOMB_URL = new URL('../../../assets/packs/kenney-new-platformer-pack/Sprites/Tiles/Double/bomb.png', import.meta.url).href;
export const MENU_LOCK_URL = new URL('../../../assets/packs/kenney-new-platformer-pack/Sprites/Tiles/Double/lock_blue.png', import.meta.url).href;
export const MENU_FLAG_URL = new URL('../../../assets/packs/kenney-new-platformer-pack/Sprites/Tiles/Double/flag_blue_a.png', import.meta.url).href;
export const MENU_STAR_URL = new URL('../../../assets/packs/kenney-new-platformer-pack/Sprites/Tiles/Double/star.png', import.meta.url).href;

export function menuIcon(url: string, className: string): string {
  return `<img class="menu-icon ${className}" src="${url}" alt="" aria-hidden="true">`;
}
