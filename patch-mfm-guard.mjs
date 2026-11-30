/**
 * A55 v19: MFM render guard (client-side mitigation for MFM rendering DoS).
 *
 * Injects a small helper (globalThis.__a55mfmg) into the frontend bundles and
 * hooks the shared MFM renderer (createMfmRenderer -> render fn) at two points:
 *   1. AST input:  `let v=a.parsedNodes??(a.plain?P1:P2)(a.text)`
 *      -> guarded + cached AST (originals are never mutated).
 *   2. Root output: appends a small "重いMFMを一部簡略表示しました" notice when
 *      the guard simplified something (not in plain / nowrap renders).
 * And adds a per-browser on/off item to the note "..." menu (after the A55
 * translate item; requires patch-translate.mjs to have run first).
 *
 * Limits are documented in MFM-GUARD.md. Fail-closed: the build fails when the
 * renderer shape is not found exactly once per main-frontend entry bundle.
 * Idempotent (marker /*A55_MFMG*\/).
 */
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const MAIN = process.env.VITE_DIR ?? '/misskey/built/_frontend_vite_';
const EMBED = process.env.EMBED_DIR ?? '/misskey/built/_frontend_embed_vite_';

// Runs in the browser. Serialized with toString(); must not use outer scope.
function a55MfmGuard() {
	if (globalThis.__a55mfmg) return;
	const LS = 'a55:mfmGuard';
	let on = true;
	try { on = localStorage.getItem(LS) !== 'off'; } catch {}
	// Soft limits (guard ON, default) and hard safety caps (guard OFF).
	const L = on ? {
		depth: 6, scale: 4, fns: 48, anim: 6, sparkle: 1, blur: 3, emoji: 48, uemoji: 256,
		minSpeed: 0.2, maxDelay: 10, pos: 3, scaleArg: 4, rot: 360, bw: 10, br: 100, long: 8000,
		blurFx: false, // blur never wraps / sits inside animated content
	} : {
		depth: 20, scale: 16, fns: 512, anim: 128, sparkle: 8, blur: 32, emoji: 512, uemoji: 2048,
		minSpeed: 0.05, maxDelay: 60, pos: 20, scaleArg: 5, rot: 3600, bw: 50, br: 999, long: 50000,
		blurFx: true,
	};
	const ANIM = new Set(['tada', 'jelly', 'twitch', 'shake', 'spin', 'jump', 'bounce', 'rainbow']);
	const XS = { x2: 2, x3: 3, x4: 4 };
	const num = (v) => { if (typeof v !== 'string' || v === '') return null; const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
	const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
	const fmt = (n) => String(Math.round(n * 1000) / 1000);
	const hasFx = (nodes) => {
		const st = [...(nodes || [])];
		let k = 0;
		while (st.length && k++ < 5000) {
			const n = st.pop();
			if (!n) continue;
			if (n.type === 'fn' && (ANIM.has(n.props.name) || n.props.name === 'sparkle')) return true;
			if (n.children) st.push(...n.children);
		}
		return false;
	};
	function guard(input) {
		const c = { fns: 0, anim: 0, sparkle: 0, blur: 0, emoji: 0, uemoji: 0, cut: 0 };
		const walk = (nodes, d, scale, ctx) => {
			const out = [];
			for (const n of nodes || []) {
				if (!n || typeof n !== 'object') continue;
				if (n.type === 'emojiCode') {
					if (++c.emoji > L.emoji) { c.cut++; out.push({ type: 'text', props: { text: `:${n.props.name}:` } }); } else out.push(n);
					continue;
				}
				if (n.type === 'unicodeEmoji') {
					if (++c.uemoji > L.uemoji) { c.cut++; out.push({ type: 'text', props: { text: n.props.emoji } }); } else out.push(n);
					continue;
				}
				if (n.type !== 'fn') {
					out.push(n.children ? { ...n, children: walk(n.children, d, scale, ctx) } : n);
					continue;
				}
				const name = n.props?.name;
				const args = { ...(n.props?.args || {}) };
				const unwrap = () => { c.cut++; out.push(...walk(n.children, d, scale, ctx)); };
				if (++c.fns > L.fns || d >= L.depth) { unwrap(); continue; }
				let nm = name, sc = scale, nctx = ctx;
				if (XS[name]) {
					let f = XS[name];
					while (f > 1 && scale * f > L.scale) f--;
					if (f < 2) { unwrap(); continue; }
					if (f !== XS[name]) { c.cut++; nm = 'x' + f; }
					sc = scale * f;
				} else if (name === 'tada') {
					if (scale * 1.5 > L.scale) { unwrap(); continue; }
					sc = scale * 1.5;
				} else if (name === 'scale') {
					const lim = Math.min(L.scaleArg, L.scale / scale);
					for (const k of ['x', 'y']) {
						const v = num(args[k]);
						if (v == null) continue;
						const cv = clamp(v, -lim, lim);
						if (cv !== v) { c.cut++; args[k] = fmt(cv); }
					}
					sc = scale * Math.max(1, Math.abs(num(args.x) ?? 1), Math.abs(num(args.y) ?? 1));
				} else if (name === 'position') {
					for (const k of ['x', 'y']) { const v = num(args[k]); if (v != null && Math.abs(v) > L.pos) { c.cut++; args[k] = fmt(clamp(v, -L.pos, L.pos)); } }
				} else if (name === 'rotate') {
					const v = num(args.deg); if (v != null && Math.abs(v) > L.rot) { c.cut++; args.deg = fmt(clamp(v, -L.rot, L.rot)); }
				} else if (name === 'border') {
					const w = num(args.width); if (w != null && (w < 0 || w > L.bw)) { c.cut++; args.width = fmt(clamp(w, 0, L.bw)); }
					const r = num(args.radius); if (r != null && (r < 0 || r > L.br)) { c.cut++; args.radius = fmt(clamp(r, 0, L.br)); }
				} else if (name === 'blur') {
					if (ctx.blur || ++c.blur > L.blur || (!L.blurFx && (ctx.fx || hasFx(n.children)))) { unwrap(); continue; }
					nctx = { ...ctx, blur: true };
				} else if (name === 'sparkle') {
					if (ctx.sparkle || ++c.sparkle > L.sparkle) { unwrap(); continue; }
					nctx = { ...ctx, sparkle: true, fx: true };
				}
				if (ANIM.has(name)) {
					if (++c.anim > L.anim) { unwrap(); continue; }
					nctx = { ...nctx, fx: true };
				}
				if (args.speed != null) {
					const m = typeof args.speed === 'string' && args.speed.match(/^(-?[0-9.]+)s$/);
					const v = m ? parseFloat(m[1]) : NaN;
					if (Number.isFinite(v) && v < L.minSpeed) { c.cut++; args.speed = L.minSpeed + 's'; }
				}
				if (args.delay != null) {
					const m = typeof args.delay === 'string' && args.delay.match(/^(-?[0-9.]+)s$/);
					const v = m ? parseFloat(m[1]) : NaN;
					if (Number.isFinite(v) && Math.abs(v) > L.maxDelay) { c.cut++; args.delay = (v < 0 ? -L.maxDelay : L.maxDelay) + 's'; }
				}
				out.push({ type: 'fn', props: { name: nm, args }, children: walk(n.children, d + 1, sc, nctx) });
			}
			return out;
		};
		const res = walk(input, 0, 1, {});
		if (c.cut > 0) Object.defineProperty(res, '__a55g', { value: c.cut, configurable: true });
		return res;
	}
	const byAst = new WeakMap();
	const byText = new Map();
	const G = {
		on, L, guard,
		get(a, simple, full) {
			try {
				if (a.parsedNodes) {
					let r = byAst.get(a.parsedNodes);
					if (!r) { r = guard(a.parsedNodes); byAst.set(a.parsedNodes, r); }
					return r;
				}
				const text = String(a.text);
				const plain = !!a.plain || text.length > L.long;
				const key = (plain ? '1' : '0') + text;
				let r = byText.get(key);
				if (r) { byText.delete(key); byText.set(key, r); return r; }
				r = guard((plain ? simple : full)(text));
				if (!a.plain && text.length > L.long) Object.defineProperty(r, '__a55g', { value: (r.__a55g || 0) + 1, configurable: true });
				byText.set(key, r);
				if (byText.size > 400) byText.delete(byText.keys().next().value);
				return r;
			} catch (e) {
				console.error('[a55 mfm guard]', e);
				return a.parsedNodes ?? (a.plain ? simple : full)(a.text);
			}
		},
		ind(v, h, a) {
			if (!on || !v || !v.__a55g || a.plain || a.nowrap) return [];
			return [h('span', {
				class: '_a55mfmg',
				title: 'MFMガード: 端末への負荷が大きい装飾を簡略表示しています（クリックでこのブラウザのガード設定を変更）',
				style: 'display:inline-block;margin-left:6px;font-size:.75em;opacity:.65;cursor:pointer;white-space:nowrap;',
				onClick: (e) => {
					e.stopPropagation(); e.preventDefault();
					if (window.confirm('このブラウザでMFMガードをオフにしますか？\nページを再読み込みします。安全のための上限は残ります。\n（ノートの「…」メニューから元に戻せます）')) G.set(false);
				},
			}, '（重いMFMを一部簡略表示しました）')];
		},
		set(v) { try { localStorage.setItem(LS, v ? 'on' : 'off'); } catch {} location.reload(); },
		menu() {
			return { icon: 'ti ti-sparkles', text: on ? 'MFMガードをオフ（このブラウザ）' : 'MFMガードをオン（このブラウザ）', action: () => G.set(!on) };
		},
	};
	globalThis.__a55mfmg = G;
}

const HELPER = `/*A55_MFMG_HELPER*/(${a55MfmGuard.toString()})();`;
const G = 'globalThis.__a55mfmg';

function walk(d, out = []) {
	for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else out.push(p); }
	return out;
}
function fail(m) { console.error('patch-mfm-guard: ' + m); process.exit(1); }

const RE_DEF = /;function (\w+)\((\w+)\)\{let \w+=\2\.supports\?\.navigationBehavior\?\?!1,\w+=\2\.supports\?\.emojiMenu\?\?!1;return function\(/g;
const RE_IN = /let (\w+)=(\w+)\.parsedNodes\?\?\(\2\.plain\?(\w+):(\w+)\)\(\2\.text\),/g;
const RE_OUT = /return (\w+)\(`span`,\{style:(\w+)\.nowrap\?`white-space: pre; word-wrap: normal; overflow: hidden; text-overflow: ellipsis;`:`white-space: pre-wrap;`\},(\w+)\((\w+),\2\.rootScale\?\?1\)\)\}\}/g;
const RE_MENU = /\/\*A55_TR_MENU\*\//g;

function patchTree(dir, required) {
	if (!existsSync(dir)) { if (required) fail(`missing ${dir}`); return { r: 0, m: 0, a: 0 }; }
	let r = 0, m = 0, a = 0;
	for (const f of walk(dir).filter((f) => f.endsWith('.js'))) {
		let s = readFileSync(f, 'utf8');
		const hasR = s.includes('.parsedNodes??(') && s.includes('case`x4`');
		const hasM = s.includes('/*A55_TR_MENU*/');
		if (!hasR && !hasM) continue;
		if (s.includes('/*A55_MFMG*/')) { a++; continue; }
		let changed = false;
		if (hasR) {
			const d = [...s.matchAll(RE_DEF)], i = [...s.matchAll(RE_IN)], o = [...s.matchAll(RE_OUT)];
			if (d.length !== 1 || i.length !== 1 || o.length !== 1) fail(`${f}: renderer def=${d.length} in=${i.length} out=${o.length} (want 1/1/1)`);
			if (!(d[0].index < i[0].index && i[0].index < o[0].index)) fail(`${f}: renderer pieces out of order`);
			const [inAll, V, A, P1, P2] = i[0];
			s = s.replace(inAll, `let ${V}=${G}?${G}.get(${A},${P1},${P2}):${A}.parsedNodes??(${A}.plain?${P1}:${P2})(${A}.text)/*A55_MFMG*/,`);
			const o2 = [...s.matchAll(RE_OUT)][0];
			const [outAll, H, A2, D, V2] = o2;
			if (A2 !== A || V2 !== V) fail(`${f}: renderer binding mismatch`);
			s = s.replace(outAll, outAll.replace(`${D}(${V},${A}.rootScale??1))}}`, `[...${D}(${V},${A}.rootScale??1),...(${G}?${G}.ind(${V},${H},${A}):[])])}}`));
			const d2 = [...s.matchAll(RE_DEF)][0];
			s = s.slice(0, d2.index + 1) + HELPER + s.slice(d2.index + 1);
			r++; changed = true;
		}
		if (hasM) {
			const mm = [...s.matchAll(RE_MENU)];
			if (mm.length !== 1) fail(`${f}: translate menu marker x${mm.length}`);
			const before = s.slice(Math.max(0, mm[0].index - 200), mm[0].index);
			const pm = before.match(/\(\(e\)=>e&&(\w+)\.push\(e\)\)\(globalThis\.__a55tr\?\.menu\(\w+\)\)$/);
			if (!pm) fail(`${f}: translate menu push shape changed`);
			s = s.replace('/*A55_TR_MENU*/', `/*A55_TR_MENU*/,((e)=>e&&${pm[1]}.push(e))(${G}?.menu())/*A55_MFMG*/`);
			m++; changed = true;
		}
		if (changed) {
			const chk = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: s, encoding: 'utf8' });
			if (chk.status !== 0) fail(`${f}: syntax check failed: ${chk.stderr.slice(0, 500)}`);
			writeFileSync(f, s);
		}
	}
	return { r, m, a };
}

const main = patchTree(MAIN, true);
if (main.r + main.a === 0) fail('MFM renderer not found in main frontend');
if (main.m === 0 && main.a === 0) fail('translate menu marker not found (run patch-translate.mjs first)');
const embed = patchTree(EMBED, false);
console.log(`patch-mfm-guard: main renderer ${main.r}, menu ${main.m}, already ${main.a}; embed renderer ${embed.r}, already ${embed.a}`);
