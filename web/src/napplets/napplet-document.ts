import { type DefaultTreeAdapterTypes, parse } from 'parse5';

const baseline = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "worker-src 'none'",
  "child-src 'none'",
  "frame-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const resourceHints = new Set(['preconnect', 'dns-prefetch', 'prerender']);

export function nappletDocument(
  html: string,
  bootstrap: string,
  domains: readonly string[],
): string | undefined {
  // Prepending a complete opening head keeps policy and bootstrap ahead of every
  // resource, even for malformed HTML. Scan exactly the document the browser parses.
  const allowed = domains.filter((domain) => /^[a-z]+$/.test(domain)).join(' ');
  const source = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${baseline}"><script data-domains="${allowed}">${bootstrap.replace(/<\/script/gi, '<\\/script')}</script>${html.replace(/^\uFEFF/, '')}`;
  const stack: DefaultTreeAdapterTypes.Node[] = [parse(source)];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    if ('tagName' in node && node.tagName === 'link') {
      const rel = node.attrs.find((attr) => attr.name === 'rel')?.value;
      if (
        rel
          ?.toLowerCase()
          .split(/[\t\n\f\r ]+/)
          .some((item) => resourceHints.has(item))
      )
        return;
    }
    if ('childNodes' in node) for (const child of node.childNodes) stack.push(child);
    if ('content' in node) stack.push(node.content as DefaultTreeAdapterTypes.DocumentFragment);
  }
  return source;
}
