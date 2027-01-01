import { describe, it, expect } from 'vitest';
import { isTorrentFullyDownloaded, torrentHasLocalPlayableBytes } from './episodeDownloadState';

describe('isTorrentFullyDownloaded', () => {
  it('accepte completed / seeding / progress ≥ 99 %', () => {
    expect(isTorrentFullyDownloaded({ state: 'completed' })).toBe(true);
    expect(isTorrentFullyDownloaded({ state: 'seeding' })).toBe(true);
    expect(isTorrentFullyDownloaded({ state: 'downloading', progress: 0.995 })).toBe(true);
  });

  it('refuse files_available seul (fichier partiel)', () => {
    expect(
      isTorrentFullyDownloaded({ state: 'downloading', progress: 0.4, files_available: true }),
    ).toBe(false);
  });
});

describe('torrentHasLocalPlayableBytes', () => {
  it('accepte files_available ou une petite avance', () => {
    expect(torrentHasLocalPlayableBytes({ files_available: true, progress: 0.1 })).toBe(true);
    expect(torrentHasLocalPlayableBytes({ progress: 0.01 })).toBe(true);
    expect(torrentHasLocalPlayableBytes({ progress: 0 })).toBe(false);
  });
});
