import { describe, expect, it } from 'vitest';
import { episodePlayMatchState, findSeriesEpisodeId } from './episodePlayIntent';

describe('episodePlayMatchState', () => {
  it('démarre quand la variante active correspond', () => {
    expect(episodePlayMatchState({ activeId: 'a', expectedId: 'a' })).toBe('ready');
    expect(episodePlayMatchState({ activeHash: 'ABC', expectedHash: 'abc' })).toBe('ready');
  });

  it('ne bloque pas une variante sans id ni hash', () => {
    expect(episodePlayMatchState({ activeId: 'current', expectedId: '', expectedHash: '' })).toBe('ready');
  });

  it('réaligné une fois puis abandonne avec un message plutôt qu\'une attente silencieuse', () => {
    expect(episodePlayMatchState({ activeId: 'e05', expectedId: 'pack' })).toBe('align');
    expect(episodePlayMatchState({ activeId: 'e05', expectedId: 'pack', alreadyAligned: true })).toBe('give-up');
  });
});

describe('findSeriesEpisodeId', () => {
  const seasons = [
    { season: 1, episodes: [
      { id: 'pack', season: 1, episode: 0 },
      { id: 'e06', season: 1, episode: 6 },
    ] },
  ];
  it('retrouve l\'épisode de la carte série', () => {
    expect(findSeriesEpisodeId(seasons, 1, 6)).toBe('e06');
  });
  it('ignore le pack complet', () => {
    expect(findSeriesEpisodeId(seasons, 1, 0)).toBeNull();
  });
});
