import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { messageLinks } from './messageLinks';
import { StationMessageText } from './StationMessageText';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps a visible preview when refreshed history recreates the message parts', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly intersect: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.intersect([{ isIntersecting: true }]);
      }
      disconnect = vi.fn();
    },
  );
  const url = 'https://ridge.example/reading';
  const api = {
    linkPreview: vi.fn().mockResolvedValue({ title: 'ridge reading', description: '' }),
    openWebLink: vi.fn(),
  };
  const display = (body: string) => <StationMessageText api={api} parts={messageLinks(body)} />;
  const view = render(display(url));
  expect(await screen.findByRole('button', { name: 'ridge reading' })).toBeTruthy();
  view.rerender(display('report ' + url));
  expect(api.linkPreview).toHaveBeenCalledTimes(1);
  api.linkPreview.mockResolvedValueOnce({ title: 'next reading', description: '' });
  view.rerender(display('https://ridge.example/other'));
  expect(await screen.findByRole('button', { name: 'next reading' })).toBeTruthy();
  expect(api.linkPreview).toHaveBeenCalledTimes(2);
});
