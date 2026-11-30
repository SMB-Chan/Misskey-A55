/**
 * A55 spam hook: after NoteCreateService.insertNote, fire-and-forget
 * a55-spam.consider(). Fails closed if the hook site is missing or not unique.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.env.MISSKEY_ROOT ?? '/misskey';
const builtDir = process.env.BUILT_DIR ?? join(root, 'packages/backend/built');
const FROM = 'return zi(`post created`,{signal:this.#e.signal}).then(()=>this.postNoteCreated(h,e,t,r,a,l),()=>{}),h}';
// zi/h/e/t/r/a/l are minify names from 2026.11.0; the unique "post created"
// string plus postNoteCreated makes this a single site.
const TO = 'return zi(`post created`,{signal:this.#e.signal}).then(()=>this.postNoteCreated(h,e,t,r,a,l),()=>{}),queueMicrotask(()=>{import("./a55-spam.js").then(m=>m.consider({note:h,user:e,db:this.db,genId:()=>this.idService.gen(),parseId:i=>this.idService.parse(i),origin:this.config&&this.config.url})).catch(err=>console.warn("[a55-spam]",err&&err.message||err))}),h}/*A55_SPAM*/';

function fail(msg) { throw new Error(`[patch-spam] ${msg}`); }

const files = readdirSync(builtDir).filter((n) => n.endsWith('.js')).map((n) => join(builtDir, n));
let hits = 0;
const touched = [];
for (const file of files) {
	const src = readFileSync(file, 'utf8');
	if (src.includes('/*A55_SPAM*/')) { hits++; continue; }
	const n = src.split(FROM).length - 1;
	if (n === 0) continue;
	if (n !== 1) fail(`hook site not unique in ${file} (${n})`);
	if (!src.includes('this.db=') || !src.includes('this.idService')) fail(`db/idService missing in ${file}`);
	writeFileSync(file, src.replace(FROM, TO));
	touched.push(file);
	hits++;
	console.log(`patched NoteCreateService hook: ${file}`);
}
if (hits !== 1) fail(`expected 1 NoteCreateService hook, found ${hits}`);
for (const file of touched) {
	const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
	if (res.status !== 0) fail(`syntax check failed: ${file}\n${(res.stderr || '').slice(0, 1500)}`);
}
console.log('A55 spam patch complete');
