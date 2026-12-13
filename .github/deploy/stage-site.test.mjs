// Regression test for stage-site.mjs: it must never delete or overwrite anything.
// Run from the root of the revision to package:  node <path-to>/stage-site.test.mjs
// Works in a fresh temporary folder; touches nothing in the repository.
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const packer = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stage-site.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-stage-test-'));
const run = out => spawnSync(process.execPath, [packer, out], {encoding: 'utf8'});
const digest = d => { const h = crypto.createHash('sha256'); const w = x => { for (const e of fs.readdirSync(x, {withFileTypes: true}).sort((a, b) => a.name < b.name ? -1 : 1)) { const p = path.join(x, e.name); h.update(path.relative(d, p)); e.isDirectory() ? w(p) : h.update(fs.readFileSync(p)); } }; w(d); return h.digest('hex'); };
const results = [];
const check = (name, ok, info = '') => results.push([ok ? 'PASS' : 'FAIL', name, info]);

// 0. A new, non-existing folder is created and filled.
const fresh = path.join(tmp, 'luna-stage-fresh');
let r = run(fresh);
check('new folder is staged', r.status === 0 && fs.existsSync(path.join(fresh, 'staticwebapp.config.json')), r.stderr.trim());

// 1. Astra scenario 1: only a config file plus an unrelated file.
const mixed = path.join(tmp, 'luna-stage-mixed');
fs.mkdirSync(mixed);
fs.writeFileSync(path.join(mixed, 'staticwebapp.config.json'), '{}');
fs.writeFileSync(path.join(mixed, 'astra-test.txt'), 'keep me');
const before1 = digest(mixed);
r = run(mixed);
check('config + astra-test.txt folder refused, nothing changed', r.status !== 0 && fs.readFileSync(path.join(mixed, 'astra-test.txt'), 'utf8') === 'keep me' && digest(mixed) === before1, r.stderr.trim());

// 2. Astra scenario 2: a real bundle with an extra file added afterwards.
fs.writeFileSync(path.join(fresh, 'astra-test.txt'), 'keep me too');
const before2 = digest(fresh);
r = run(fresh);
check('real bundle + astra-test.txt refused, nothing changed', r.status !== 0 && fs.readFileSync(path.join(fresh, 'astra-test.txt'), 'utf8') === 'keep me too' && digest(fresh) === before2, r.stderr.trim());

// 3. Other targets that must be refused without any change.
const empty = path.join(tmp, '_site'); fs.mkdirSync(empty);
check('existing empty folder refused', run(empty).status !== 0 && fs.readdirSync(empty).length === 0);
const link = path.join(tmp, 'luna-stage-link'); fs.symlinkSync(mixed, link);
check('symlink refused', run(link).status !== 0 && digest(mixed) === before1);
check('missing parent refused', run(path.join(tmp, 'nope', 'luna-stage-x')).status !== 0 && !fs.existsSync(path.join(tmp, 'nope')));
const rootBefore = fs.readdirSync('.').length;
for (const t of ['.', '..', 'site-src', 'luna', path.join('luna', '_site')]) check('refused: ' + t, run(t).status !== 0);
check('repository unchanged', fs.readdirSync('.').length === rootBefore && !fs.existsSync(path.join('luna', '_site')));

for (const x of results) console.log(x.filter(Boolean).join('  '));
console.log(`stage-site test: ${results.filter(x => x[0] === 'PASS').length}/${results.length} passed (temporary files left in ${tmp})`);
if (results.some(x => x[0] === 'FAIL')) process.exit(1);
