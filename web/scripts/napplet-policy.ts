export const isNappletRunner = (path: string): boolean =>
  /^\/napplet-frame-[a-f0-9]{16}\.html$/.test(path);
