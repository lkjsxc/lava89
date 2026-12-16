// Read-only verification after an OIDC publish, including an ambiguous npm exit.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const name = 'lava89-tiles';
const repository = 'https://github.com/lkjsxc/lava89';
const path = '.github/workflows/lava89-tiles-publish.yml';
const ref = 'refs/heads/main';
const registry = 'https://registry.npmjs.org';
const [version, sha256, commit] = process.argv.slice(2);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.match(commit, /^[a-f0-9]{40}$/);
const bytes = readFileSync(`tiles/dist/${name}-${version}.tgz`);
const digest = (algorithm, format = 'hex') => createHash(algorithm).update(bytes).digest(format);
assert.equal(digest('sha256'), sha256);

// The pinned Node distribution includes npm's Sigstore verifier and TUF root.
const npm = realpathSync(join(process.execPath, '../npm'));
const { createVerifier } = createRequire(npm)('sigstore');

async function get(url, binary = false) {
  const response = await fetch(registry + url, {
    headers: { 'Cache-Control': 'no-cache' }, redirect: 'error', signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!response || [404, 408, 429].includes(response.status) || response.status >= 500) return null;
  assert.equal(response.status, 200, url);
  return binary ? Buffer.from(await response.arrayBuffer()) : response.json();
}

async function verify() {
  const tags = await get(`/-/package/${name}/dist-tags`);
  if (tags?.latest !== version) return false;
  const metadata = await get(`/${name}/${version}`);
  if (!metadata) return false;
  assert.equal(metadata.name, name);
  assert.equal(metadata.version, version);
  assert.equal(metadata.dist.shasum, digest('sha1'));
  assert.equal(metadata.dist.integrity, 'sha512-' + digest('sha512', 'base64'));
  const tarball = `/${name}/-/${name}-${version}.tgz`;
  assert.equal(metadata.dist.tarball, registry + tarball);
  const live = await get(tarball, true);
  if (!live) return false;
  assert.ok(bytes.equals(live), 'Registry tarball differs from tested archive');

  const doc = await get(`/-/npm/v1/attestations/${name}@${version}`);
  const predicateType = 'https://slsa.dev/provenance/v1';
  const entries = doc?.attestations?.filter((entry) => entry.predicateType === predicateType);
  if (!entries?.length) return false;
  assert.equal(entries.length, 1);
  const { bundle } = entries[0];
  const verifier = await createVerifier({
    certificateIssuer: 'https://token.actions.githubusercontent.com',
    certificateIdentityURI: `${repository}/${path}@${ref}`,
    // Fulcio source repository digest, DER UTF8String with 40 ASCII digits.
    certificateOIDs: { '1.3.6.1.4.1.57264.1.13': '\x0c\x28' + commit },
    tlogThreshold: 1,
    ctLogThreshold: 1,
  });
  await verifier.verify(bundle);
  assert.equal(bundle.dsseEnvelope.payloadType, 'application/vnd.in-toto+json');
  const statement = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, 'base64').toString());
  assert.equal(statement._type, 'https://in-toto.io/Statement/v1');
  assert.equal(statement.predicateType, predicateType);
  assert.deepEqual(statement.subject, [
    { name: `pkg:npm/${name}@${version}`, digest: { sha512: digest('sha512') } },
  ]);
  const definition = statement.predicate.buildDefinition;
  assert.deepEqual(definition.externalParameters.workflow, { repository, path, ref });
  assert.ok(definition.resolvedDependencies.some((dep) =>
    dep.uri === `git+${repository}@${ref}` && dep.digest.gitCommit === commit));
  return true;
}

for (let attempt = 1; ; attempt++) {
  if (await verify()) break;
  assert.ok(attempt < 30, `npm has not confirmed ${name}@${version}`);
  console.log(`Waiting for npm metadata and provenance (${attempt}/30)`);
  await delay(15000);
}
console.log(`ok ${name}@${version} latest, identical archive and signed provenance for ${commit}`);
