import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'src');
const output = path.join(root, 'dist');
const unpacked = path.join(output, 'chrome');
const development = process.argv.includes('--dev');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));

if (manifest.version !== pkg.version)
  throw new Error('package.json and the extension manifest must have the same version.');
const files = {};
async function collect(directory) {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  )) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(absolute);
    else if (entry.isFile()) {
      const relative = path.relative(source, absolute).split(path.sep).join('/');
      files[relative] = new Uint8Array(await readFile(absolute));
    }
  }
}
await collect(source);
for (const required of [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.chrome_url_overrides.bookmarks,
  ...Object.values(manifest.icons),
  '_locales/' + manifest.default_locale + '/messages.json',
]) {
  if (!Object.hasOwn(files, required)) throw new Error('Missing extension file: ' + required);
}
await mkdir(output, { recursive: true });
// Copy in place so a loaded unpacked extension retains its path between development builds.
await cp(source, unpacked, { recursive: true });
async function prune(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    const relative = path.relative(unpacked, absolute).split(path.sep).join('/');
    if (entry.isDirectory()) {
      await prune(absolute);
      if (!(await readdir(absolute)).length) await rm(absolute, { recursive: true });
    } else if (!Object.hasOwn(files, relative)) await rm(absolute);
  }
}
await prune(unpacked);
console.log('Unpacked extension: dist/chrome');
if (!development) {
  const filename = 'glancemark-' + manifest.version + '.zip';
  const target = path.join(output, filename);
  await writeFile(target + '.tmp', zipSync(files, { level: 9, mtime: new Date(2000, 0, 1) }));
  await rename(target + '.tmp', target);
  console.log('Release archive: dist/' + filename);
}
