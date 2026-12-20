import { DEFAULT_ROLE, PEOPLE_COLOR_PALETTE } from './seed.js';

/**
 * Initials derived from a person's first and last name:
 *   "Ruby Lancaster"  -> "RL"
 *   "Mary Jane Watson" -> "MW" (first + last word)
 *   "Solo"            -> "SO" (single word: first two letters, or one letter)
 */
export function initialsFor(name) {
  const words = String(name).trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return '?';
  const first = Array.from(words[0])[0] ?? '';
  if (words.length === 1) {
    const chars = Array.from(words[0]);
    return (chars[0] + (chars[1] ?? '')).toUpperCase();
  }
  const last = Array.from(words[words.length - 1])[0] ?? '';
  return (first + last).toUpperCase();
}

/**
 * Deterministic colour for the person at `index` (0-based position in the people
 * table). Invited teammates therefore get a stable colour per invite order.
 */
export function colorForPersonAt(index) {
  const palette = PEOPLE_COLOR_PALETTE;
  return palette[((index % palette.length) + palette.length) % palette.length];
}

/** Normalised role: blank / omitted falls back to the default role. */
export function normalizeRole(value) {
  if (value === undefined) return DEFAULT_ROLE;
  if (typeof value !== 'string') return null;
  const role = value.trim();
  return role.length === 0 ? DEFAULT_ROLE : role;
}
