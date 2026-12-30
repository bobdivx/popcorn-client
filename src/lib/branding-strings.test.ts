import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = ['src/locales/fr.json', 'src/locales/en.json'] as const;

function localeValues(file: string): string[] {
  const json = JSON.parse(readFileSync(resolve(file), 'utf8')) as unknown;
  const out: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(json);
  return out;
}

describe('libellés utilisateur : nom de produit Popcornn', () => {
  for (const file of LOCALES) {
    it(`${file} n’affiche plus Popcornn.app ni popcorn-web`, () => {
      const leftovers = localeValues(file).filter(
        (text) => /Popcornn\.app/i.test(text) || /popcorn-web/i.test(text),
      );
      expect(leftovers).toEqual([]);
    });
  }

  it('conserve l’identifiant interne demo.popcornn.app', () => {
    const domains = readFileSync(resolve('src/lib/domains.ts'), 'utf8');
    expect(domains).toContain("DEMO_LIBRARY_HOST = 'demo.popcornn.app'");
  });
});
