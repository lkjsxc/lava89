// Focused, dependency-free release-train gate for the two first-party NIP-5D artifacts (Clock and Lava lamp).
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const manifests=JSON.parse(readFileSync(join(root,'napplets/manifests.json'),'utf8'));
const names=['clock','lava-lamp'];
assert.deepEqual(Object.keys(manifests).sort(),names,'only the shipped napplets are listed');
for(const name of names){
 const entry=manifests[name],event=entry?.event;
 assert.equal(event?.kind,35129,`${name}: kind`);
 assert.match(event?.pubkey??'',/^[a-f0-9]{64}$/,`${name}: author`);
 assert.match(event?.id??'',/^[a-f0-9]{64}$/,`${name}: signed event id`);
 assert.match(event?.sig??'',/^[a-f0-9]{128}$/,`${name}: signature`);
 assert.ok(typeof entry.reference==='string'&&entry.reference.startsWith('naddr1'),`${name}: address`);
 assert.deepEqual(event.tags.filter(t=>t[0]==='d'),[['d',name]],`${name}: stable identifier`);
 const bytes=readFileSync(join(root,'napplets',`${name}.html`));
 assert.ok(bytes.length>0&&bytes.length<=2*1024*1024,`${name}: NIP-5D size`);
 const digest=createHash('sha256').update(bytes).digest('hex');
 assert.deepEqual(event.tags.filter(t=>t[0]==='x'),[['x',digest]],`${name}: exact artifact digest`);
}
console.log('ok two first-party napplet manifest/artifact hashes');
