import { expect, it } from 'vitest';
import { changesCode } from '../../src/shared/card-test';

const changes = (...paths: string[]) => changesCode(paths.map(path => ({ path })));

it.each(['src/price.ts', 'server\\main.lua', 'Makefile', 'package.json', 'styles/page.css', 'data/prices.csv', '.env.example', 'notes.md.ts'])('counts as code, so the test runs: %s', path => {
  expect(changes(path)).toBe(true);
  expect(changes('README.md', path)).toBe(true);
});

it.each(['README.md', 'docs\\plan.TXT', 'LICENSE', 'licence.md', '.gitignore', 'public/logo.PNG', 'fonts/a.woff2', 'maps/station.rbxm', 'sound/horn.ogg'])('is nothing a test looks at: %s', path => {
  expect(changes(path)).toBe(false);
});

it('needs a change at all', () => expect(changes()).toBe(false));
