// Hands this checkout of smart-kit to an app that installs it from tarballs in its vendor/smart-kit (D77):
//   npm run ship:ontology                        (the app at ../06-inspire-eps-ontology)
//   node scripts/ship-to-app.mjs <app-dir>       (any other app laid out the same way)
//
// One command instead of the steps that went wrong by hand (a version that did not change, a package.json
// or lock entry that was missed):
//   1. builds the four packages;
//   2. packs them with a version of their own, <next patch>-dev.<UTC time>.g<commit>[.dirty], the internal
//      dependencies (smart-kit → smart-kit-core …) pinned to that same version;
//   3. replaces every tarball in <app>/vendor/smart-kit with the four new ones;
//   4. points every @rhfan2019/smart-kit* dependency of the app's package.json files at the new tarballs;
//   5. runs `npm install` in the app, so package-lock.json follows, and checks what node_modules got.
// The app commits the result itself (vendor/smart-kit, the package.json files, package-lock.json).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const PACKAGES = ['packages/core', 'packages/react', 'packages/server', 'packages/cli'];
const SCOPE = '@rhfan2019/smart-kit';
const app = resolve(ROOT, process.argv[2] ?? '../06-inspire-eps-ontology');
const run = (cmd, args, cwd, quiet = true) =>
  execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
const step = (s) => console.log(`\n== ${s}`);
const fail = (s) => {
  console.error(`\nship-to-app: ${s}`);
  process.exit(1);
};

const vendor = join(app, 'vendor', 'smart-kit');
if (!existsSync(vendor)) fail(`${vendor} does not exist: is ${app} an app that vendors smart-kit?`);

// the version ---------------------------------------------------------------------------------------------------
const manifests = Object.fromEntries(PACKAGES.map((d) => [d, readFileSync(join(ROOT, d, 'package.json'), 'utf8')]));
const names = PACKAGES.map((d) => JSON.parse(manifests[d]).name);
const base = JSON.parse(manifests['packages/react']).version.split('-')[0];
const [major, minor, patch] = base.split('.').map(Number);
const commit = run('git', ['rev-parse', '--short=7', 'HEAD'], ROOT).trim();
const dirty = run('git', ['status', '--porcelain', '--', 'packages'], ROOT).trim() !== '';
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const version = `${major}.${minor}.${patch + 1}-dev.${stamp}.g${commit}${dirty ? '.dirty' : ''}`;
console.log(`smart-kit ${commit}${dirty ? ' with uncommitted changes in packages/' : ''} → ${version}`);

// 1. build --------------------------------------------------------------------------------------------------------
step('1/5 build');
for (const name of names) run('npm', ['run', 'build', '-w', name], ROOT, false);

// 2. pack ---------------------------------------------------------------------------------------------------------
step('2/5 pack');
const out = mkdtempSync(join(tmpdir(), 'smart-kit-ship-'));
const tarballs = [];
try {
  for (const dir of PACKAGES) {
    const manifest = JSON.parse(manifests[dir]);
    manifest.version = version;
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies'])
      for (const dep of Object.keys(manifest[field] ?? {})) if (names.includes(dep)) manifest[field][dep] = version;
    writeFileSync(join(ROOT, dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const [info] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', out], join(ROOT, dir)));
    tarballs.push({ name: manifest.name, file: info.filename });
    console.log(`${info.filename}  ${(info.size / 1024).toFixed(0)} KB`);
  }
} finally {
  for (const dir of PACKAGES) writeFileSync(join(ROOT, dir, 'package.json'), manifests[dir]);
}

// 3. vendor/smart-kit ---------------------------------------------------------------------------------------------
step('3/5 vendor/smart-kit');
for (const f of readdirSync(vendor)) if (f.endsWith('.tgz')) rmSync(join(vendor, f));
for (const t of tarballs) copyFileSync(join(out, t.file), join(vendor, t.file));
rmSync(out, { recursive: true, force: true });
console.log(`${relative(app, vendor)}: ${tarballs.map((t) => t.file).join(', ')}`);

// 4. the app's package.json files ---------------------------------------------------------------------------------
step('4/5 package.json');
const SKIP = new Set(['node_modules', '.next', '.runtime', '.git', 'vendor', 'test-results', 'playwright-report']);
const findManifests = (dir, depth = 0) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name) || e.name.startsWith('.')) return [];
    const full = join(dir, e.name);
    if (e.isDirectory()) return depth < 3 ? findManifests(full, depth + 1) : [];
    return e.name === 'package.json' ? [full] : [];
  });
let pointed = 0;
for (const file of findManifests(app)) {
  const text = readFileSync(file, 'utf8');
  const manifest = JSON.parse(text);
  let changed = false;
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides']) {
    for (const dep of Object.keys(manifest[field] ?? {})) {
      const t = tarballs.find((x) => x.name === dep);
      if (!t || typeof manifest[field][dep] !== 'string') continue;
      const spec = `file:${relative(dirname(file), join(vendor, t.file)).split('\\').join('/')}`;
      if (manifest[field][dep] !== spec) {
        manifest[field][dep] = spec;
        changed = true;
      }
      pointed++;
    }
  }
  if (changed) {
    const indent = /^\{\n(\s+)"/.exec(text)?.[1] ?? '  ';
    writeFileSync(file, `${JSON.stringify(manifest, null, indent)}\n`);
    console.log(relative(app, file));
  }
}
if (!pointed) fail(`no package.json in ${app} depends on ${SCOPE}*`);

// 5. install and check --------------------------------------------------------------------------------------------
step('5/5 npm install');
rmSync(join(app, 'node_modules', '@rhfan2019'), { recursive: true, force: true });
// the lock's entries of the old tarballs make npm look for the new internal versions on the registry
const lockFile = join(app, 'package-lock.json');
if (existsSync(lockFile)) {
  const old = JSON.parse(readFileSync(lockFile, 'utf8'));
  for (const path of Object.keys(old.packages ?? {}))
    if (names.some((n) => path.endsWith(`node_modules/${n}`) || path.includes(`node_modules/${n}/node_modules/`)))
      delete old.packages[path];
  writeFileSync(lockFile, `${JSON.stringify(old, null, 2)}\n`);
}
run('npm', ['install', '--no-audit', '--no-fund'], app, false);
const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
const wrong = Object.entries(lock.packages ?? {})
  .filter(([path]) => names.some((n) => path.endsWith(`node_modules/${n}`)))
  .filter(([, entry]) => entry.version !== version)
  .map(([path, entry]) => `${path} ${entry.version}`);
const installed = names.filter((n) => {
  const f = join(app, 'node_modules', n, 'package.json');
  return !existsSync(f) || JSON.parse(readFileSync(f, 'utf8')).version !== version;
});
if (wrong.length || installed.length)
  fail(`not every copy of smart-kit is ${version}:\n  ${[...wrong, ...installed.map((n) => `node_modules/${n}`)].join('\n  ')}`);

console.log(`\nDone: ${app} has smart-kit ${version}.`);
console.log('Restart its dev server; commit vendor/smart-kit, the package.json files and package-lock.json there,');
console.log(`naming the source: smart-kit ${commit}${dirty ? ' with uncommitted changes' : ''}.`);
