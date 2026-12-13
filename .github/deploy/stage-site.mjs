// Copies only publishable, tracked files of the repository in the CURRENT DIRECTORY into a clean
// bundle folder for Azure Static Web Apps. It never deletes anything.
//   node <path-to>/stage-site.mjs <out-dir>
// The deploy workflow runs this file from the workflow's own revision (checked out separately into
// .deploy-tools) against the target revision in the workspace root, so rolling back to a commit
// that predates this script still produces a clean bundle.
// Sources (site-src), CI files (.github) and the Functions code (api, deployed separately through
// api_location) never reach the static bundle.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = fs.realpathSync(process.cwd());
const out = path.resolve(process.argv[2] || '_site');
const stop = msg => { console.error('stage-site: ' + msg); process.exit(2); };

// No deletion, ever: the bundle is always written to a NEW folder.
// 1. its name must be exactly "_site" (or "luna-stage-*");
// 2. it must not be the repository or one of its parents; inside the repository only <root>/_site;
// 3. its parent must exist and the folder itself must NOT exist yet: mkdirSync without
//    "recursive" throws EEXIST (or any other error) and we stop. Use a new path for every run.
if (!/^(?:_site|luna-stage-[\w-]+)$/.test(path.basename(out))) stop('output folder must be named _site or luna-stage-*: ' + out);
if (out === root || (root + path.sep).startsWith(out + path.sep)) stop('output must not be the repository or one of its parents');
const inRepo = out.startsWith(root + path.sep);
if (inRepo && path.dirname(out) !== root) stop('inside the repository the output must be <root>/_site');
const tracked = execFileSync('git', ['ls-files', '-z'], {encoding: 'utf8'}).split('\0').filter(Boolean);
try { fs.mkdirSync(out); } catch (e) { stop((e.code === 'EEXIST' ? 'output already exists; use a new path (nothing was deleted): ' : 'cannot create output (' + e.code + '): ') + out); }

const excluded = /^(site-src|\.github|api)\/|^\.git|(^|\/)\.env|(^|\/)(AJAN-NOTLARI|WEBSITE_[A-Z_]+)\.md$/i;
let n = 0;
for (const f of tracked) {
  if (excluded.test(f)) continue;
  fs.mkdirSync(path.dirname(path.join(out, f)), {recursive: true});
  fs.copyFileSync(path.join(root, f), path.join(out, f));
  n++;
}
// Fail closed: the bundle must have the config and pages, and nothing private.
for (const m of ['staticwebapp.config.json', 'index.html', 'sitemap.xml', 'robots.txt']) if (!fs.existsSync(path.join(out, m))) stop('missing in bundle: ' + m);
const leaked = [];
const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : excluded.test(path.relative(out, p)) && leaked.push(p); } };
walk(out);
for (const d of ['site-src', '.github', 'api', '.git']) if (fs.existsSync(path.join(out, d))) leaked.push(d);
if (leaked.length) stop('private files in bundle: ' + leaked.join(', '));
const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {encoding: 'utf8'}).trim();
console.log(`staged ${n} files of ${head} in ${path.relative(root, out) || out}; site-src, .github and api excluded`);
