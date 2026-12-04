import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const failures = [];
let pages = 0;

async function checkPage(path) {
  pages++;
  const source = await readFile(path, 'utf8');
  const prose = source.replace(/^\s*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1[ \t]*$/gm, '');
  const targets = [
    ...prose.matchAll(/\]\(\s*(?:<([^>\n]+)>|([^\s)]+))/g),
    ...prose.matchAll(/^\s{0,3}\[[^\]\n]+\]:\s*(?:<([^>\n]+)>|(\S+))/gm),
    ...prose.matchAll(/<(?:img|a)\b[^>]*?\b(?:src|href)="([^"]+)"/gi),
  ];
  for (const match of targets) {
    const target = match[1] ?? match[2];
    if (/^(?:https?:|mailto:|#)/i.test(target)) continue;
    try {
      const filename = decodeURIComponent(target.split(/[?#]/, 1)[0]);
      const destination = resolve(dirname(path), filename);
      const local = relative(root, destination);
      if (
        isAbsolute(filename) ||
        isAbsolute(local) ||
        local === '..' ||
        local.startsWith('..' + sep)
      ) {
        throw Error('link leaves the repository');
      }
      await stat(destination);
    } catch {
      failures.push(relative(root, path) + ' → ' + target);
    }
  }
}

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (extname(path) === '.md') await checkPage(path);
  }
}

for (const entry of await readdir(root, { withFileTypes: true })) {
  if (entry.isFile() && extname(entry.name) === '.md') await checkPage(resolve(root, entry.name));
}
await walk(resolve(root, 'docs'));
await walk(resolve(root, '.github/releases'));
if (failures.length) {
  console.error('missing or nonportable documentation links:\n' + failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('verified relative links and images in ' + pages + ' markdown pages');
}
