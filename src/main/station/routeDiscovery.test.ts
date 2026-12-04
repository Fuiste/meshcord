import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import ts from 'typescript';
import { expect, it } from 'vitest';

import { lookupRoute, stationRoutes } from './routeCatalog';

function templatesFor(expression: string) {
  const body = expression.slice(1, -1); // Remove the path anchors.
  const optional = body.indexOf('(\\/');
  const paths =
    optional < 0
      ? [body]
      : [body.slice(0, optional), body.slice(0, optional) + body.slice(optional + 1, -2)];
  return paths.flatMap((path) =>
    path
      .split('\\/')
      .slice(1)
      .reduce<string[]>(
        (prefixes, segment) => {
          let choices = [segment];
          if (segment.startsWith('(')) {
            const alternatives = segment.slice(1, -1).split('|');
            choices = alternatives.every((name) => /^[a-z]+$/.test(name)) ? alternatives : ['{}'];
          }
          return prefixes.flatMap((prefix) => choices.map((name) => prefix + '/' + name));
        },
        [''],
      ),
  );
}

it('registers versioned resources named by station HTTP handlers', async () => {
  const files = (await readdir(import.meta.dirname)).filter(
    (name) =>
      name === 'http.ts' ||
      name === 'contactHttp.ts' ||
      (name.endsWith('Api.ts') && !['clientApi.ts', 'openApi.ts'].includes(name)),
  );
  const resources = new Set<string>();
  const patterns = new Set<string>();
  const registered = new Set(stationRoutes.map((route) => route.path.replace(/\{\w+\}/g, '{}')));
  for (const file of files) {
    const source = ts.createSourceFile(
      file,
      await readFile(join(import.meta.dirname, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node: ts.Node) {
      if (ts.isStringLiteral(node) && node.text.startsWith('/v1/') && !node.text.includes('?'))
        resources.add(node.text);
      if (ts.isRegularExpressionLiteral(node) && node.text.startsWith('/^\\/v1\\/')) {
        patterns.add(node.text.slice(1, node.text.lastIndexOf('/')));
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  for (const pattern of patterns) {
    for (const path of templatesFor(pattern))
      expect(registered.has(path), 'register handler path ' + path).toBe(true);
  }
  expect(patterns.size).toBeGreaterThan(0);
  expect(resources).toContain('/v1/commands');
  for (const path of resources) {
    const present = path.endsWith('/')
      ? stationRoutes.some((route) => route.path.startsWith(path))
      : (lookupRoute('GET', path) ?? lookupRoute('POST', path));
    expect(present, 'register handler resource ' + path).toBeTruthy();
  }
});
