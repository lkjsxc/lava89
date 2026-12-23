// Which language a note is in, told on the device. Sentences of the kind people post, one a language.
import { describe, expect, it } from 'vitest';
import { noteLanguage } from '../src/shared/note-language.ts';
import { offlineRoute } from '../src/shared/translation-pairs.ts';

const said: Record<string, string> = {
  en: 'Good morning everyone, what are you working on today?',
  es: 'Buenos días a todos, hoy hace un día precioso para salir a caminar',
  pt: 'Bom dia pessoal, hoje eu não vou trabalhar porque é feriado',
  fr: "Bonjour à tous, aujourd'hui je vais essayer une nouvelle recette",
  de: 'Guten Morgen zusammen, heute ist das Wetter wirklich schön',
  it: 'Buongiorno a tutti, oggi vorrei andare al mare con gli amici',
  nl: 'Goedemorgen allemaal, vandaag ga ik met de fiets naar het werk',
  sv: 'God morgon alla, idag ska jag åka och handla mat till helgen',
  fi: 'Hyvää huomenta kaikille, tänään on todella kaunis päivä',
  pl: 'Dzień dobry wszystkim, dzisiaj jest naprawdę piękna pogoda',
  cs: 'Dobré ráno všem, dneska je opravdu krásné počasí',
  tr: 'Herkese günaydın, bugün hava gerçekten çok güzel',
  ro: 'Bună dimineața tuturor, astăzi este o zi foarte frumoasă',
  vi: 'Chào buổi sáng mọi người, hôm nay trời rất đẹp',
  id: 'Selamat pagi semuanya, hari ini cuacanya sangat bagus sekali',
  ru: 'Доброе утро всем, сегодня очень хорошая погода',
  uk: 'Доброго ранку всім, сьогодні дуже гарна погода',
  ar: 'صباح الخير للجميع، الطقس جميل جدا اليوم',
  ja: '今日はいい天気ですね',
  ko: '오늘 날씨가 정말 좋네요',
  zh: '今天天气真好，我们出去走走吧',
  'zh-Hant': '今天天氣真好，我們出去走走吧',
  th: 'วันนี้อากาศดีมาก',
};

describe('noteLanguage', () => {
  it.each(Object.entries(said))('tells %s', (tag, text) => expect(noteLanguage(text)).toBe(tag));

  it('reads the words, not the links, mentions and tags around them', () => {
    const note = `nostr:npub1w0rthyjeefh2wfy #bitcoin #nostr ${said.es} https://example.com/the/best/of/the/week`;
    expect(noteLanguage(note)).toBe('es');
  });

  it('says it cannot tell when there is next to nothing to read', () => {
    for (const text of ['gm', '🫡', 'https://example.com/a', '#nostr', '12345'])
      expect(noteLanguage(text)).toBeUndefined();
  });

  // Each of these offered the download of another language's model before 2026-12-23.
  it.each([
    'I love Nostr',
    'Hello world!',
    'GM Schwerin',
    '{"type":"PresenceHeartbeat","senderKey":"6ff16d6ed43e028c66ba61714fac0c7d82"}',
    '{"iv":"VUVo2eL3eu3P7j0G","ct":"yijqZlPLFbrI1ju052XGNEggEGF2XlI4wHN5+NqX2Eig"}',
    'AqAx5ivB31VK6yQISdPKroHCVZLGBItIYplXCgxQzTjPGnf1ef3ZLvltBaa9XzM8btX3KX5tOrY',
    'update h.TUVZBZVgWhGS.jpg 1795402935688 74485 30855-3792-23860.tar.gz',
  ])('does not guess at %s', (text) => {
    expect(noteLanguage(text)).toBeUndefined();
  });

  it.each([
    ['tl', 'Kaya nga nasa bot ang sagot sa iyong hinahanap, salamat po sa inyong lahat'],
    ['sl', 'Kako varčevati v zlatu in na kaj paziti, korak za korakom za začetnike'],
    ['sk', 'Vieš, prečo som svoj vtip neposlala? Lebo sa každým mesiacom mení'],
    ['bn', 'আজ সকালে খুব সুন্দর আবহাওয়া'],
    ['si', 'ගෝලීය සයිබර් ආරක්ෂණ දර්ශකය'],
    ['hy', 'Գլոբալ կիբեռանվտանգության ինդեքս'],
  ])('names %s, which has no model, instead of a language beside it', (tag, text) => {
    expect(noteLanguage(text)).toBe(tag);
    expect(offlineRoute(tag, 'en')).toBeUndefined();
  });
});
