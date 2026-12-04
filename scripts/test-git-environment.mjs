import { execFileSync } from 'node:child_process';

/** Git hooks export absolute paths that would redirect a fixture's own git commands. */
export function testGitEnvironment(cwd, env = process.env, platform = process.platform) {
  const names = execFileSync('git', ['rev-parse', '--local-env-vars'], { cwd, encoding: 'utf8' });
  const normalize = (name) => (platform === 'win32' ? name.toUpperCase() : name);
  const hidden = new Set(names.trim().split(/\r?\n/).map(normalize));
  return Object.fromEntries(Object.entries(env).filter(([name]) => !hidden.has(normalize(name))));
}
