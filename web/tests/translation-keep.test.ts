// Links, Nostr addresses and emoji come through a translation as they were; only the words change.
import { describe, expect, it } from 'vitest';
import { translateWords, withoutBold } from '../src/shared/translation-keep.ts';

const shout = (text: string, seen: string[] = []) =>
  translateWords(text, async (words) => {
    seen.push(...words);
    return words.map((w) => w.toUpperCase());
  });

describe('translateWords', () => {
  it('leaves links, addresses and closing emoji alone', async () => {
    const link = 'https://www.youtube.com/watch?v=5kBHBCKoUTQ';
    const who = 'nostr:npub1w0rthyjeefh2wfyqkh5kd8z6zzsd3r58mrv0hp7elm';
    const seen: string[] = [];
    expect(await shout(`así cambia ${link}\nsigue así ${who} 🧡💜`, seen)).toBe(
      `ASÍ CAMBIA ${link}\nSIGUE ASÍ ${who} 🧡💜`,
    );
    expect(seen).toEqual(['así cambia', 'sigue así']);
  });

  it('keeps an emoji inside a sentence with its sentence', async () => {
    const seen: string[] = [];
    await shout('⭕ como una hoja 🍂 llevada por el viento. 🌞🐕', seen);
    expect(seen).toEqual(['como una hoja 🍂 llevada por el viento.']);
  });

  it('asks no model about a note without words, and answers digits as they are', async () => {
    const seen: string[] = [];
    expect(await shout('🎉 2026 https://example.com/a', seen)).toBe(
      '🎉 2026 https://example.com/a',
    );
    expect(await shout('sale el 24 de mayo', seen)).toBe('SALE EL 24 DE MAYO');
    expect(seen).toEqual(['sale el 24 de mayo']);
  });

  it('leaves no empty lines where a picture stood', async () => {
    expect(await shout('buenos días\n\n')).toBe('BUENOS DÍAS');
  });

  it('is undefined when a model answers nothing', async () => {
    expect(await translateWords('hola a todos', async () => [''])).toBeUndefined();
  });
});

describe('withoutBold', () => {
  it('takes pairs of bold marks away, beside emoji and inside a sentence', () => {
    expect(withoutBold('🚀🔥 **LIVE AIRDROP!** 🔥🚀')).toBe('🚀🔥 LIVE AIRDROP! 🔥🚀');
    expect(withoutBold('**🔥 Hola 🔥**\nmuy **bueno**')).toBe('🔥 Hola 🔥\nmuy bueno');
    expect(withoutBold('これは**大事**です。***とても***')).toBe('これは大事です。とても');
    expect(withoutBold('**https://example.com/a**')).toBe('https://example.com/a');
    expect(withoutBold('**LIVE NOW ** 🔥')).toBe('LIVE NOW  🔥');
    expect(withoutBold('**Wichtig:**heute')).toBe('Wichtig:heute');
  });

  it('leaves marks that are no pair around words', () => {
    for (const text of [
      '2**3 and 4**5',
      '** note',
      'a ** b ** c',
      'one **open',
      '****',
      'x\n**a\nb**',
      '__init__.py',
      'https://example.com/**foo**/x',
      '**/*.ts and src/**',
      'f(**args, **kwargs)',
    ])
      expect(withoutBold(text)).toBe(text);
  });
});
