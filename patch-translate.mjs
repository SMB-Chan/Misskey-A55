/**
 * smb-chan.dev auto-translation (A55-TR). Runs after patch-built.mjs on the
 * built 2026.10.1 bundle. Kept apart from patch-built.mjs, whose charter is
 * "do not add features".
 *
 * Backend: notes/translate falls through to built/a55-translate.js (an
 * OpenAI-compatible provider with a Postgres cache and a daily cap) when no
 * DeepL key is set. meta.translatorAvailable also turns on when
 * TRANSLATE_API_URL and TRANSLATE_API_KEY are set.
 *
 * Frontend: the shared note composable (MkNote, MkNoteDetailed) asks for a
 * translation once a public/home Korean note scrolls into view. The body
 * and CW are then swapped for the translation, with a per-note
 * "show original" toggle. A per-browser on/off switch goes in the note menu.
 *
 * Every site is matched by shape and must match the expected count, or the
 * build fails (same fail-closed rule as patch-built.mjs).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.env.MISSKEY_ROOT ?? '/misskey';
const builtDir = process.env.BUILT_DIR ?? join(root, 'packages/backend/built');
const frontDir = process.env.FRONT_DIR ?? join(root, 'built', '_frontend_vite_');
const touched = new Set();

function writeChecked(file, text) {
	writeFileSync(file, text);
	touched.add(file);
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function fail(msg) { throw new Error(`[patch-translate] ${msg}`); }

// ---------------------------------------------------------------- backend
const backendFiles = readdirSync(builtDir).filter((n) => n.endsWith('.js')).map((n) => join(builtDir, n));

let endpointDone = 0;
for (const file of backendFiles) {
	let src = readFileSync(file, 'utf8');
	if (!src.includes('Translate of notes unavailable.')) continue;
	if (src.includes('/*A55_TRANSLATE*/')) { endpointDone++; continue; }

	const h = src.match(/super\((\w+),(\w+),async\((\w+),(\w+)\)=>\{if\(!\(await this\.roleService\.getUserPolicies\(\4\.id\)\)\.canUseTranslator\)throw new ApiError\(\1\.errors\.unavailable\);let (\w+)=await this\.getterService\.getNote\(\3\.noteId\)/);
	if (!h) fail(`translate handler shape missing in ${file}`);
	const [hAll, META, PDEF, P, ME, NOTE] = h;
	// Post-form drafts (a55draft) are not notes: handled before the note lookup.
	const getNote = `let ${NOTE}=await this.getterService.getNote(${P}.noteId)`;
	src = src.replace(hAll, hAll.slice(0, -getNote.length) + `if(${P}.a55mfm!=null){if(process.env.A55_MFM!==\`1\`&&process.env.A55_MFM!==\`true\`)throw new ApiError(${META}.errors.unavailable);let __a55m=await(await import("./a55-mfm.js")).assistMfm({db:this.__a55db,userId:${ME}.id,text:${P}.a55mfm.text,instruction:${P}.a55mfm.instruction,selected:${P}.a55mfm.selected});if(__a55m.error)throw new ApiError(${META}.errors.unavailable);return __a55m.res}if(${P}.a55draft!=null){let __a55ctx=null;if(${P}.a55draft.contextNoteId!=null){try{let __a55cn=await this.getterService.getNote(${P}.a55draft.contextNoteId);if(await this.noteEntityService.isVisibleForMe(__a55cn,${ME}.id)&&!(await this.noteEntityService.pack(__a55cn,${ME})).isHidden)__a55ctx={id:__a55cn.id,text:String((__a55cn.cw??\`\`)+\`\\n\`+(__a55cn.text??\`\`)).slice(0,1e3),vis:__a55cn.visibility}}catch{}}let __a55d=await(await import("./a55-translate.js")).translateDraft({db:this.__a55db,userId:${ME}.id,draft:${P}.a55draft,targetLang:${P}.targetLang,context:__a55ctx});if(__a55d.error)throw new ApiError(${META}.errors.unavailable);return __a55d.res}if(${P}.noteId==null)throw new ApiError(${META}.errors.noSuchNote);/*A55_TR_DRAFT*/` + getNote);

	const ctorFrom = `constructor(e,t,n,r,i){super(${META},${PDEF},`;
	if (src.split(ctorFrom).length !== 2) fail('translate constructor not unique');
	src = src.replace(ctorFrom, `constructor(e,t,n,r,i,__a55db){super(${META},${PDEF},`);

	const deepl = `if(this.serverSettings.deeplAuthKey==null)throw new ApiError(${META}.errors.unavailable);`;
	if (src.split(deepl).length !== 2) fail('deepl guard not unique');
	src = src.replace(deepl, `if(this.serverSettings.deeplAuthKey==null){let __a55r=await(await import("./a55-translate.js")).translateNote({db:this.__a55db,note:${NOTE},targetLang:${P}.targetLang,auto:${P}.auto===!0});if(__a55r.error)throw new ApiError(${META}.errors.unavailable);return __a55r.res}/*A55_TRANSLATE*/`);

	const tail = src.slice(src.indexOf('/*A55_TRANSLATE*/'));
	const di = tail.match(/this\.httpRequestService=r,this\.roleService=i\}\};(_default\$\d+)=(\w+)\(\[(\w+)\(\),(\w+)\(0,(\w+)\((\w+)\.meta\)\),(\w+)\(`design:paramtypes`,\[([^\]]*)\]\)\],\1\)/);
	if (!di || tail.indexOf(di[0]) > 4000) fail('translate DI block missing');
	const [diAll, CLS, DEC, INJ, PARAM, INJECT, DI, META_FN, TYPES] = di;
	src = src.replace(diAll, `this.httpRequestService=r,this.roleService=i,this.__a55db=__a55db}};${CLS}=${DEC}([${INJ}(),${PARAM}(0,${INJECT}(${DI}.meta)),${PARAM}(5,${INJECT}(${DI}.db)),${META_FN}(\`design:paramtypes\`,[${TYPES},Object])],${CLS})`);

	const pdefFrom = `${PDEF}={type:\`object\`,properties:{noteId:{type:\`string\`,format:\`misskey:id\`},targetLang:{type:\`string\`}},required:[\`noteId\`,\`targetLang\`]}`;
	if (src.split(pdefFrom).length !== 2) fail('translate paramDef not unique');
	src = src.replace(pdefFrom, `${PDEF}={type:\`object\`,properties:{noteId:{type:\`string\`,format:\`misskey:id\`},targetLang:{type:\`string\`},auto:{type:\`boolean\`},a55draft:{type:\`object\`,properties:{text:{type:\`string\`,nullable:!0,maxLength:1e4},cw:{type:\`string\`,nullable:!0,maxLength:1e3},contextNoteId:{type:\`string\`,format:\`misskey:id\`,nullable:!0}}},a55mfm:{type:\`object\`,properties:{text:{type:\`string\`,nullable:!0,maxLength:1e4},instruction:{type:\`string\`,maxLength:500},selected:{type:\`string\`,nullable:!0,maxLength:1e4}}}},required:[\`targetLang\`]}`);

	const metaFrom = `${META}={tags:[\`notes\`],requireCredential:!0,kind:\`read:account\`,res:`;
	if (src.split(metaFrom).length !== 2) fail('translate meta not unique');
	src = src.replace(metaFrom, `${META}={tags:[\`notes\`],requireCredential:!0,kind:\`read:account\`,limit:{duration:36e5,max:600},res:`);

	writeChecked(file, src);
	endpointDone++;
	console.log(`patched notes/translate: ${file}`);
}
if (endpointDone !== 1) fail(`expected 1 translate endpoint, found ${endpointDone}`);

let availDone = 0;
const availEnv = '(!!process.env.TRANSLATE_API_URL&&!!process.env.TRANSLATE_API_KEY)/*A55_TR_AVAIL*/';
for (const file of backendFiles) {
	const src = readFileSync(file, 'utf8');
	const re = /translatorAvailable:(\w+)\.deeplAuthKey!=null,/g;
	const n = (src.match(re) ?? []).length;
	if (n === 0) { availDone += (src.match(/A55_TR_AVAIL/g) ?? []).length; continue; }
	writeChecked(file, src.replace(re, (_, v) => `translatorAvailable:${v}.deeplAuthKey!=null||${availEnv},`));
	availDone += n;
}
if (availDone !== 2) fail(`expected 2 translatorAvailable sites, found ${availDone}`);
console.log('patched translatorAvailable: 2');

// --------------------------------------------------------------- frontend
const A55_KO_DETECT = `function(s){s=String(s??\`\`).replace(/https?:\\/\\/\\S+/g,\` \`).replace(/@[\\w.-]+(?:@[\\w.-]+)?/g,\` \`).replace(/#\\S+/g,\` \`).replace(/:[\\w+-]+:/g,\` \`).replace(/\\$\\[[\\w.,=-]+\\s?/g,\` \`);if(/[\\u3041-\\u309f\\u30a1-\\u30ff\\uff66-\\uff9f]/.test(s))return!1;const l=s.match(/\\p{L}/gu);if(!l)return!1;let k=0;for(const c of l)/[\\u1100-\\u11ff\\u3130-\\u318f\\uac00-\\ud7af]/.test(c)&&k++;return k/l.length>=.2}`;

// Runs in the browser. Serialized with toString(), so it must not use
// anything from this file's scope.
function a55TrHelper(KO) {
	if (globalThis.__a55tr) return;
	const LS = 'a55:autoTranslate';
	const NAMES = { ko: '韓国語', en: '英語', zh: '中国語', ja: '日本語', es: 'スペイン語', fr: 'フランス語', de: 'ドイツ語', ru: 'ロシア語', pt: 'ポルトガル語', it: 'イタリア語', th: 'タイ語', vi: 'ベトナム語', id: 'インドネシア語', uk: 'ウクライナ語', tr: 'トルコ語', ar: 'アラビア語' };
	const on = () => { try { return localStorage.getItem(LS) !== 'off'; } catch { return true; } };
	let io = null;
	const cbs = new Map();
	function observe(el, fn) {
		if (typeof IntersectionObserver === 'undefined') { fn(); return; }
		io ??= new IntersectionObserver((es) => {
			for (const e of es) {
				if (!e.isIntersecting) continue;
				const f = cbs.get(e.target);
				cbs.delete(e.target); io.unobserve(e.target); f && f();
			}
		}, { rootMargin: '200px 0px' });
		cbs.set(el, fn); io.observe(el);
	}
	setInterval(() => { for (const el of cbs.keys()) if (!el.isConnected) { cbs.delete(el); io?.unobserve(el); } }, 60000);
	const okVis = (n) => !!n && (n.visibility === 'public' || n.visibility === 'home');
	const fromRes = (r) => r?.a55?.skip
		? { sourceLang: r.sourceLang, text: r.text, __a55auto: true, __a55skip: true }
		: { sourceLang: r.sourceLang, text: r.text, __a55auto: true, __a55orig: false, __a55cw: r.a55?.cw ?? null, __a55text: r.a55?.text ?? null };
	const FOOT = '※機械翻訳を使用しています / 기계 번역을 사용했습니다';
	const LEAD = /^(?:\s*@[\w.-]+(?:@[\w.-]+)?)+\s+/;
	const drafts = new WeakMap();
	const busy = new WeakSet();
	function toast(msg, warn) {
		try {
			const d = document.createElement('div');
			d.textContent = msg; // never innerHTML
			d.className = '_a55toast';
			d.setAttribute('role', 'status');
			d.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483000;max-width:min(90vw,480px);padding:10px 16px;border-radius:10px;font-size:.9em;line-height:1.45;box-shadow:0 4px 16px rgba(0,0,0,.25);' + (warn ? 'background:#d9534f;color:#fff' : 'background:var(--MI_THEME-panel,#333);color:var(--MI_THEME-fg,#fff);border:1px solid var(--MI_THEME-divider,#555)');
			document.body.appendChild(d);
			setTimeout(() => d.remove(), warn ? 6000 : 3500);
		} catch {}
	}
	// insertText keeps the browser's native undo stack, so Ctrl+Z works.
	function setText(c, v) {
		const el = c.el?.value;
		if (el && typeof document.execCommand === 'function') {
			try {
				el.focus(); el.select();
				if (document.execCommand('insertText', false, v) && el.value === v) { if (c.text.value !== v) c.text.value = v; return; }
			} catch {}
		}
		c.text.value = v;
	}
	const T = {
		isKorean: KO, on, fromRes, okVis, _api: null, _ls: null, _inst: null, _me: null,
		set(v) { try { localStorage.setItem(LS, v ? 'on' : 'off'); } catch {} },
		lang() { return String(T._ls?.getItem('lang') ?? navigator.language ?? 'ja'); },
		attach(o) {
			try {
				if (o.mock) return;
				T._api ??= o.api; T._ls ??= o.ls; if (o.inst) T._inst = o.inst; if (o.me) T._me = o.me;
				if (!T._me || !T._inst?.translatorAvailable || !T._api || !on()) return;
				const n = o.note;
				if (!okVis(n) || !KO((n.cw ?? '') + '\n' + (n.text ?? ''))) return;
				const lang = T.lang();
				if (lang.toLowerCase().startsWith('ko')) return;
				const go = () => {
					if (o.tr.value != null) return;
					T._api('notes/translate', { noteId: n.id, targetLang: lang, auto: true }).then((r) => {
						if (r && r.a55 && !r.a55.skip && o.tr.value == null) o.tr.value = fromRes(r);
					}).catch(() => {});
				};
				setTimeout(() => { const el = o.root?.value; typeof Element !== 'undefined' && el instanceof Element ? observe(el, go) : go(); }, 0);
			} catch (e) { console.error(e); }
		},
		// footer button
		canBtn(n) { return !!(T._me && T._inst?.translatorAvailable && T._api && n && ((n.text ?? '').trim() !== '' || (n.cw ?? '').trim() !== '')); },
		btnOn(tr) { return T.X(tr); },
		manual(n, ref, ing) {
			const cur = ref.value;
			if (cur?.__a55auto) {
				if (cur.__a55skip || cur.__a55err) { ref.value = null; return; }
				ref.value = { ...cur, __a55orig: !cur.__a55orig };
				return;
			}
			if (cur?.a55 && !cur.a55.skip) { ref.value = fromRes(cur); return; }
			if (ing?.value) return;
			if (ing) ing.value = true;
			ref.value = null;
			T._api('notes/translate', { noteId: n.id, targetLang: T.lang(), auto: false })
				.then((r) => { ref.value = r ? fromRes(r) : { __a55auto: true, __a55err: true }; })
				.catch(() => { ref.value = { __a55auto: true, __a55err: true }; })
				.finally(() => { if (ing) ing.value = false; });
		},
		X(tr) { return !!(tr && tr.__a55auto && !tr.__a55orig && !tr.__a55skip && !tr.__a55err); },
		T(tr, v) { return T.X(tr) && tr.__a55text != null ? tr.__a55text : v; },
		C(tr, v) { return T.X(tr) && tr.__a55cw != null ? tr.__a55cw : v; },
		bar(tr, ref, R, C) {
			const orig = !!tr.__a55orig;
			const name = NAMES[tr.sourceLang] ?? tr.sourceLang ?? '不明な言語';
			const label = tr.__a55err ? '翻訳できませんでした（クリックで閉じる）'
				: tr.__a55skip ? name + 'のため翻訳不要（クリックで閉じる）'
				: orig ? '翻訳を表示' : name + 'から翻訳・原文を表示';
			const key = tr.__a55err ? 'a55e' : tr.__a55skip ? 'a55s' : orig ? 'a55o' : 'a55t';
			return C(), R('div', { key, class: '_a55tr', style: 'margin-top:6px;font-size:.85em;opacity:.8;cursor:pointer;color:var(--MI_THEME-accent)', onClick: (e) => {
				e.stopPropagation();
				ref.value = tr.__a55err || tr.__a55skip ? null : { ...tr, __a55orig: !orig };
			} }, label, 1);
		},
		// ---- post form: JA draft -> KO + original + machine-translation note
		FOOT,
		draftOn(text) { return String(text ?? '').includes(FOOT); },
		async draft(c, ev) {
			const btn = ev?.currentTarget ?? null;
			if (busy.has(c.text)) return;
			const cur = String(c.text.value ?? '');
			const st = drafts.get(c.text);
			if (st && cur.includes(FOOT)) {
				if (cur !== st.combined && !confirm('翻訳後に編集した内容を破棄して、翻訳前の下書きに戻しますか？')) return;
				c.useCw.value = st.useCw; c.cw.value = st.cw;
				setText(c, st.text);
				drafts.delete(c.text);
				toast('翻訳前の下書きに戻しました');
				return;
			}
			if (cur.includes(FOOT)) { toast('この下書きはすでに翻訳済みです', true); return; }
			const m = cur.match(LEAD);
			const lead = m ? m[0] : '';
			const body = cur.slice(lead.length).replace(/\s+$/, '');
			const useCw = !!c.useCw.value;
			const cwOrig = c.cw.value ?? null;
			const cwSrc = useCw && String(cwOrig ?? '').trim() !== '' ? String(cwOrig) : null;
			if (body.trim() === '' && cwSrc == null) { toast('翻訳する本文がありません', true); return; }
			busy.add(c.text);
			if (btn) { btn.disabled = true; btn.style.opacity = '.4'; }
			try {
				const lang = T.draftLang();
				const r = await c.api('notes/translate', { targetLang: lang, a55draft: { text: body.trim() === '' ? null : body, cw: cwSrc, contextNoteId: (c.reply && (c.reply.value || c.reply).id) || null } });
				if (String(c.text.value ?? '') !== cur || !!c.useCw.value !== useCw || (c.cw.value ?? null) !== cwOrig) { toast('翻訳中に下書きが変更されたため、反映しませんでした', true); return; }
				if (!r?.a55?.draft) throw new Error('bad response');
				if (r.a55.skip) { toast('翻訳できる日本語が見つかりませんでした（下書きはそのままです）', true); return; }
				const ko = String(r.a55.text ?? '').replace(/\s+$/, '');
				const combined = body.trim() === '' ? `${lead}${FOOT}` : `${lead}${ko}\n\n---\n${body}\n\n${FOOT}`;
				drafts.set(c.text, { text: cur, useCw, cw: cwOrig, combined });
				if (cwSrc != null) c.cw.value = `${String(r.a55.cw ?? cwSrc).trim()} / ${cwSrc.trim()}`;
				setText(c, combined);
				const over = [];
				if (c.len.value > c.max.value) over.push(`本文 ${c.len.value} / ${c.max.value}`);
				if (c.cwMax != null && String(c.cw.value ?? '').length > c.cwMax) over.push(`注釈 ${String(c.cw.value).length} / ${c.cwMax}`);
				if (over.length) toast(`最大文字数を超えています（${over.join('、')}）。投稿前に短くしてください`, true);
				else toast((lang === 'en' ? '英語' : '韓国語') + 'に翻訳しました。もう一度押すか Ctrl+Z で元に戻せます');
			} catch (e) {
				toast('翻訳できませんでした。下書きはそのままです' + (e?.code ? `（${e.code}）` : ''), true);
			} finally {
				busy.delete(c.text);
				if (btn) { btn.disabled = false; btn.style.opacity = ''; }
			}
		},
		menu(inst) {
			if (!inst?.translatorAvailable) return null;
			const cur = on();
			return { icon: 'ti ti-language-hiragana', text: cur ? '自動翻訳をオフ（このブラウザ）' : '自動翻訳をオン（このブラウザ）', action: () => { T.set(!cur); location.reload(); } };
		},
		draftLang() {
			try { const v = localStorage.getItem('a55:draftLang'); return v === 'en' || v === 'ko' ? v : 'ko'; } catch { return 'ko'; }
		},
		setDraftLang(v) { try { localStorage.setItem('a55:draftLang', v === 'en' ? 'en' : 'ko'); } catch {} },
		draftLabel(c) {
			const lang = T.draftLang();
			const name = lang === 'en' ? '英語' : '韓国語';
			const reply = c && (c.reply && (c.reply.value || c.reply));
			const ctx = !!(reply && lang === 'ko' && KO((reply.cw ?? '') + '\n' + (reply.text ?? '')));
			return name + 'に翻訳' + (ctx ? '（返信先を考慮）' : '');
		},
		langMenu(c, ev) {
			ev && ev.preventDefault(); ev && ev.stopPropagation();
			const existing = document.getElementById('_a55langmenu');
			if (existing) { existing.remove(); return; }
			const menu = document.createElement('div');
			menu.id = '_a55langmenu';
			menu.setAttribute('role', 'menu');
			menu.style.cssText = 'position:fixed;z-index:2147483001;min-width:160px;padding:6px;border-radius:10px;background:var(--MI_THEME-panel,#222);color:var(--MI_THEME-fg,#fff);border:1px solid var(--MI_THEME-divider,#555);box-shadow:0 8px 24px rgba(0,0,0,.3);';
			const cur = T.draftLang();
			for (const [id, label] of [['ko', '한국어（韓国語）'], ['en', 'English（英語）']]) {
				const b = document.createElement('button');
				b.type = 'button';
				b.textContent = (cur === id ? '✓ ' : '   ') + label;
				b.style.cssText = 'display:block;width:100%;text-align:left;padding:8px 10px;border:0;background:transparent;color:inherit;cursor:pointer;border-radius:6px;font:inherit;';
				b.onmouseenter = () => { b.style.background = 'var(--MI-accentedBg,#333)'; };
				b.onmouseleave = () => { b.style.background = 'transparent'; };
				b.onclick = (e) => { e.stopPropagation(); T.setDraftLang(id); menu.remove(); toast((id === 'en' ? '英語' : '韓国語') + 'に切り替えました'); };
				menu.appendChild(b);
			}
			document.body.appendChild(menu);
			const r = (ev && ev.currentTarget && ev.currentTarget.getBoundingClientRect) ? ev.currentTarget.getBoundingClientRect() : { left: 20, bottom: 80, right: 80 };
			menu.style.left = Math.max(8, Math.min(r.left, innerWidth - 180)) + 'px';
			menu.style.top = (r.bottom + 4) + 'px';
			const close = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', close, true); } };
			setTimeout(() => document.addEventListener('click', close, true), 0);
		},
		view(note, tr) {
			if (!T.X(tr) || !note) return note;
			return Object.assign({}, note, { text: tr.__a55text != null ? tr.__a55text : note.text, cw: tr.__a55cw != null ? tr.__a55cw : note.cw });
		},
		attachSub(o) { return T.attach(o); },
		_modal({ title, body, inputPlaceholder, confirmText, cancelText }) {
			return new Promise((resolve) => {
				const wrap = document.createElement('div');
				wrap.setAttribute('role', 'dialog');
				wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483002;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;';
				const box = document.createElement('div');
				box.style.cssText = 'max-width:min(92vw,480px);width:100%;max-height:86vh;overflow:auto;background:var(--MI_THEME-panel,#222);color:var(--MI_THEME-fg,#fff);border-radius:14px;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.4);';
				const h = document.createElement('h3');
				h.textContent = title; h.style.cssText = 'margin:0 0 10px;font-size:1.05em;';
				box.appendChild(h);
				if (body) {
					const pre = document.createElement('pre');
					pre.textContent = body;
					pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;font:12px/1.45 ui-monospace,monospace;background:rgba(127,127,127,.12);padding:10px;border-radius:8px;max-height:40vh;overflow:auto;';
					box.appendChild(pre);
				}
				let input = null;
				if (inputPlaceholder != null) {
					input = document.createElement('textarea');
					input.placeholder = inputPlaceholder;
					input.rows = 3;
					input.style.cssText = 'width:100%;margin:8px 0;padding:8px;border-radius:8px;border:1px solid var(--MI_THEME-divider,#555);background:transparent;color:inherit;font:inherit;box-sizing:border-box;';
					box.appendChild(input);
				}
				const row = document.createElement('div');
				row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px;';
				const cancel = document.createElement('button');
				cancel.type = 'button'; cancel.textContent = cancelText || 'キャンセル';
				cancel.style.cssText = 'padding:6px 12px;border-radius:8px;border:1px solid var(--MI_THEME-divider,#555);background:transparent;color:inherit;cursor:pointer;font:inherit;';
				const ok = document.createElement('button');
				ok.type = 'button'; ok.textContent = confirmText || 'OK';
				ok.style.cssText = 'padding:6px 12px;border-radius:8px;border:0;background:var(--MI_THEME-accent,#59f);color:#fff;cursor:pointer;font:inherit;';
				const done = (v) => { wrap.remove(); resolve(v); };
				cancel.onclick = () => done(null);
				ok.onclick = () => done(input ? input.value : true);
				wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
				row.appendChild(cancel); row.appendChild(ok);
				box.appendChild(row); wrap.appendChild(box);
				wrap.addEventListener('click', (e) => { if (e.target === wrap) done(null); });
				document.body.appendChild(wrap);
				(input || ok).focus();
			});
		},
		async mfmAssist(c) {
			if (busy.has(c.text)) return;
			const inst = await T._modal({ title: 'MFM を手伝ってもらう', inputPlaceholder: '例: 虹色にして揺らす / この行だけ大きく', confirmText: '生成する' });
			if (inst == null || String(inst).trim() === '') return;
			const el = c.el && c.el.value;
			const full = String(c.text.value ?? '');
			const selected = (el && typeof el.selectionStart === 'number' && el.selectionEnd > el.selectionStart)
				? full.slice(el.selectionStart, el.selectionEnd) : null;
			const src = selected || full;
			if (String(src).trim() === '') { toast('装飾する本文がありません', true); return; }
			busy.add(c.text);
			try {
				const r = await c.api('notes/translate', { targetLang: 'ja', a55mfm: { text: full, instruction: String(inst).trim(), selected } });
				if (!r || !r.mfm) throw new Error('bad response');
				const ok = await T._modal({ title: 'この MFM を挿入しますか？（見た目は投稿プレビューで確認できます）', body: r.mfm, confirmText: '挿入する' });
				if (!ok) return;
				if (selected && el && typeof el.selectionStart === 'number') {
					const a = el.selectionStart, b = el.selectionEnd;
					const next = full.slice(0, a) + r.mfm + full.slice(b);
					setText(c, next);
				} else setText(c, r.mfm);
				toast('MFM を挿入しました。Ctrl+Z で元に戻せます');
			} catch (e) {
				toast('MFM を生成できませんでした' + (e && e.code ? `（${e.code}）` : ''), true);
			} finally { busy.delete(c.text); }
		},
		mfmLint(c) {
			const s = String(c.text.value ?? '');
			if (s.trim() === '') { toast('点検する本文がありません', true); return; }
			let depth = 0;
			for (let i = 0; i < s.length; i++) {
				if (s[i] === '$' && s[i + 1] === '[') { depth++; i++; }
				else if (s[i] === ']' && depth > 0) depth--;
			}
			const unknown = [];
			const re = /\$\[([a-zA-Z0-9]+)/g;
			const allowed = { tada:1,jelly:1,twitch:1,shake:1,spin:1,jump:1,bounce:1,flip:1,x2:1,x3:1,x4:1,scale:1,position:1,fg:1,bg:1,border:1,font:1,blur:1,rainbow:1,sparkle:1,rotate:1,ruby:1,unixtime:1 };
			let m;
			while ((m = re.exec(s))) { if (!allowed[m[1]]) unknown.push(m[1]); }
			if (depth === 0 && unknown.length === 0) { toast('MFM の明らかな問題は見つかりませんでした'); return; }
			const parts = [];
			if (depth > 0) parts.push(`$[ が ${depth} 個閉じていません`);
			if (unknown.length) parts.push('未知の関数: ' + [...new Set(unknown)].join(', '));
			const fixed = depth > 0 ? s + ']'.repeat(depth) : null;
			if (fixed) {
				T._modal({ title: 'MFM の点検', body: parts.join('\n') + '\n\n閉じブラケットを足した案:\n' + fixed, confirmText: 'この案を入れる' }).then((ok) => {
					if (ok) { setText(c, fixed); toast('閉じタグを足しました'); }
				});
			} else toast(parts.join(' / '), true);
		},
		mfmMenu(c, ev) {
			ev && ev.preventDefault(); ev && ev.stopPropagation();
			const existing = document.getElementById('_a55mfmmenu');
			if (existing) { existing.remove(); return; }
			const menu = document.createElement('div');
			menu.id = '_a55mfmmenu';
			menu.style.cssText = 'position:fixed;z-index:2147483001;min-width:180px;padding:6px;border-radius:10px;background:var(--MI_THEME-panel,#222);color:var(--MI_THEME-fg,#fff);border:1px solid var(--MI_THEME-divider,#555);box-shadow:0 8px 24px rgba(0,0,0,.3);';
			for (const [label, fn] of [['自然言語で装飾', () => T.mfmAssist(c)], ['下書きの MFM を点検', () => T.mfmLint(c)]]) {
				const b = document.createElement('button');
				b.type = 'button'; b.textContent = label;
				b.style.cssText = 'display:block;width:100%;text-align:left;padding:8px 10px;border:0;background:transparent;color:inherit;cursor:pointer;border-radius:6px;font:inherit;';
				b.onclick = (e) => { e.stopPropagation(); menu.remove(); fn(); };
				menu.appendChild(b);
			}
			document.body.appendChild(menu);
			const r = ev && ev.currentTarget ? ev.currentTarget.getBoundingClientRect() : { left: 20, bottom: 80 };
			menu.style.left = Math.max(8, Math.min(r.left, innerWidth - 200)) + 'px';
			menu.style.top = (r.bottom + 4) + 'px';
			const close = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', close, true); } };
			setTimeout(() => document.addEventListener('click', close, true), 0);
		},
	};
	globalThis.__a55tr = T;
}
const HELPER = `\n;/*A55_TR_HELPER*/(${a55TrHelper.toString()})(${A55_KO_DETECT});\n`;

const frontFiles = [];
(function walk(dir) {
	for (const ent of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, ent.name);
		if (ent.isDirectory()) walk(p);
		else if (ent.name.endsWith('.js')) frontFiles.push(p);
	}
})(frontDir);

const G = 'globalThis.__a55tr';
// Patch one template (MkNote or MkNoteDetailed) inside a chunk string.
function patchTemplate(src, file) {
	const ds = [...src.matchAll(/(?<!return)\{note:\w+,appearNote:\w+,\$appearNote:\w+,[^}]*?translating:(\w+),translation:(\w+),/g)];
	if (ds.length > 1) fail(`multiple note templates in ${file}`);
	const d = ds[0];
	if (!d) return null;
	const [, TRING, TR] = d;
	let hits = 0;
	let bodyNames;
	// body Mfm
	const body = new RegExp(`(\\w)\\((\\w+)\\)\\.text\\?\\((\\w+)\\(\\),(\\w+)\\((\\w+),\\{key:2,parsedNodes:\\1\\((\\w+)\\),text:\\1\\(\\2\\)\\.text,author:`, 'g');
	const bodyM = [...src.matchAll(body)];
	if (bodyM.length !== 1) fail(`body Mfm matched ${bodyM.length} in ${file}`);
	{
		const [all, U, W, OB, CB, MFM, PARSED] = bodyM[0];
		bodyNames = { U, W, OB, CB };
		src = src.replace(all, `${U}(${W}).text?(${OB}(),${CB}(${MFM},{key:2,parsedNodes:${G}?.X(${U}(${TR}))?null:${U}(${PARSED}),text:${G}?${G}.T(${U}(${TR}),${U}(${W}).text):${U}(${W}).text,author:`);
		hits++;
	}
	// CW Mfm
	const cw = new RegExp(`(\\w)\\((\\w+)\\)\\.cw==\`\`\\?(\\w+)\\(\`\`,!0\\):\\((\\w+)\\(\\),(\\w+)\\((\\w+),\\{key:0,text:\\1\\(\\2\\)\\.cw,author:`, 'g');
	const cwM = [...src.matchAll(cw)];
	if (cwM.length !== 1) fail(`cw Mfm matched ${cwM.length} in ${file}`);
	// comment-vnode factory used by this template (v-if placeholders); A55 v18
	// uses it instead of raw null so optimized (block) mounts never see a null child.
	const CMTV = cwM[0][3];
	{
		const [all, U, W] = cwM[0];
		src = src.replace(all, all.replace(`text:${U}(${W}).cw,author:`, `text:${G}?${G}.C(${U}(${TR}),${U}(${W}).cw):${U}(${W}).cw,author:`));
		hits++;
	}
	// translation block -> X-style bar for auto translations
	const blk = new RegExp(`(\\w)\\(${esc(TRING)}\\)\\|\\|\\1\\(${esc(TR)}\\)\\?\\((\\w+)\\(\\),(\\w+)\\(\`div\`,\\{key:\\d+,class:\`\\w+\`\\}`, 'g');
	const blkM = [...src.matchAll(blk)];
	if (blkM.length !== 1) fail(`translation block matched ${blkM.length} in ${file}`);
	{
		const [all, U, OB, CEB] = blkM[0];
		src = src.replace(all, `${U}(${TR})?.__a55auto&&${G}?${G}.bar(${U}(${TR}),${TR},${CEB},${OB}):${all}`);
		hits++;
	}
	// CW-adjacent 翻訳 button + auto bar: visible even when the body is folded
	{
		const { U, W, OB, CB } = bodyNames;
		const cwBar = new RegExp('(\\w+)\\((\\w+),\\{modelValue:(\\w+)\\((\\w+)\\),"onUpdate:modelValue":[^,]+,text:(\\w+)\\((\\w+)\\)\\.text,renote:\\5\\(\\6\\)\\.renote,files:\\5\\(\\6\\)\\.files,poll:\\5\\(\\6\\)\\.poll(?:,style:\\{margin:`4px 0`\\})?\\},null,8,\\[`modelValue`,`text`,`renote`,`files`,`poll`\\]\\)', 'g');
		const cwBarM = [...src.matchAll(cwBar)];
		if (cwBarM.length !== 1) fail(`cw-adjacent bar matched ${cwBarM.length} in ${file}`);
		const all = cwBarM[0][0];
		const extra = `,${G}?.canBtn(${U}(${W}))?(${OB}(),${CB}(\`button\`,{key:\`a55trcw\`,class:\`_button\`,title:\`翻訳\`,"aria-label":\`翻訳\`,"data-testid":\`a55-cw-translate\`,style:\`margin-left:8px;font-size:.85em;color:var(--MI_THEME-accent)\`,onClick:e=>{e.stopPropagation(),${G}.manual(${U}(${W}),${TR},${TRING})}},[\`翻訳\`],8,[\`onClick\`])):${CMTV}(\`\`,!0),${U}(${TR})?.__a55auto&&${G}?${G}.bar(${U}(${TR}),${TR},${CB},${OB}):${CMTV}(\`\`,!0)/*A55_TR_CWBAR*/`;
		src = src.replace(all, all + extra);
		if (src.includes(':null/*A55_TR_CWBAR*/') || /\)\):null,\w+\(\w+\)\?\.__a55auto/.test(src)) fail(`cw-adjacent bar still has a null child in ${file}`);
		hits++;
	}
	// footer translate button (Misskey subsets tabler icons: only ti-language-hiragana exists), placed right before the "..." menu button
	const foot = new RegExp(`(\\w+)\\(\`\`,!0\\),(\\w+)\\(\`button\`,\\{ref_key:\`menuButton\`,ref:\\w+,class:\`([^\`]+)\``, 'g');
	const footM = [...src.matchAll(foot)];
	if (footM.length !== 1) fail(`footer menu button matched ${footM.length} in ${file}`);
	{
		const [all, CMT, VN, CLS] = footM[0];
		const { U, W, OB, CB } = bodyNames;
		const btnExpr = `${G}?.canBtn(${U}(${W}))?(${OB}(),${CB}(\`button\`,{key:\`a55trb\`,class:\`${CLS}\`,title:\`翻訳\`,"aria-label":\`翻訳\`,onClick:e=>{e.stopPropagation(),${G}.manual(${U}(${W}),${TR},${TRING})}},[${VN}(\`i\`,{class:\`ti ti-language-hiragana\`,style:${G}.btnOn(${U}(${TR}))?\`color:var(--MI_THEME-accent)\`:\`\`},null,4)],8,[\`onClick\`])):${CMT}(\`\`,!0)`;
		src = src.replace(all, `${CMT}(\`\`,!0),${btnExpr}/*A55_TR_BTN*/,${VN}(\`button\`,{ref_key:\`menuButton\`,ref:` + all.split('{ref_key:`menuButton`,ref:')[1]);
		hits++;
	}
	return { src, hits };
}

// MkPostForm: あ button after the mention button. Drafts are sent with
// a55draft (no noteId) and come back as KO + "---" + JA + footer.
function patchPostForm(src, file) {
	const a = src.indexOf('__name:`MkPostForm`');
	const b = src.indexOf('__name:`MkPostFormDialog`');
	if (a < 0 || b < a) fail(`MkPostForm bounds missing in ${file}`);
	let part = src.slice(a, b);
	const one = (re, what) => { const m = [...part.matchAll(re)]; if (m.length !== 1) fail(`post form ${what} matched ${m.length} in ${file}`); return m[0]; };
	const [, ME] = one(/setup\(e,\{expose:t,emit:n\}\)\{let (\w+)=\w+\(\),/g, 'signin');
	const [, INST] = one(/(\w+)=\w+\(\(\)=>(\w+)\?\2\.maxNoteTextLength:1e3\)/g, 'max length').slice(1);
	const [, EL, TXT] = one(/ref_key:`textareaEl`,ref:(\w+),"onUpdate:modelValue":\w+\[\d+\]\|\|=e=>(\w+)\.value=e/g, 'textarea');
	const [, CW] = one(/ref_key:`cwInputEl`,ref:\w+,"onUpdate:modelValue":\w+\[\d+\]\|\|=e=>(\w+)\.value=e/g, 'cw input');
	const [, CWMAX] = one(/(\w+)-\w+\.value<20\?/g, 'cw max');
	const [, USECW] = one(/onClick:\w+\[\d+\]\|\|=e=>(\w+)\.value=!\1\.value\},\[\.\.\.\w+\[\d+\]\|\|=\[\w+\(`i`,\{class:`ti ti-eye-off`\}/g, 'cw toggle');
	const [, MAX, LEN] = one(/(\w+)\.value-(\w+)\.value<100\?/g, 'counter');
	const apis = [...part.matchAll(/\.visibleUserIds&&(\w+)\(`users\/show`/g)].map((m) => m[1]);
	if (apis.length < 1 || new Set(apis).size !== 1) fail(`post form api fn ambiguous in ${file}`);
	const API = apis[0];
	const replyM = [...part.matchAll(/replyId:(\w+)\.value\?\1\.value\.id:(?:null|void 0)/g)];
	if (replyM.length < 1) fail(`post form replyId matched ${replyM.length} in ${file}`);
	const REPLY = replyM[0][1];
	const at = one(/(\w+)\(\((\w+)\(\),(\w+)\(`button`,\{class:`_button (\w+)`,onClick:\w+\},\[\.\.\.\w+\[\d+\]\|\|=\[(\w+)\(`i`,\{class:`ti ti-at`\},null,-1\)\]\],2\)\),\[\[(\w+),(?:"[^"]*"|`[^`]*`|[\w$.]+)\]\]\),(?:\w+\.value\?\w+\(\(\w+\(\),\w+\(`button`,\{key:0,[^]*?\):(\w+)\(``,!0\))/g, 'mention button');
	const [atAll, WD, OB, CEB, BCLS, VN, TIP, CMT] = at;
	// render-function locals must not shadow the setup names we use
	const rend = part.match(/canClose:\w+\}\),\(t,n\)=>\{let ([^;]*);return/);
	if (!rend) fail(`post form render prelude missing in ${file}`);
	const locals = new Set([...rend[1].matchAll(/(?:^|,)(\w+)=/g)].map((m) => m[1]).concat(['t', 'n', 'e']));
	for (const v of [ME, INST, EL, TXT, CW, CWMAX, USECW, MAX, LEN, API, REPLY, WD, OB, CEB, VN, TIP, CMT]) {
		if (v !== TIP && v !== WD && v !== OB && v !== CEB && v !== VN && v !== CMT && locals.has(v)) fail(`${v} shadowed in post form render (${file})`);
	}
	const mentionBtn = atAll.slice(0, atAll.indexOf('),') + 0);
	void mentionBtn;
	const cut = atAll.indexOf(']]),') + 4; // end of the mention button expression
	const ctx = `{text:${TXT},cw:${CW},useCw:${USECW},el:${EL},max:${MAX},len:${LEN},cwMax:${CWMAX},api:${API},reply:${REPLY}}`;
	const canTr = `${G}&&${INST}?.translatorAvailable&&${ME}?.policies?.canUseTranslator!==!1`;
	const btn = `${canTr}?${WD}((${OB}(),${CEB}(\`button\`,{key:\`a55trd\`,class:\`_button ${BCLS}\`,"aria-label":${G}.draftLabel(${ctx}),"data-testid":\`a55-post-translate\`,onClick:e=>${G}.draft(${ctx},e)},[${VN}(\`i\`,{class:\`ti ti-language-hiragana\`,style:${G}.draftOn(${TXT}.value)?\`color:var(--MI_THEME-accent)\`:\`\`},null,4)],8,[\`onClick\`])),[[${TIP},${G}.draftLabel(${ctx})]]):${CMT}(\`\`,!0)/*A55_TR_POST*/,`;
	const langBtn = `${canTr}?${WD}((${OB}(),${CEB}(\`button\`,{key:\`a55trdl\`,class:\`_button ${BCLS}\`,"aria-label":\`翻訳先の言語\`,"data-testid":\`a55-post-lang\`,onClick:e=>${G}.langMenu(${ctx},e)},[${VN}(\`i\`,{class:\`ti ti-chevron-down\`},null,-1)],8,[\`onClick\`])),[[${TIP},\`翻訳先の言語\`]]):${CMT}(\`\`,!0)/*A55_TR_LANG*/,`;
	const mfmBtn = `${canTr}?${WD}((${OB}(),${CEB}(\`button\`,{key:\`a55mfm\`,class:\`_button ${BCLS}\`,"aria-label":\`MFMを手伝ってもらう\`,"data-testid":\`a55-post-mfm\`,onClick:e=>${G}.mfmMenu(${ctx},e)},[${VN}(\`i\`,{class:\`ti ti-sparkles\`},null,-1)],8,[\`onClick\`])),[[${TIP},\`MFMを手伝ってもらう\`]]):${CMT}(\`\`,!0)/*A55_TR_MFM*/,`;
	part = part.replace(atAll, atAll.slice(0, cut) + btn + langBtn + mfmBtn + atAll.slice(cut));
	return src.slice(0, a) + part + src.slice(b);
}

// MkNoteSub (reply trees) and MkNoteSimple (quoted notes). They do not use
// the shared note composable, so they get their own ref + template swaps.
function patchSubOrSimple(src, file, name) {
	const marker = `__name:\`${name}\``;
	const start = src.indexOf(marker);
	if (start < 0) return { src, hit: false };
	const after = src.indexOf('N({__name:', start + marker.length);
	const end = after < 0 ? src.length : after;
	let part = src.slice(start, end);
	const doneMark = name === 'MkNoteSub' ? '/*A55_TR_SUB*/' : '/*A55_TR_SIMPLE*/';
	if (part.includes(doneMark)) return { src, hit: true };

	if (name === 'MkNoteSub') {
		const setup = /setup\(e\)\{let t=e,n=u\([^;]+?\),r=u\(!1\),i=u\(\[\]\);/;
		const sm = part.match(setup);
		if (!sm) fail(`${name} setup shape missing in ${file}`);
		part = part.replace(sm[0], sm[0].slice(0, -1) + `,__a55t=u(null);try{${G}&&${G}.attach({note:t.note,tr:__a55t,root:null,mock:!1})}catch{};`);
	} else {
		const setup = /setup\(e\)\{let t=u\(!1\);return/;
		const sm = part.match(setup);
		if (!sm) fail(`${name} setup shape missing in ${file}`);
		part = part.replace(sm[0], `setup(e){let t=u(!1),__a55t=u(null);try{${G}&&${G}.attach({note:e.note,tr:__a55t,root:null,mock:!1})}catch{}return`);
	}

	const cwRe = /text:e\.note\.cw,author:e\.note\.user,/g;
	const cwM = [...part.matchAll(cwRe)];
	if (cwM.length !== 1) fail(`${name} cw Mfm matched ${cwM.length} in ${file}`);
	part = part.replace(cwRe, `text:${G}?${G}.C(__a55t.value,e.note.cw):e.note.cw,author:e.note.user,`);

	const bodyRe = /H\((\w+),\{class:`([^`]+)`,note:e\.note\},null,8,\[`class`,`note`\]\)/;
	const bodyM = part.match(bodyRe);
	if (!bodyM) fail(`${name} SubNoteContent site missing in ${file}`);
	part = part.replace(bodyM[0], `H(${bodyM[1]},{class:\`${bodyM[2]}\`,note:${G}&&${G}.X(__a55t.value)?${G}.view(e.note,__a55t.value):e.note},null,8,[\`class\`,\`note\`])`);

	const visRe = name === 'MkNoteSub'
		? /\[\[me,e\.note\.cw==null\|\|r\.value\]\]\)/
		: /\[\[me,e\.note\.cw==null\|\|t\.value\]\]\)/;
	const visM = [...part.matchAll(new RegExp(visRe.source, 'g'))];
	if (visM.length !== 1) fail(`${name} cw v-show matched ${visM.length} in ${file}`);
	const wr = part.match(/\((\w+)\(\),(\w+)\(`p`,\{key:0,class:`/);
	const fc = part.match(/cw==null\?(\w+)\(``,!0\)/);
	if (!wr || !fc) fail(`${name} openBlock/comment helpers missing in ${file}`);
	const [, OB, CEB] = wr;
	const CMT = fc[1];
	const bar = `,${G}&&__a55t.value?${G}.bar(__a55t.value,__a55t,${CEB},${OB}):${CMT}(\`\`,!0),${G}?.canBtn(e.note)?(${OB}(),${CEB}(\`button\`,{key:\`a55trs\`,class:\`_button\`,title:\`翻訳\`,"aria-label":\`翻訳\`,"data-testid":\`a55-sub-translate\`,style:\`margin:4px 0 0;font-size:.85em;opacity:.85;color:var(--MI_THEME-accent)\`,onClick:ev=>{ev.stopPropagation();${G}&&${G}.manual(e.note,__a55t,null)}},[\`翻訳\`],8,[\`onClick\`])):${CMT}(\`\`,!0)${doneMark}`;
	part = part.replace(visM[0][0], visM[0][0] + bar);
	return { src: src.slice(0, start) + part + src.slice(end), hit: true };
}


let composableFiles = 0, templateSites = 0, menuFiles = 0, postFormSites = 0, subSites = 0, simpleSites = 0;
for (const file of frontFiles) {
	let src = readFileSync(file, 'utf8');
	const hasComposable = src.includes('`notes/translate`') && /return\{note:\w+,appearNote:\w+,\$appearNote:/.test(src);
	const hasTemplate = /(?<!return)\{note:\w+,appearNote:\w+,\$appearNote:\w+,[^}]*?translating:\w+,translation:\w+,/.test(src) && src.includes('parsedNodes:');
	if (!hasComposable && !hasTemplate) continue;
	if (src.includes('/*A55_TR_')) {
		if (hasComposable) { composableFiles++; menuFiles++; if (src.includes('/*A55_TR_POST*/')) postFormSites++; }
		if (hasTemplate) templateSites++;
		if (src.includes('/*A55_TR_SUB*/')) subSites++;
		if (src.includes('/*A55_TR_SIMPLE*/')) simpleSites++;
		continue;
	}
	if (hasComposable) {
		const tm = src.match(/(\w+)\?\.policies\.canUseTranslator&&(\w+)\.translatorAvailable\)\{\w+\.translating\.value=!0;let \w+=await (\w+)\(`notes\/translate`,\{noteId:\w+\.id,targetLang:(\w+)\.getItem\(`lang`\)/);
		if (!tm) fail(`translate menu fn missing in ${file}`);
		const [, ME, INST, API, LSV] = tm;
		const fm = src.match(/function (\w+)\((\w+),(\w+)=\{\},(\w+)=\{\}\)\{let \w+=\4\.inTimeline\?\?!1/);
		if (!fm) fail(`note composable signature missing in ${file}`);
		const [, , PROPS, REFS] = fm;
		const start = fm.index;
		const ret = src.slice(start).match(/return\{note:(\w+),appearNote:(\w+),\$appearNote:\w+,hideByPlugin:\w+,isRenote:\w+,showContent:\w+,isDeleted:\w+,translating:(\w+),translation:(\w+),/);
		if (!ret) fail(`composable return missing in ${file}`);
		const body = src.slice(start, start + ret.index);
		for (const v of [ME, INST, API, LSV]) {
			if (new RegExp(`(?:[,;{(]|let |const )${esc(v)}=(?!=)`).test(body)) fail(`${v} shadowed in composable (${file})`);
		}
		if (!body.includes(`${REFS}.rootEl`) && !src.slice(start, start + ret.index + 3000).includes(`${REFS}.rootEl`)) fail(`rootEl ref missing (${file})`);
		const [retAll, , APPEAR, , TRREF] = ret;
		const inj = `${G}?.attach({note:${APPEAR},tr:${TRREF},root:${REFS}.rootEl,mock:${PROPS}.mock,me:${ME},inst:${INST},api:${API},ls:${LSV}});/*A55_TR_ATTACH*/`;
		src = src.slice(0, start + ret.index) + inj + src.slice(start + ret.index);
		void retAll;

		const menuRe = /&&(\w+)\.push\(\{icon:`ti ti-language-hiragana`,text:(?:"(?:[^"\\]|\\.)*"|`[^`]*`|[\w$.]+),action:\w+\}\)/g;
		const mm = [...src.matchAll(menuRe)];
		if (mm.length !== 1) fail(`translate menu item matched ${mm.length} in ${file}`);
		src = src.replace(mm[0][0], `${mm[0][0]},((e)=>e&&${mm[0][1]}.push(e))(${G}?.menu(${INST}))/*A55_TR_MENU*/`);
		// Upstream menu translate never resets `translating` when the API
		// throws, so any refusal left a spinner forever. Catch, always reset,
		// and show the X-style bar (error / translation) instead.
		const mt = new RegExp(`(\\w+)\\.translating\\.value=!0;let (\\w+)=await ${esc(API)}\\(\`notes/translate\`,\\{noteId:(\\w+)\\.id,targetLang:${esc(LSV)}\\.getItem\\(\`lang\`\\)\\?\\?navigator\\.language\\}\\);\\1\\.translating\\.value=!1,\\1\\.translation\\.value=\\2\\}`, 'g');
		const mtM = [...src.matchAll(mt)];
		if (mtM.length !== 1) fail(`menu translate call matched ${mtM.length} in ${file}`);
		{
			const [all, PR, RES, NN] = mtM[0];
			src = src.replace(all, `${PR}.translating.value=!0;let ${RES}=await ${API}(\`notes/translate\`,{noteId:${NN}.id,targetLang:${LSV}.getItem(\`lang\`)??navigator.language}).catch(()=>null).finally(()=>{${PR}.translating.value=!1});${PR}.translating.value=!1,${PR}.translation.value=${RES}==null?{__a55auto:!0,__a55err:!0}:${G}?${G}.fromRes(${RES}):${RES}}/*A55_TR_MENUFIX*/`);
		}
		if (!src.includes('__name:`MkPostForm`')) fail(`MkPostForm not in composable chunk ${file}`);
		src = patchPostForm(src, file);
		postFormSites++;
		src = src.replace(/\s*$/, '') + HELPER;
		composableFiles++;
		menuFiles++;
	}
	if (hasTemplate) {
		const r = patchTemplate(src, file);
		if (!r) fail(`template shape missing in ${file}`);
		src = r.src.replace(/\s*$/, '') + '\n/*A55_TR_TPL*/\n';
		templateSites++;
	}
	if (src.includes('__name:`MkNoteSub`')) {
		const r = patchSubOrSimple(src, file, 'MkNoteSub');
		if (!r.hit) fail(`MkNoteSub present but not patched in ${file}`);
		src = r.src;
		subSites++;
	}
	if (src.includes('__name:`MkNoteSimple`')) {
		const r = patchSubOrSimple(src, file, 'MkNoteSimple');
		if (!r.hit) fail(`MkNoteSimple present but not patched in ${file}`);
		src = r.src;
		simpleSites++;
	}
	writeChecked(file, src);
}
console.log(`frontend: composable ${composableFiles}, menu ${menuFiles}, template ${templateSites}, post form ${postFormSites}, sub ${subSites}, simple ${simpleSites}`);
if (postFormSites !== composableFiles) fail(`expected one post form per bundle, found ${postFormSites}/${composableFiles}`);
if (composableFiles < Number(process.env.A55_TR_MIN_BUNDLES ?? 20) || composableFiles > 60) fail(`expected 20..60 composable chunks, found ${composableFiles}`);
if (templateSites < 2 * composableFiles - 2 || templateSites > 2 * composableFiles) fail(`expected ~2 templates per bundle, found ${templateSites}/${composableFiles}`);
if (subSites !== composableFiles) fail(`expected one MkNoteSub per bundle, found ${subSites}/${composableFiles}`);
if (simpleSites !== composableFiles) fail(`expected one MkNoteSimple per bundle, found ${simpleSites}/${composableFiles}`);

let checked = 0;
for (const file of touched) {
	const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
	if (res.status !== 0) fail(`syntax check failed: ${file}\n${(res.stderr || '').slice(0, 1500)}`);
	checked++;
}
console.log(`syntax checked ${checked} file(s)`);
console.log('A55 translate patch complete');
