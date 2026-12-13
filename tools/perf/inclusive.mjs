// Inclusive (total) time per function in a V8 .cpuprofile, so a hot path shows up even when its time is spread over
// many small callees.   node tools/perf/inclusive.mjs results/desktop-play.cpuprofile [filter regex] [rows]
import { readFileSync } from 'node:fs';

const [file, filter = '', rows = 40] = process.argv.slice(2);
const p = JSON.parse(readFileSync(file, 'utf8'));
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
const self = new Map();
p.samples.forEach((id, i) => self.set(id, (self.get(id) || 0) + (p.timeDeltas[i] || 0) / 1000));
const key = (n) => `${n.callFrame.functionName || '(anon)'}  ${n.callFrame.url.replace(/^.*\//, '')}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber + 1}`;
// every sample's time goes to each distinct function on its stack once (so recursion isn't counted twice)
const incl = new Map();
let total = 0;
for (const [id, t] of self) {
  total += t;
  const seen = new Set();
  for (let n = id; n !== undefined; n = parent.get(n)) {
    const k = key(byId.get(n));
    if (seen.has(k)) continue;
    seen.add(k);
    incl.set(k, (incl.get(k) || 0) + t);
  }
}
const re = filter ? new RegExp(filter) : null;
const out = [...incl.entries()].filter(([k]) => !re || re.test(k)).sort((a, b) => b[1] - a[1]).slice(0, +rows);
console.log(`total ${total.toFixed(0)} ms`);
for (const [k, t] of out) console.log(`${t.toFixed(1).padStart(9)} ms ${(100 * t / total).toFixed(1).padStart(5)}%  ${k}`);
