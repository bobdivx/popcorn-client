import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('lanceur webOS', () => {
  it('garde webos/webos-launcher.html identique à la source Lite', () => {
    const source = readFileSync(resolve('webos-lite/webos-launcher.html'), 'utf8');
    const copy = readFileSync(resolve('webos/webos-launcher.html'), 'utf8');
    expect(copy).toBe(source);
  });
});
