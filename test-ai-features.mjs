/**
 * Unit tests for A55 MFM validation / lint and spam heuristic / webhook
 * payload. No provider calls, no secrets.
 */
import { strict as assert } from 'node:assert';
import { heuristic, webhookPayload, postWebhook, countMentions, countUrls } from './a55-spam.js';
import { validateMfm, lintMfm, suggestClose, MFM_TAGS } from './a55-mfm.js';

let failed = 0;
function ok(name, fn) {
	try { fn(); console.log('ok  ', name); }
	catch (e) { failed++; console.error('FAIL', name, e.message); }
}
async function okAsync(name, fn) {
	try { await fn(); console.log('ok  ', name); }
	catch (e) { failed++; console.error('FAIL', name, e.message); }
}

ok('validate: rainbow ok', () => {
	const v = validateMfm('$[rainbow hello]');
	assert.equal(v.ok, true);
});
ok('validate: nested ok', () => {
	assert.equal(validateMfm('$[rainbow $[shake hi]]').ok, true);
});
ok('validate: known params ok', () => {
	assert.equal(validateMfm('$[spin.left,speed=0.5 wo]').ok, true);
	assert.equal(validateMfm('$[fg.color=f00 red]').ok, true);
	assert.equal(validateMfm('$[scale.x=2,y=2 big]').ok, true);
});
ok('validate: reject clickable', () => {
	const v = validateMfm('$[clickable pwn]');
	assert.equal(v.ok, false);
	assert.match(v.error, /unknown function/);
});
ok('validate: reject unknown fn', () => {
	assert.equal(validateMfm('$[notARealFn x]').ok, false);
});
ok('validate: reject unknown param', () => {
	const v = validateMfm('$[rainbow.evil=1 x]');
	assert.equal(v.ok, false);
	assert.match(v.error, /unknown param/);
});
ok('validate: empty rejected', () => {
	assert.equal(validateMfm('').ok, false);
	assert.equal(validateMfm('   ').ok, false);
});
ok('validate: mention growth', () => {
	const v = validateMfm('hi @a @b @c', 'hi @a');
	assert.equal(v.ok, false);
	assert.match(v.error, /mention count/);
});
ok('validate: url growth', () => {
	const v = validateMfm('https://a.example/ https://b.example/ https://c.example/', 'hello');
	assert.equal(v.ok, false);
	assert.match(v.error, /url count/);
});
ok('validate: +1 mention allowed', () => {
	assert.equal(validateMfm('hi @a @b', 'hi @a').ok, true);
});
ok('lint: unclosed', () => {
	const l = lintMfm('$[rainbow hello');
	assert.equal(l.ok, false);
	assert.equal(l.issues[0].type, 'unclosed');
});
ok('lint: unknown', () => {
	const l = lintMfm('$[clickable x]');
	assert.equal(l.ok, false);
	assert.ok(l.issues.some((i) => i.type === 'unknown'));
});
ok('lint: clean', () => {
	assert.equal(lintMfm('$[rainbow $[shake hi]]').ok, true);
});
ok('suggestClose', () => {
	const f = suggestClose('$[rainbow $[shake hi');
	assert.equal(f, '$[rainbow $[shake hi]]');
	assert.equal(validateMfm(f).ok, true);
	assert.equal(suggestClose('$[rainbow hi]'), null);
});
ok('MFM_TAGS has 2026.11.0 set, no clickable', () => {
	for (const t of ['tada','jelly','twitch','shake','spin','jump','bounce','flip','x2','x3','x4','scale','position','fg','bg','border','font','blur','rainbow','sparkle','rotate','ruby','unixtime']) {
		assert.ok(MFM_TAGS.includes(t), t);
	}
	assert.ok(!MFM_TAGS.includes('clickable'));
});

ok('heuristic: clean local-looking post not suspicious', () => {
	const h = heuristic(
		{ text: 'hello friend, nice weather', visibility: 'public' },
		{ host: 'remote.example' },
		{ notesCount: 40, accountCreated: Date.now() - 90 * 86400000, now: Date.now() },
	);
	assert.equal(h.suspicious, false);
	assert.ok(h.pts < 3);
});
ok('heuristic: synthetic remote spam is suspicious', () => {
	const h = heuristic(
		{
			text: '@alice@a.example @bob@b.example @carol@c.example @dave@d.example @erin@e.example buy now https://spam.example/x https://spam.example/y https://spam.example/z',
			visibility: 'public',
		},
		{ host: 'spam.example', username: 'shill' },
		{ notesCount: 1, accountCreated: Date.now() - 3600000, now: Date.now() },
	);
	assert.equal(h.suspicious, true);
	assert.ok(h.pts >= 3);
	assert.ok(h.reasons.includes('new-account'));
	assert.ok(h.reasons.includes('few-notes'));
	assert.ok(h.reasons.includes('many-mentions'));
	assert.ok(h.reasons.includes('many-urls'));
});
ok('heuristic: private visibility is still scored (caller skips)', () => {
	const h = heuristic({ text: '@a @b @c @d @e http://x.example/', visibility: 'followers' }, { host: 'x' }, { notesCount: 1, accountCreated: Date.now(), now: Date.now() });
	assert.ok(h.suspicious);
});
ok('countMentions / countUrls', () => {
	assert.ok(countMentions('@a @b@host.example hello') >= 2);
	assert.equal(countUrls('see https://a.example/ and https://b.example/c'), 2);
});
ok('webhook payload has no private fields', () => {
	const p = webhookPayload({
		origin: 'https://smb-chan.dev',
		noteId: 'noteid1',
		acct: '@shill@spam.example',
		score: 0.91,
		reason: 'mass mention plus links',
		reportId: 'rep1',
		label: 'spam',
		categories: ['mass-mention', 'advertising'],
	});
	assert.equal(p.type, 'a55-spam');
	assert.equal(p.noteUrl, 'https://smb-chan.dev/notes/noteid1');
	assert.equal(p.acct, '@shill@spam.example');
	assert.equal(p.score, 0.91);
	assert.equal(p.reportId, 'rep1');
	assert.equal(p.reason, 'mass mention plus links');
	for (const k of Object.keys(p)) {
		assert.ok(!['text', 'cw', 'body', 'content', 'note', 'html'].includes(k), k);
	}
	assert.equal(JSON.stringify(p).includes('secret-body'), false);
});

await okAsync('postWebhook skipped when unset', async () => {
	const r = await postWebhook({ type: 'a55-spam' }, { url: '', auth: '' });
	assert.equal(r.skipped, true);
});
await okAsync('postWebhook posts JSON and auth, never throws', async () => {
	let seen = null;
	const r = await postWebhook(
		{ type: 'a55-spam', noteUrl: 'https://example/notes/1', acct: '@a@b', score: 0.9, reason: 't', reportId: 'r' },
		{
			url: 'http://127.0.0.1:9/hook',
			auth: 's3cret-test-only',
			timeoutMs: 200,
			fetchImpl: async (url, opts) => {
				seen = { url, opts };
				return { ok: true, status: 200 };
			},
		},
	);
	assert.equal(r.ok, true);
	assert.equal(seen.url, 'http://127.0.0.1:9/hook');
	assert.equal(seen.opts.method, 'POST');
	assert.equal(seen.opts.headers.Authorization, 'Bearer s3cret-test-only');
	assert.equal(seen.opts.headers['X-A55-Webhook-Auth'], 's3cret-test-only');
	const body = JSON.parse(seen.opts.body);
	assert.equal(body.type, 'a55-spam');
	assert.ok(!('text' in body) && !('cw' in body) && !('body' in body));
});
await okAsync('postWebhook errors are returned not thrown', async () => {
	const r = await postWebhook({ type: 'a55-spam' }, {
		url: 'http://127.0.0.1:1/',
		timeoutMs: 50,
		fetchImpl: async () => { throw new Error('boom'); },
	});
	assert.equal(r.ok, false);
	assert.match(r.error, /boom/);
});

if (failed) {
	console.error(`\n${failed} failed`);
	process.exit(1);
}
console.log('\nall unit tests passed');
