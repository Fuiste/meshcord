import { describe, expect, it } from 'vitest';

import { conversationLabel } from './conversationLabel';

describe('station channel display markers', () => {
  it('supplies just one channel marker while retaining the original spelling', () => {
    expect(
      ['#weather', 'Weather', '##ops', '#'].map((name) => '#' + conversationLabel(name, true)),
    ).toEqual(['#weather', '#Weather', '##ops', '#']);
    expect(conversationLabel('#dispatch', false)).toBe('#dispatch');
  });
});
