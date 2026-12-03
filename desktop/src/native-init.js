if (window === window.top) {
  globalThis.__LAVA89_NATIVE__ = true;
  globalThis.__LAVA89_OPEN_EXTERNAL__ = (url) =>
    globalThis.__TAURI_INTERNALS__.invoke('open_external', { url });
  delete Navigator.prototype.serviceWorker;
  delete globalThis.SharedWorker;
}
