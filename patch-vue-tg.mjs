/**
 * A55 v17: guard Vue 3.5.43+ nested <TransitionGroup> origin lookup.
 *
 * Vue 3.5.44 runtime-dom getOrigins() calls findItem(group.vnode.el, ...) for
 * every pending ancestor group. When that ancestor's vnode.el is null, findItem
 * throws "Cannot read properties of null (reading 'nodeType')" and the home
 * timeline stops rendering (seen 2026-11-15 with animation enabled:
 * timeline TransitionGroup > MkReactionsViewer TransitionGroup).
 *
 * 1. findItem(root,node): return early when root is null.
 * 2. getOrigins: skip ancestor groups whose vnode.el is null.
 * 3. Rename the chunk prefix in the whole _frontend_vite_ tree so browsers
 *    holding the old chunks (Cache-Control: immutable, 30d) fetch new ones.
 *
 * Fail-closed: exits non-zero if the patterns are not found exactly once per
 * runtime-dom chunk. Idempotent.
 */
import { readdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const DIR = process.env.VITE_DIR ?? '/misskey/built/_frontend_vite_';
const NEW_PREFIX = process.env.NEW_PREFIX ?? 'A55v17TGx';
const MARK = '/*a55-tg-guard*/';

function walk(d, out = []) {
	for (const n of readdirSync(d)) {
		const p = join(d, n);
		if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
	}
	return out;
}

const RE_FIND = /function (\w+)\((\w+),(\w+)\)\{(let \w+=\2\.nodeType===1\?\2:\2\.parentNode;for\(;\3&&\3\.parentNode!==\w+;\)\3=\3\.parentNode;)/g;
const RE_ORIG = /(for\(let (\w+)=(\w+)\.parent;\2;\2=\2\.parent\)\{let (\w+)=\w+\.get\(\2\);if\()\4(\)\{let \w+=\w+\(\2\.vnode\.el,\3\.vnode\.el\))/g;

let files = walk(DIR);
let patched = 0, already = 0;
for (const f of files.filter(f => f.endsWith('.js'))) {
	let s = readFileSync(f, 'utf8');
	if (!s.includes('.vnode.el,') || !s.includes('nodeType===1?')) continue;
	if (s.includes(MARK)) { already++; continue; }
	const f1 = [...s.matchAll(RE_FIND)].length;
	const f2 = [...s.matchAll(RE_ORIG)].length;
	if (f1 === 0 && f2 === 0) continue;
	if (f1 !== 1 || f2 !== 1) throw new Error(`${f}: findItem=${f1} getOrigins=${f2} (want 1/1)`);
	s = s.replace(RE_FIND, (m, fn, a, b, rest) => `function ${fn}(${a},${b}){${MARK}if(!${a})return;${rest}`);
	s = s.replace(RE_ORIG, (m, head, n, e, r, tail) => `${head}${r}&&${n}.vnode.el${tail}`);
	writeFileSync(f, s);
	const chk = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: s, encoding: 'utf8' });
	if (chk.status !== 0) throw new Error(`${f}: syntax check failed: ${chk.stderr}`);
	patched++;
}
if (patched + already === 0) throw new Error('TransitionGroup findItem/getOrigins not found in any chunk');
console.log(`patch-vue-tg: guarded ${patched} chunk(s), already ${already}`);

// Prefix rename (cache bust). Detect the current prefix from the manifest entry.
const manifestPath = join(DIR, 'manifest.json');
const manifest = readFileSync(manifestPath, 'utf8');
const entry = Object.values(JSON.parse(manifest)).find(e => e && e.isEntry === true);
const m = /^scripts\/([A-Za-z0-9_]+)-[^/]+\.js$/.exec(entry?.file ?? '');
if (!m) throw new Error(`unexpected entry file: ${entry?.file}`);
const OLD = m[1];
if (OLD === NEW_PREFIX) { console.log('patch-vue-tg: prefix already renamed'); process.exit(0); }
const oldTok = `${OLD}-`, newTok = `${NEW_PREFIX}-`;
let edited = 0, renamed = 0;
files = walk(DIR);
for (const f of files) {
	if (/\.(js|css|json|map|html)$/.test(f)) {
		const s = readFileSync(f, 'utf8');
		if (s.includes(oldTok)) { writeFileSync(f, s.split(oldTok).join(newTok)); edited++; }
	}
}
for (const f of walk(DIR)) {
	const base = f.slice(f.lastIndexOf('/') + 1);
	if (base.startsWith(oldTok)) { renameSync(f, f.slice(0, f.lastIndexOf('/') + 1) + newTok + base.slice(oldTok.length)); renamed++; }
}
const left = walk(DIR).filter(f => /\.(js|css|json)$/.test(f) && readFileSync(f, 'utf8').includes(oldTok));
if (left.length || renamed === 0) throw new Error(`prefix rename incomplete: left=${left.length} renamed=${renamed}`);
console.log(`patch-vue-tg: prefix ${OLD} -> ${NEW_PREFIX}: edited ${edited}, renamed ${renamed}`);
