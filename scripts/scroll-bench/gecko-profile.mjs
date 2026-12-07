// Report paired and complete Gecko markers on the content main thread between our user marks.
import { readFile } from 'node:fs/promises';
import { SourceMap } from 'node:module';

const [path, mapPath] = process.argv.slice(2);
const profile = JSON.parse(await readFile(path));
const map = mapPath && new SourceMap(JSON.parse(await readFile(mapPath)));

function appSite(thread, marker) {
  let id = marker?.stack?.samples?.data[0]?.[0];
  while (id != null) {
    const [parent, frame] = thread.stackTable.data[id];
    const name = thread.stringTable[thread.frameTable.data[frame][0]];
    const match = name.match(/\/app-[0-9a-f]+\.js:(\d+):(\d+)\)/);
    if (match) {
      const p = map?.findEntry(Number(match[1]) - 1, Number(match[2]) - 1);
      return p?.originalSource ? p.originalSource + ':' + (p.originalLine + 1) : match[0];
    }
    id = parent;
  }
  return 'unattributed';
}

function report(thread) {
  const starts = new Map(), ranges = [], pending = new Map(), intervals = [];
  const keep = ['Awake', 'Styles', 'Reflow (sync)', 'Reflow (interruptible)', 'GCMinor', 'GCSlice', 'Image Paint'];
  for (const [nameId, start, end, phase, , data] of thread.markers.data) {
    const name = thread.stringTable[nameId];
    if (name === 'UserTiming' && data.name.startsWith('scroll-')) {
      const [tag, key] = data.name.split(':');
      if (tag === 'scroll-start') starts.set(key, start);
      if (tag === 'scroll-end' && starts.has(key)) ranges.push([key, starts.get(key), start]);
    }
    if (!keep.includes(name)) continue;
    if (phase === 1) intervals.push({ name, start, end, data });
    if (phase === 2) {
      if (!pending.has(name)) pending.set(name, []);
      pending.get(name).push({ name, start, data });
    }
    if (phase === 3) {
      const open = pending.get(name)?.pop();
      if (open) intervals.push({ ...open, end });
    }
  }
  for (const [phase, from, to] of ranges) {
    const markers = {}, sites = {}, busyOver50Ms = [];
    for (const i of intervals) {
      if (i.end <= from || i.start >= to) continue;
      const ms = Math.min(i.end, to) - Math.max(i.start, from);
      const item = markers[i.name] ??= { count: 0, ms: 0, max: 0 };
      item.count++;
      item.ms += ms;
      item.max = Math.max(item.max, ms);
      if (i.name === 'Awake' && ms > 50) busyOver50Ms.push(ms);
      if (i.name === 'Reflow (sync)') {
        const site = appSite(thread, i.data);
        sites[site] = (sites[site] ?? 0) + ms;
      }
    }
    console.log(JSON.stringify({ phase, markers, busyOver50Ms, syncReflowSiteMs: sites }));
  }
}
function visit(p) {
  for (const t of p.threads) if (t.name === 'GeckoMain' && t.processName === 'Web Content') report(t);
  for (const child of p.processes) visit(child);
}
visit(profile);
