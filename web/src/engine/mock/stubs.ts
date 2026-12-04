import type { FromEngine, ToEngine } from '../protocol.ts';
import { seedMockNapplets } from './applet.ts';
import type { Core } from './engine.ts';

/** The mock has no napplet artifacts or avatar bytes: answer with the engine's fallbacks. */
export function stubInput(core: Core, post: (msg: FromEngine) => void, msg: ToEngine): boolean {
  if (msg.t === 'napplet.artifact') post({ t: msg.t, req: msg.req, fault: 'artifact-unavailable' });
  else if (msg.t === 'napplet.manifests') seedMockNapplets(core, msg.events);
  else if (msg.t === 'avatar.want')
    post({ t: 'avatar', req: msg.req, result: { status: 'fallback', uniform: false } });
  else return msg.t === 'napplet.artifact.close' || msg.t === 'avatar.close';
  return true;
}
