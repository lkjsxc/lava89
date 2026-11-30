export const isNappletRunner = (path: string): boolean =>
  /^\/napplet-frame-[a-f0-9]{16}\.html$/.test(path);

// A srcdoc inherits its creator's policy. Only this fixed, trusted document
// allows inline scripts so it can host the verified artifact in an opaque iframe.
export const nappletRunnerCsp = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
