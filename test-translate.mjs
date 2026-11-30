// Offline tests for a55-translate.js and the frontend helper. No network unless LIVE=1.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const patched = process.argv[2]; // a patched composable chunk
process.env.TRANSLATE_API_URL ??= 'https://example.invalid/v1/chat/completions';
process.env.TRANSLATE_API_KEY ??= 'test-key';
process.env.TRANSLATE_DAILY_REQ = '3';
const m = await import('./a55-translate.js');

// frontend helper
const chunk = readFileSync(patched, 'utf8');
const helper = chunk.slice(chunk.indexOf(';/*A55_TR_HELPER*/'));
const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
const realSetInterval = globalThis.setInterval; globalThis.setInterval = () => 0;
new Function(helper)();
globalThis.setInterval = realSetInterval;
const T = globalThis.__a55tr;

const samples = {
	'오늘 날씨 진짜 좋다 ㅋㅋ': true, 'ㅋㅋㅋㅋ': true, 'ㅇㅈ': true,
	'今日はラーメン食べた': false, '한국어 단어 사랑 を含む日本語': false,
	'just got home lol': false, ':blobcat: :yes:': false, '@kim@iqhina.org https://x.y/z': false,
	'漢字だけ': false, '@kim@iqhina.org 고마워요 :heart: https://a.b/c': true, '$[x2 최고]': true,
	'Hello 안녕': true, 'This is a long english sentence with one word 안녕': false,
};
for (const [s, want] of Object.entries(samples)) {
	assert.equal(m.isKorean(s), want, `backend isKorean(${s})`);
	assert.equal(T.isKorean(s), want, `frontend isKorean(${s})`);
}
console.log(`isKorean parity ok (${Object.keys(samples).length} samples)`);

// toggle helpers
const tr = { sourceLang: 'ko', text: 'x', __a55auto: true, __a55orig: false, __a55cw: 'CW訳', __a55text: '本文訳' };
assert.equal(T.T(tr, 'orig'), '本文訳'); assert.equal(T.C(tr, 'cw'), 'CW訳');
assert.equal(T.T({ ...tr, __a55orig: true }, 'orig'), 'orig'); assert.equal(T.T(null, 'orig'), 'orig');
assert.equal(T.T({ sourceLang: 'ko', text: 'manual' }, 'orig'), 'orig', 'manual translation must not replace body');
let made; const ref = { value: tr };
const R = (type, props, children) => (made = { type, props, children });
T.bar(tr, ref, R, () => {});
assert.match(made.children, /韓国語から翻訳・原文を表示/);
made.props.onClick({ stopPropagation() {} });
assert.equal(ref.value.__a55orig, true);
T.bar(ref.value, ref, R, () => {}); assert.match(made.children, /翻訳を表示/);
assert.equal(T.menu({ translatorAvailable: false }), null);
assert.match(T.menu({ translatorAvailable: true }).text, /オフ/);
store['a55:autoTranslate'] = 'off'; assert.match(T.menu({ translatorAvailable: true }).text, /オン/);

// attach: calls only for public/home Korean, respects off switch
const calls = [];
const api = async (ep, p) => { calls.push(p); return { sourceLang: 'ko', text: 'CW\n-----\n訳', a55: { skip: false, cw: null, text: '訳' } }; };
const base = { mock: false, me: { id: 'u' }, inst: { translatorAvailable: true }, api, ls: { getItem: () => 'ja-JP' }, root: { value: null } };
const mk = (note) => { const r = { value: null }; T.attach({ ...base, note, tr: r }); return r; };
store['a55:autoTranslate'] = 'off'; mk({ id: 'n0', visibility: 'public', text: '안녕하세요' });
delete store['a55:autoTranslate'];
const r1 = mk({ id: 'n1', visibility: 'public', text: '안녕하세요' });
mk({ id: 'n2', visibility: 'followers', text: '안녕하세요' });
mk({ id: 'n3', visibility: 'specified', text: '안녕하세요' });
mk({ id: 'n4', visibility: 'home', text: '日本語です' });
mk({ id: 'n5', visibility: 'home', cw: '스포', text: 'ネタバレ' });
await new Promise((r) => setTimeout(r, 20));
assert.deepEqual(calls.map((c) => c.noteId), ['n1'], 'only n1 should be requested (n5 has kana)');
assert.equal(calls[0].auto, true); assert.equal(r1.value.__a55text, '訳');
console.log('frontend helper ok');

// backend with mocked db + fetch
const rows = new Map(); let usage = { reqs: 0, chars: 0 };
const db = { async query(sql, p = []) {
	if (/create table/.test(sql)) return [];
	if (/^select "srcHash"/.test(sql.trim())) { const r = rows.get(p[0] + p[1]); return r ? [r] : []; }
	if (/insert into a55_translate_usage/.test(sql)) { if (usage.reqs >= p[1]) return []; usage.reqs++; usage.chars += p[0]; return [{ reqs: usage.reqs }]; }
	if (/insert into a55_note_translation/.test(sql)) { rows.set(p[0] + p[1], { srcHash: p[2], sourceLang: p[3], skip: p[4], cw: p[5], text: p[6] }); return []; }
	if (/update a55_translate_usage/.test(sql)) return [];
	throw new Error('unexpected sql ' + sql);
} };
let fetches = 0; let lastReq;
globalThis.fetch = async (url, init) => {
	fetches++; lastReq = init;
	const items = JSON.parse(JSON.parse(init.body).messages.at(-1).content.split('Input:\n')[1]).items;
	const out = items.map((it) => ({ id: it.id, src: 'ko', skip: false, text: it.id === 'cw' ? 'ネタバレ注意' : '今日天気いいw' }));
	return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ items: out }) } }], usage: {} }) };
};
const note = { id: 'a1', visibility: 'public', cw: '스포 주의', text: '오늘 날씨 좋다 ㅋㅋ' };
const [x1, x2] = await Promise.all([m.translateNote({ db, note, targetLang: 'ja-JP', auto: true }), m.translateNote({ db, note, targetLang: 'ja', auto: true })]);
assert.equal(fetches, 1, 'concurrent requests share one call');
assert.equal(x1.res.a55.text, '今日天気いいw'); assert.equal(x1.res.a55.cw, 'ネタバレ注意'); assert.equal(x2.res.text, 'ネタバレ注意\n-----\n今日天気いいw');
assert.ok(lastReq.headers['User-Agent'].startsWith('Misskey/'), 'UA header sent');
await m.translateNote({ db, note, targetLang: 'ja', auto: true }); assert.equal(fetches, 1, 'cache hit');
await m.translateNote({ db, note: { ...note, text: '수정됨 ㅋㅋ' }, targetLang: 'ja', auto: true }); assert.equal(fetches, 2, 'edit invalidates cache');
assert.deepEqual((await m.translateNote({ db, note: { ...note, id: 'a2', text: '日本語', cw: null }, targetLang: 'ja', auto: true })).res.a55, { skip: true });
assert.equal(fetches, 2, 'non-korean auto does not call provider');
assert.equal((await m.translateNote({ db, note: { ...note, id: 'a3', visibility: 'followers' }, targetLang: 'ja', auto: true })).error, 'visibility');
assert.equal((await m.translateNote({ db, note: { ...note, id: 'a4', visibility: 'specified' }, targetLang: 'ja', auto: true })).error, 'visibility');
await m.translateNote({ db, note: { ...note, id: 'a5' }, targetLang: 'ja', auto: true }); // reqs 3
const capped = await m.translateNote({ db, note: { ...note, id: 'a6' }, targetLang: 'ja', auto: true });
assert.equal(capped.error, 'daily cap'); assert.equal(fetches, 3);
console.log('backend ok (dedupe, cache, edit, skip, visibility, daily cap, UA)');

// retry when the provider echoes Korean back
{
	let n = 0;
	globalThis.fetch = async (url, init) => {
		n++;
		const items = JSON.parse(JSON.parse(init.body).messages.at(-1).content.split('Input:\n')[1]).items;
		const text = n === 1 ? '오늘 날씨 진짜 좋다 w' : '今日の天気いいw';
		return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ items: items.map((it) => ({ id: it.id, src: 'ko', skip: false, text })) }) } }] }) };
	};
	usage = { reqs: 0, chars: 0 };
	const r = await m.translateNote({ db, note: { id: 'r1', visibility: 'public', cw: null, text: '오늘 날씨 진짜 좋다 ㅋㅋ' }, targetLang: 'ja', auto: true });
	assert.equal(n, 2); assert.equal(r.res.a55.text, '今日の天気いいw');
	// placeholders survive and lost placeholders fail
	globalThis.fetch = async (url, init) => {
		const items = JSON.parse(JSON.parse(init.body).messages.at(-1).content.split('Input:\n')[1]).items;
		return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ items: items.map((it) => ({ id: it.id, src: 'ko', skip: false, text: it.text.replace('고마워', 'ありがとう') })) }) } }] }) };
	};
	const r2 = await m.translateNote({ db, note: { id: 'r2', visibility: 'public', cw: null, text: '@kim@iqhina.org 고마워 #미스키 https://a.b/c :yes:' }, targetLang: 'ja', auto: true });
	assert.equal(r2.res.a55.text, '@kim@iqhina.org ありがとう #미스키 https://a.b/c :yes:');
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"items":[{"id":"text","src":"ko","skip":false,"text":"ありがとう"}]}' } }] }) });
	const r3 = await m.translateNote({ db, note: { id: 'r3', visibility: 'public', cw: null, text: '@kim 고마워' }, targetLang: 'ja', auto: true });
	assert.ok(r3.error?.includes('placeholder'), 'lost mention must fail');
	console.log('backend ok (retry on Korean echo, placeholders)');
}

// manual footer button + menu fix helpers
{
	const T = globalThis.__a55tr;
	const seen = [];
	T._api = async (ep, p) => { seen.push(p); if (p.noteId === 'bad') throw new Error('x'); return p.noteId === 'ja' ? { sourceLang: 'ja', text: '日本語', a55: { skip: true, cw: null, text: '日本語' } } : { sourceLang: 'en', text: 'こんにちは', a55: { skip: false, cw: null, text: 'こんにちは' } }; };
	T._me = { id: 'u' }; T._inst = { translatorAvailable: true }; T._ls = { getItem: () => 'ja-JP' };
	assert.equal(T.canBtn({ visibility: 'public', text: 'hello' }), true);
	assert.equal(T.canBtn({ visibility: 'followers', text: 'hello' }), true);
	assert.equal(T.canBtn({ visibility: 'specified', text: 'hello' }), true);
	assert.equal(T.canBtn({ visibility: 'home', text: '' }), false);
	const ref = { value: null }, ing = { value: false };
	T.manual({ id: 'en1', visibility: 'public', text: 'hello' }, ref, ing);
	assert.equal(ing.value, true);
	await new Promise((r) => setTimeout(r, 10));
	assert.equal(ing.value, false); assert.equal(T.T(ref.value, 'hello'), 'こんにちは'); assert.equal(seen[0].auto, false);
	T.manual({ id: 'en1' }, ref, ing); assert.equal(T.T(ref.value, 'hello'), 'hello', 'second click shows original');
	T.manual({ id: 'en1' }, ref, ing); assert.equal(T.T(ref.value, 'hello'), 'こんにちは', 'third click back to translation');
	const r2 = { value: null }; T.manual({ id: 'ja', visibility: 'public', text: '日本語' }, r2, ing); await new Promise((r) => setTimeout(r, 10));
	assert.equal(r2.value.__a55skip, true); assert.equal(T.X(r2.value), false);
	const r3 = { value: null }; T.manual({ id: 'bad', visibility: 'public', text: 'x' }, r3, ing); await new Promise((r) => setTimeout(r, 10));
	assert.equal(r3.value.__a55err, true); assert.equal(ing.value, false);
	let made; T.bar(r3.value, r3, (t, p, c) => (made = { p, c }), () => {}); assert.match(made.c, /翻訳できませんでした/); made.p.onClick({ stopPropagation() {} }); assert.equal(r3.value, null);
	console.log('manual button helper ok (en translate, toggle, ja skip, error clears)');
}

// v14: post form JA draft -> KO + original + machine-translation footer
{
	const T = globalThis.__a55tr;
	const toasts = [];
	globalThis.document = { body: { appendChild: (d) => toasts.push(d) }, createElement: () => ({ style: {}, setAttribute() {}, remove() {} }) };
	globalThis.confirm = () => true;
	const seen = [];
	const KO = '오늘 라멘 먹었어! 맛있었다 ㅋㅋ ⟦x⟧'.replace(' ⟦x⟧', '');
	const api = async (ep, p) => { seen.push({ ep, p });
		if (p.a55draft.text === 'エラー') { const e = new Error('x'); e.code = 'UNAVAILABLE'; throw e; }
		if (p.a55draft.text === '오늘') return { sourceLang: 'ko', text: '', a55: { draft: true, skip: true, cw: null, text: '오늘' } };
		return { sourceLang: 'ja', text: KO, a55: { draft: true, skip: false, cw: p.a55draft.cw ? '스포 주의' : null, text: KO } }; };
	const mkc = (text, useCw = false, cw = null, max = 3000) => {
		const c = { text: { value: text }, cw: { value: cw }, useCw: { value: useCw }, el: { value: null }, max: { value: max }, cwMax: 100, api };
		c.len = { get value() { return c.text.value.length; } };
		return c;
	};
	const btn = { disabled: false, style: {} };
	// plain note
	let c = mkc('今日ラーメン食べた！美味しかったw');
	await T.draft(c, { currentTarget: btn });
	assert.equal(seen[0].ep, 'notes/translate'); assert.equal(seen[0].p.targetLang, 'ko'); assert.equal(seen[0].p.noteId, undefined);
	assert.deepEqual(seen[0].p.a55draft, { text: '今日ラーメン食べた！美味しかったw', cw: null });
	const want = `${KO}\n\n---\n今日ラーメン食べた！美味しかったw\n\n※機械翻訳を使用しています / 기계 번역을 사용했습니다`;
	assert.equal(c.text.value, want); assert.equal(T.draftOn(c.text.value), true); assert.equal(btn.disabled, false);
	// press again: restore
	await T.draft(c, { currentTarget: btn }); assert.equal(c.text.value, '今日ラーメン食べた！美味しかったw'); assert.equal(T.draftOn(c.text.value), false);
	// reply mentions stay at the top once and are not sent
	seen.length = 0; c = mkc('@alice @bob@misskey.io  ありがとう！');
	await T.draft(c, {});
	assert.equal(seen[0].p.a55draft.text, 'ありがとう！');
	assert.ok(c.text.value.startsWith(`@alice @bob@misskey.io  ${KO}\n\n---\nありがとう！\n\n※`)); assert.equal(c.text.value.split('@alice').length, 2);
	// CW -> 'KO / JA', restored on undo
	seen.length = 0; c = mkc('本文です', true, 'ネタバレ注意');
	await T.draft(c, {}); assert.equal(seen[0].p.a55draft.cw, 'ネタバレ注意'); assert.equal(c.cw.value, '스포 주의 / ネタバレ注意');
	await T.draft(c, {}); assert.equal(c.cw.value, 'ネタバレ注意'); assert.equal(c.text.value, '本文です');
	// CW hidden (useCw off) is not sent
	seen.length = 0; c = mkc('本文', false, '残った注釈'); await T.draft(c, {}); assert.equal(seen[0].p.a55draft.cw, null); assert.equal(c.cw.value, '残った注釈');
	// errors keep the draft
	toasts.length = 0; c = mkc('エラー'); await T.draft(c, { currentTarget: btn });
	assert.equal(c.text.value, 'エラー'); assert.match(toasts.at(-1).textContent, /翻訳できませんでした.*UNAVAILABLE/); assert.equal(btn.disabled, false);
	c = mkc('오늘'); await T.draft(c, {}); assert.equal(c.text.value, '오늘'); assert.match(toasts.at(-1).textContent, /見つかりませんでした/);
	c = mkc('@alice '); seen.length = 0; await T.draft(c, {}); assert.equal(seen.length, 0); assert.match(toasts.at(-1).textContent, /本文がありません/);
	// length warning
	c = mkc('長い'.repeat(10), false, null, 50); await T.draft(c, {}); assert.ok(T.draftOn(c.text.value)); assert.match(toasts.at(-1).textContent, /最大文字数を超えています/);
	// edited while waiting: not applied
	{ let release; const slow = mkc('待って'); slow.api = (ep, p) => new Promise((r) => { release = () => r({ sourceLang: 'ja', text: KO, a55: { draft: true, skip: false, cw: null, text: KO } }); });
		const pr = T.draft(slow, {}); slow.text.value = '待って、追記'; release(); await pr; assert.equal(slow.text.value, '待って、追記'); assert.match(toasts.at(-1).textContent, /変更されたため/); }
	// edited after translation: confirm before discarding
	c = mkc('元の文'); await T.draft(c, {}); c.text.value += '\n追記'; globalThis.confirm = () => false; await T.draft(c, {}); assert.ok(T.draftOn(c.text.value));
	globalThis.confirm = () => true; await T.draft(c, {}); assert.equal(c.text.value, '元の文');
	// toasts never use innerHTML
	assert.ok(toasts.every((t) => t.innerHTML === undefined));
	console.log('v14 post form helper ok (combined text, mentions, CW, undo, errors, length, races)');
}

// v14: backend draft translation
{
	usage = { reqs: 0, chars: 0 };
	let n = 0, body;
	globalThis.fetch = async (url, init) => {
		n++; body = JSON.parse(init.body).messages.at(-1).content;
		const items = JSON.parse(body.split('Input:\n')[1]).items;
		return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ items: items.map((it) => ({ id: it.id, src: 'ja', skip: false, text: it.text.replace('今日はいい天気', '오늘 날씨 좋다').replace('ネタバレ', '스포') })) }) } }] }) };
	};
	const d = { text: '今日はいい天気 $[x2 ⟦ ] @kim@iqhina.org #タグ :yes: https://a.b/c', cw: 'ネタバレ' };
	d.text = '今日はいい天気 $[x2 わーい] <small>小</small> @kim@iqhina.org #タグ :yes: https://a.b/c';
	const r = await m.translateDraft({ db, userId: 'u1', draft: d, targetLang: 'ko' });
	assert.equal(r.res.a55.draft, true); assert.equal(r.res.a55.cw, '스포');
	assert.equal(r.res.a55.text, '오늘 날씨 좋다 $[x2 わーい] <small>小</small> @kim@iqhina.org #タグ :yes: https://a.b/c');
	{ const inp = body.split('Input:\n')[1]; assert.ok(!inp.includes('$[x2') && !inp.includes('<small>') && !inp.includes('#タグ'), 'MFM heads, tags, hashtags masked'); }
	assert.ok(body.includes('Target language: Korean (ko)'));
	await m.translateDraft({ db, userId: 'u1', draft: d, targetLang: 'ko' }); assert.equal(n, 1, 'text-hash cache hit');
	await m.translateDraft({ db, userId: 'u2', draft: d, targetLang: 'ko' }); assert.equal(n, 2, 'cache is per user');
	assert.equal(usage.reqs, 2, 'daily cap counter used');
	assert.equal((await m.translateDraft({ db, userId: 'u1', draft: { text: '   ', cw: null }, targetLang: 'ko' })).error, 'empty');
	assert.equal((await m.translateDraft({ db, userId: 'u1', draft: { text: 'あ'.repeat(3001) }, targetLang: 'ko' })).error, 'too-long');
	// output still Japanese -> error
	globalThis.fetch = async (url, init) => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"items":[{"id":"text","src":"ja","skip":false,"text":"ひらがなのままです"}]}' } }] }) });
	assert.ok((await m.translateDraft({ db, userId: 'u1', draft: { text: 'ひらがなです' }, targetLang: 'ko' })).error);
	console.log('v14 backend draft ok (MFM/placeholder protection, LRU, cap, limits, kana check)');
}

// v14: patched post form wiring
{
	const pf = chunk.slice(chunk.indexOf('__name:`MkPostForm`'), chunk.indexOf('__name:`MkPostFormDialog`'));
	assert.equal(pf.split('/*A55_TR_POST*/').length, 2);
	assert.match(pf, /globalThis\.__a55tr\.draft\(\{text:\w+,cw:\w+,useCw:\w+,el:\w+,max:\w+,len:\w+,cwMax:\w+,api:\w+\},e\)/);
	assert.ok(pf.indexOf('ti ti-at') < pf.indexOf('A55_TR_POST') && pf.indexOf('A55_TR_POST') < pf.indexOf('ti ti-palette'), 'button sits right after the mention button');
	console.log('v14 post form patch wiring ok');
}
