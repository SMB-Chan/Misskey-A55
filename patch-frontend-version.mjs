/**
 * A55 v20: surface the fork version in the client.
 *
 * The backend already reports the fork version via built/meta.json (NodeInfo,
 * /api/meta, User-Agent), but the client bundles bake the upstream version
 * literal `2026.11.0` in 3 places, so the About page / welcome screen looked
 * like an unmodified Misskey:
 *   - _frontend_vite_/**.js      (290 hits; welcome/about `u=`, MkUpdated
 *                                 pre-release check, update banner compare,
 *                                 tarball link, analytics, themeCachedVersion)
 *   - _frontend_embed_vite_/**.js (29 hits; embedded page version)
 *   - _sw_dist_/sw.js            (4 hits; cache name, locale URL, notification
 *                                 body, reload banner)
 *
 * Replaces the literal with `2026.11.0+MisskeyA55` (semver build metadata:
 * same precedence as 2026.11.0, so peers comparing versions still see 2026.11.0)
 * and copies every runtime locale JSON `xx-YY.2026.11.0.json` to
 * `xx-YY.2026.11.0+MisskeyA55.json`, because both the client and the service
 * worker fetch `/assets/locales/<lang>.<version>.json` with the baked version.
 * The static file server (@fastify/static) resolves the literal `+` in the
 * path (decodeURI, not form decoding).
 *
 * Fail-closed: exits non-zero when the expected literals or locale files are
 * missing. Idempotent via the target marker.
 */
import { readdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const BASE = '2026.11.0';
const TARGET = '2026.11.0+MisskeyA55';
const ROOT = '/misskey/built';
const DIRS = ['_frontend_vite_', '_frontend_embed_vite_'];
const SW = join(ROOT, '_sw_dist_', 'sw.js');
const LOCALES = join(ROOT, '_frontend_dist_', 'locales');

function walk(d, out = []) {
	for (const n of readdirSync(d)) {
		const p = join(d, n);
		if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
	}
	return out;
}

const counts = {};
for (const dir of DIRS) {
	let hits = 0, files = 0;
	for (const f of walk(join(ROOT, dir))) {
		if (!f.endsWith('.js')) continue;
		const s = readFileSync(f, 'utf8');
		if (s.includes(TARGET)) continue; // already patched
		const n = s.split(BASE).length - 1;
		if (n === 0) continue;
		const out = s.split(BASE).join(TARGET);
		const chk = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: out, encoding: 'utf8' });
		if (chk.status !== 0) throw new Error(`${f}: syntax check failed: ${chk.stderr}`);
		writeFileSync(f, out);
		hits += n; files++;
	}
	counts[dir] = { files, hits };
}
if ((counts._frontend_vite_?.hits ?? 0) < 250) throw new Error(`too few vite hits: ${JSON.stringify(counts)}`);
if ((counts._frontend_embed_vite_?.hits ?? 0) < 25) throw new Error(`too few embed hits: ${JSON.stringify(counts)}`);

// sw.js is a classic script: check without --input-type=module.
{
	const s = readFileSync(SW, 'utf8');
	if (!s.includes(TARGET)) {
		const n = s.split(BASE).length - 1;
		if (n < 3) throw new Error(`sw.js: too few hits: ${n}`);
		const out = s.split(BASE).join(TARGET);
		const chk = spawnSync(process.execPath, ['--check'], { input: out, encoding: 'utf8' });
		if (chk.status !== 0) throw new Error(`sw.js: syntax check failed: ${chk.stderr}`);
		writeFileSync(SW, out);
		counts.sw = { files: 1, hits: n };
	}
}

// The client and the SW fetch /assets/locales/<lang>.<version>.json with the
// baked version; the fetch URL now contains `+`, so provide files under the
// new name (originals stay in place for anything still on the old chunks).
let copied = 0;
for (const f of readdirSync(LOCALES)) {
	const suffix = `.${BASE}.json`;
	if (f.endsWith(suffix)) {
		copyFileSync(join(LOCALES, f), join(LOCALES, f.slice(0, -suffix.length) + `.${TARGET}.json`));
		copied++;
	}
}
if (copied < 28) throw new Error(`too few locale JSONs copied: ${copied}`);

console.log(`patch-frontend-version: ${JSON.stringify(counts)}, locale copies ${copied}`);
