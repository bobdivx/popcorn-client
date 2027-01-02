import { describe, expect, it } from 'vitest';
import type { ContentItem } from '../../../lib/client/types';
import { genreKey, genreKeys, itemInGenre, topGenres } from './browsePriority';

const item = (genres: string[], id = '1'): ContentItem =>
  ({ id, title: id, type: 'tv', genres }) as unknown as ContentItem;

describe('genres séries / films', () => {
  it('Fantastique retrouve les séries « Science-Fiction & Fantastique » (TMDB TV 10765)', () => {
    expect(itemInGenre(item(['Science-Fiction & Fantastique']), 'Fantasy')).toBe(true);
    expect(itemInGenre(item(['Sci-Fi & Fantasy']), 'Fantastique')).toBe(true);
    expect(itemInGenre(item(['Fantastique']), 'Fantasy')).toBe(true);
  });

  it('Science-Fiction retrouve aussi les séries « Sci-Fi & Fantasy »', () => {
    expect(itemInGenre(item(['Science-Fiction & Fantastique']), 'Science Fiction')).toBe(true);
    expect(itemInGenre(item(['Science-Fiction']), 'Science Fiction')).toBe(true);
  });

  it('Action et Aventure retrouvent « Action & Adventure » (TMDB TV 10759)', () => {
    expect(itemInGenre(item(['Action & Adventure']), 'Action')).toBe(true);
    expect(itemInGenre(item(['Action & Adventure']), 'Adventure')).toBe(true);
    expect(itemInGenre(item(['Action & Adventure']), 'Aventure')).toBe(true);
  });

  it('Guerre retrouve « War & Politics »', () => {
    expect(itemInGenre(item(['War & Politics']), 'War')).toBe(true);
    expect(itemInGenre(item(['Guerre & Politique']), 'Guerre')).toBe(true);
  });

  it('Famille retrouve « Familial » (libellé TMDB français)', () => {
    expect(itemInGenre(item(['Familial']), 'Family')).toBe(true);
    expect(genreKey('Familial')).toBe('Family');
  });

  it('ne mélange pas les genres différents', () => {
    expect(itemInGenre(item(['Drame', 'Crime']), 'Fantasy')).toBe(false);
    expect(itemInGenre(item(['Comédie']), 'Drame')).toBe(false);
    expect(itemInGenre(item(['Reality']), 'Kids')).toBe(false);
  });

  it('genreKeys développe les genres combinés', () => {
    expect(genreKeys('Science-Fiction & Fantastique')).toEqual(['Science Fiction', 'Fantasy']);
    expect(genreKeys('Drame')).toEqual(['Drama']);
  });

  it('topGenres compte une série combinée dans chaque genre équivalent', () => {
    const counts = Object.fromEntries(
      topGenres([item(['Science-Fiction & Fantastique'], 'a'), item(['Fantastique'], 'b')]).map((g) => [g.key, g.count])
    );
    expect(counts.Fantasy).toBe(2);
    expect(counts['Science Fiction']).toBe(1);
  });
});
