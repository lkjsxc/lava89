// The mock engine as the worker a mock build ships: the same message boundary the real engine has.
import type { ToEngine } from '../protocol.ts';
import { createMockEngine } from './engine.ts';

const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent<ToEngine>) => void) | null;
};
// The page always configures this Worker. Wait for its account fixture before announcing readiness.
const engine = createMockEngine((msg) => scope.postMessage(msg), Date.now, { waitForConfig: true });
scope.onmessage = (e) => engine.handle(e.data);
