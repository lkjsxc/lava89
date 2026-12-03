// Test-only loopback LNURL-pay provider, with signed BOLT11 metadata commitments.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
export const fixtureHost = 'withdraw.fixture.invalid';
const metadata = JSON.stringify([['text/plain', 'Disposable LNURL recipient']]);
export function addressServer() {
  const calls = [];
  const signer = resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug/examples/zap-fixtures');
  const send = (res, status, body) => res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
  }).end(JSON.stringify(body));
  function serve(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/^\/lnurl-fixture/, '');
    calls.push({path, amount: url.searchParams.get('amount'), comment: url.searchParams.get('comment')});
    if (path.startsWith('/.well-known/lnurlp/')) {
      const name = path.split('/').at(-1);
      if (name === 'missing') return send(res, 404, {});
      if (name === 'offline') return send(res, 503, {});
      return send(res, 200, {
        tag: 'payRequest', callback: 'https://' + fixtureHost + '/callback?mode=' + name,
        minSendable: 10001, maxSendable: 100000, commentAllowed: 32, metadata,
      });
    }
    if (path !== '/callback') return send(res, 404, {});
    const amount = Number(url.searchParams.get('amount'));
    const mode = url.searchParams.get('mode');
    const fixture = spawnSync(signer, [], {
      input: JSON.stringify({
        op: 'wallet-invoice', metadata: mode === 'wrong-hash' ? metadata + ' ' : metadata,
        amountMsat: mode === 'wrong-amount' ? amount + 1000 : amount,
      }) + '\n', encoding: 'utf8', timeout: 5000,
    });
    if (fixture.status !== 0) return send(res, 500, {});
    const result = JSON.parse(fixture.stdout.trim().split('\n').at(-1));
    return send(res, 200, result);
  }
  return { calls, serve };
}
