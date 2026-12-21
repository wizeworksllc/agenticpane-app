import { expect, it } from 'vitest';
import { initials } from '../src/shared/names.ts';

it('makes two letters from a project name', () => {
  const names = ['AgenticPane', 'wize-infrastructure', 'axon', 'my app 2', 'SilicaUI', '.dotfiles', 'x', 'été', '@@'];
  expect(names.map(initials)).toEqual(['AP', 'WI', 'AX', 'MA', 'SU', 'DO', 'X', 'ÉT', '@@']);
});
