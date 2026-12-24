// X's public text source names an attached picture or video only as an address at the end of the text
// (pic.twitter.com/…) and gives other links as t.co addresses. A reader needs neither read out: the card says that
// there is a picture or video, and a t.co address can be pressed. Pure and tested.
import type { ExternalPostContent } from '../engine/protocol.ts';

type Part = ExternalPostContent['text'][number];

const ATTACHED = /\s*(?:https?:\/\/)?pic\.(?:twitter|x)\.com\/[A-Za-z0-9]+/g;
const SHORT = /(https?:\/\/t\.co\/[A-Za-z0-9]+)/;

/** The text parts as the card draws them, and whether the text named a picture or video. */
export function xText(parts: readonly Part[]): { text: Part[]; attached: boolean } {
  let attached = false;
  const text = parts.flatMap((part): Part[] => {
    if (part.kind !== 'text') return [part];
    const said = part.text.replace(ATTACHED, () => {
      attached = true;
      return '';
    });
    return said
      .split(SHORT)
      .filter(Boolean)
      .map((s) =>
        SHORT.test(s)
          ? { kind: 'link', text: s.replace(/^https?:\/\//, ''), url: s }
          : { kind: 'text', text: s },
      );
  });
  return { text, attached };
}
