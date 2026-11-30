// smb-chan.dev skin — Level 1 data patch (fail-closed, like patch-built.mjs).
//
// Registers skin CSS in the vite manifest. The stock backend
// (HtmlTemplateService.collectViteAssetFiles) renders the *entry's* css[] as
// <link rel="stylesheet"> in array order, so appending here serves the skin
// right after the base constants chunk. No JS is patched.
//
// Fails (non-zero exit, image build aborts) when the manifest shape differs
// from Misskey 2026.10.0 in any way this depends on.
import fs from 'node:fs';

const MANIFEST = process.env.SKIN_MANIFEST ?? '/misskey/built/_frontend_vite_/manifest.json';
const ASSET_DIR = process.env.SKIN_ASSET_DIR ?? '/misskey/built/_frontend_vite_/assets';
const SKIN_FILE = 'assets/smbchan-skin-v2.css';
const ENTRY_SRC = 'src/_boot_.ts';

const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));

// Same lookup semantics as the stock collectViteAssetFiles: first isEntry in
// Object.values() order (a second library entry src/i18n.ts exists and must
// stay untouched).
const entry = Object.values(m).find(e => e && e.isEntry === true);
if (!entry) {
	throw new Error('no isEntry in manifest');
}
if (entry.src !== ENTRY_SRC) {
	throw new Error(`unexpected entry src: ${entry.src} (want ${ENTRY_SRC})`);
}
if (!Array.isArray(entry.css) || entry.css.length < 1) {
	throw new Error('entry css array missing/empty — manifest shape changed');
}
// The constants chunk (--MI-radius etc.) must be entry css[0]; the skin has to
// render after it to win the cascade.
if (!entry.css[0].startsWith('assets/')) {
	throw new Error(`unexpected entry css[0]: ${entry.css[0]}`);
}

if (entry.css.includes(SKIN_FILE)) {
	console.log('patch-skin: already registered, nothing to do');
	process.exit(0);
}
if (!fs.existsSync(`${ASSET_DIR}/smbchan-skin-v2.css`)) {
	throw new Error(`skin css not found in image: ${ASSET_DIR}/smbchan-skin-v2.css`);
}

entry.css.push(SKIN_FILE);
fs.writeFileSync(MANIFEST, JSON.stringify(m));

// verify round-trip
const again = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const e2 = Object.values(again).find(e => e && e.isEntry === true);
const idx = e2.css.indexOf(SKIN_FILE);
if (idx !== e2.css.length - 1) {
	throw new Error(`verify failed: skin not last in entry css (idx=${idx})`);
}
console.log(`patch-skin: registered ${SKIN_FILE} at entry css[${idx}] (entry css now ${e2.css.length} files)`);
