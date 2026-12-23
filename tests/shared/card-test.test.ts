import { describe, expect, it } from 'vitest';
import { changesCode, isTestFile, newCodeLines } from '../../src/shared/card-test';

const changes = (...paths: string[]) => changesCode(paths.map(path => ({ path })));

it.each(['src/price.ts', 'server\\main.lua', 'Makefile', 'package.json', 'styles/page.css', 'data/prices.csv', '.env.example', 'notes.md.ts'])('counts as code, so the test runs: %s', path => {
  expect(changes(path)).toBe(true);
  expect(changes('README.md', path)).toBe(true);
});

it.each(['README.md', 'docs\\plan.TXT', 'LICENSE', 'licence.md', '.gitignore', 'public/logo.PNG', 'fonts/a.woff2', 'maps/station.rbxm', 'sound/horn.ogg'])('is nothing a test looks at: %s', path => {
  expect(changes(path)).toBe(false);
});

it('needs a change at all', () => expect(changes()).toBe(false));

describe('a test file', () => {
  it.each(['tests/main/price.test.ts', 'src/price.spec.js', '__tests__/price.jsx', 'app/src/test/java/PriceTest.java', 'pkg/price_test.go', 'test_price.py', 'spec/price_spec.rb',
    'Shop.Tests/PriceTests.cs', 'e2e/checkout.ts', 'cypress/e2e/shop.cy.js', 'tests\\main\\price.ts'])('is %s', path => expect(isTestFile(path)).toBe(true));
  it.each(['src/price.ts', 'src/contest.ts', 'src/latest.js', 'src/testing-ground.ts', 'docs/test.md', 'src/protest/page.ts', 'src/test-plan/view.tsx'])('is not %s', path => expect(isTestFile(path)).toBe(false));
});

describe('new code', () => {
  const file = (path: string, added: number, status: 'added' | 'modified' | 'deleted' = 'modified') => ({ path, added, removed: 7, status });
  it('counts the lines that came in, in files that hold logic', () => {
    expect(newCodeLines([file('src/price.ts', 30, 'added'), file('app/shop.py', 12)])).toBe(42);
  });
  it('leaves out texts, styles, settings, lock files, generated files and what is gone', () => {
    expect(newCodeLines([file('README.md', 90), file('app.css', 90), file('page.html', 90), file('package.json', 90), file('package-lock.json', 900), file('config/app.yml', 90),
      file('dist/app.js', 90), file('src/app.min.js', 90), file('node_modules/x/index.js', 90), file('src/schema.generated.ts', 90), file('types/shop.d.ts', 90), file('src/old.ts', 0, 'deleted')])).toBe(0);
  });
  it('is not the test itself', () => expect(newCodeLines([file('tests/price.test.ts', 90)])).toBe(0));
});
