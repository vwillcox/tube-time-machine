// Where a function's time goes: its total split by the callee directly under it.
//   node tools/perf/children.mjs file.cpuprofile "update  map2d.js"
import { readFileSync } from 'node:fs';
const [file, target] = process.argv.slice(2);
const p = JSON.parse(readFileSync(file, 'utf8'));
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
const key = (n) => `${n.callFrame.functionName || '(anon)'}  ${n.callFrame.url.replace(/^.*\//, '')}:${n.callFrame.lineNumber + 1}`;
const out = new Map(); let total = 0;
p.samples.forEach((id, i) => {
  const t = (p.timeDeltas[i] || 0) / 1000;
  let child = null;
  for (let n = id; n !== undefined; n = parent.get(n)) {
    const k = key(byId.get(n));
    if (k.startsWith(target)) { total += t; const ck = child ? key(byId.get(child)) : '(self)'; out.set(ck, (out.get(ck) || 0) + t); return; }
    child = n;
  }
});
console.log(`${target}: ${total.toFixed(1)} ms`);
for (const [k, t] of [...out].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${t.toFixed(1).padStart(9)} ms  ${k}`);
