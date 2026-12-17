import { describe, expect, it } from 'vitest';
import { ACCESSIBILITY, SPECTRUM_THEMES } from '@anodos/design-tokens';
import { TRANSLATIONS } from '../../apps/mobile/src/i18n/translations.js';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const rgb = [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ].map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe('WCAG Contrast Accessibility & EN/AR Localization Parity', () => {
  it('enforces WCAG AA/AAA contrast for text, brand, and verdict tokens in all four palettes', () => {
    for (const [spectrum, palettes] of Object.entries(SPECTRUM_THEMES)) {
      for (const { colors, mode } of Object.values(palettes)) {
        expect(contrastRatio(colors.textPrimary, colors.surface), `${spectrum} ${mode} primary text`).toBeGreaterThanOrEqual(7);
        for (const key of ['textSecondary', 'textMuted', 'brandPrimary', 'brandSecondary', 'verdictAc', 'verdictWa'] as const) {
          expect(contrastRatio(colors[key], colors.surface), `${spectrum} ${mode} ${key}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrastRatio(colors.textOnAccent, colors.accentPrimary), `${spectrum} ${mode} button text`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(ACCESSIBILITY.minTouchTarget).toBeGreaterThanOrEqual(44);
  });

  it('maintains 100% key parity between English and Arabic localization dictionaries', () => {
    const enKeys = flattenKeys(TRANSLATIONS.en as unknown as Record<string, unknown>);
    const arKeys = flattenKeys(TRANSLATIONS.ar as unknown as Record<string, unknown>);
    expect(arKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThanOrEqual(80);
  });
});
