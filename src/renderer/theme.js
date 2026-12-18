/**
 * theme.js — Theme & zoom logic
 * Pure functions: no DOM, no side effects.
 */

export const THEMES = ['paper', 'ink', 'sepia', 'oasis'];

export function getNextTheme(currentTheme) {
  const i = THEMES.indexOf(currentTheme);
  return THEMES[(i + 1) % THEMES.length];
}

export function clampZoom(factor) {
  // A value that is not a number falls back to 1 (null must not become the 0.6 minimum).
  // ±Infinity is a number and clamps to the nearest bound; main's
  // settings never hold it (JSON has no Infinity).
  if (typeof factor !== 'number' || Number.isNaN(factor)) return 1;
  return Math.min(2.0, Math.max(0.6, factor));
}
