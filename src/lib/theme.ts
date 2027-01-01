import type { AppTheme } from './preferences';

/** A look is a light or dark base, optionally recoloured by a palette in themes.css. */
type Look = { base: 'light' | 'dark'; palette?: 'mono' | 'gold' };
const LOOKS: Record<Exclude<AppTheme, 'system'>, Look> = {
  dark: { base: 'dark' },
  light: { base: 'light' },
  mono: { base: 'dark', palette: 'mono' },
  gold: { base: 'dark', palette: 'gold' },
};

/** A theme saved by a newer version than this one falls back to dark. */
export const lookOf = (theme: AppTheme, systemIsLight: boolean): Look =>
  (theme === 'system' ? LOOKS[systemIsLight ? 'light' : 'dark'] : LOOKS[theme]) || LOOKS.dark;

export function applyLook(root: HTMLElement, { base, palette }: Look) {
  root.dataset.theme = base;
  if (palette) root.dataset.palette = palette; else delete root.dataset.palette;
}

/** Only the name of the look, so that the next opening is drawn in it before the account answers.
 * The little script in both index.html files reads the same value: "theme base palette". */
export const LOOK_KEY = 'rofinance-look';
type Shelf = Pick<Storage, 'getItem' | 'setItem'>;

export function rememberLook(theme: AppTheme, { base, palette }: Look, shelf: Shelf = localStorage) {
  try { shelf.setItem(LOOK_KEY, [theme, base, palette].filter(Boolean).join(' ')); } catch { /* A full or blocked store only costs the early colours. */ }
}
export function rememberedTheme(fallback: AppTheme, shelf: Shelf = localStorage): AppTheme {
  try {
    const theme = (shelf.getItem(LOOK_KEY) || '').split(' ')[0] as AppTheme;
    return theme === 'system' || Object.hasOwn(LOOKS, theme) ? theme : fallback;
  } catch { return fallback; }
}
