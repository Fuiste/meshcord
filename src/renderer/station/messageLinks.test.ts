import { expect, it } from 'vitest';

import { webLink } from '../../shared/stationLinks';
import { messageLinks } from './messageLinks';

it('keeps all punctuation, clickable links and text and selects gif media instead of the page thumbnail', () => {
  const body = 'docs (https://example.org/a_(b)), then www.example.com/g.png!';
  const parts = messageLinks(body);
  expect(parts.map((p) => p.text).join('')).toBe(body);
  expect(parts.flatMap((p) => (p.href ? [p.href] : []))).toEqual([
    'https://example.org/a_(b)',
    'https://www.example.com/g.png',
  ]);
  expect(messageLinks('https://giphy.com/gifs/title-z81')[0]?.preview).toBe(
    'https://media.giphy.com/media/z81/giphy.gif',
  );
  expect(messageLinks('g:z81')[0]?.href).toBe('https://giphy.com/gifs/z81');
  expect(messageLinks('http://example.org')[0]?.preview).toBeUndefined();
});
it('rejects credentialed links and OS or script protocols', () => {
  for (const value of [
    'file:///C:/foo',
    'ms-settings:test',
    'javascript:alert(1)',
    'https://name:pass@example.org',
  ])
    expect(webLink(value)).toBeUndefined();
});
