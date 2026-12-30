import { describe, expect, it } from 'vitest';
import { shouldShowHostedDemoEntry } from './demo-entry';
import { POPCORNN_CLIENT_HOST } from './domains';

describe('shouldShowHostedDemoEntry', () => {
  it('affiche l’entrée sur le client hébergé actuel et l’ancien hôte', () => {
    expect(shouldShowHostedDemoEntry(POPCORNN_CLIENT_HOST, false)).toBe(true);
    expect(shouldShowHostedDemoEntry('client.popcornn.app', false)).toBe(true);
  });

  it('masque l’entrée sur une installation auto-hébergée', () => {
    expect(shouldShowHostedDemoEntry('192.168.1.20', false)).toBe(false);
    expect(shouldShowHostedDemoEntry('nas.local', false)).toBe(false);
    expect(shouldShowHostedDemoEntry('localhost', false)).toBe(false);
    expect(shouldShowHostedDemoEntry('client.example.com', false)).toBe(false);
  });

  it('masque l’entrée dans une version store, même sur l’hôte hébergé', () => {
    expect(shouldShowHostedDemoEntry(POPCORNN_CLIENT_HOST, true)).toBe(false);
  });

  it('ne traite pas le site vitrine comme le client hébergé', () => {
    expect(shouldShowHostedDemoEntry('popcornn.jeser.app', false)).toBe(false);
  });
});
