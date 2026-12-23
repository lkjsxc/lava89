// Same transport and callbacks, with the reader Worker and Wasm next to this module.
import { createClient as open } from './client.js';

export function createClient({ relays, storage, onStorageError, budgets }) {
  const { ready, subscribe, query, setRelays, close } = open({ relays, storage, onStorageError, budgets });
  return { ready, subscribe, query, setRelays, close };
}
