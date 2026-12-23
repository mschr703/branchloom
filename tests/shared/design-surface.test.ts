import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SURFACE, checkedSurfaceRules, designDecision, surfaceKind, surfaceSize, type ChangedPath, type DesignCase, type SurfaceSize,
} from '../../src/shared/design-surface';

const rules = DEFAULT_SURFACE;
const file = (path: string, added = 10, more: Partial<ChangedPath> = {}): ChangedPath => ({ path, status: 'modified', added, removed: 0, ...more });

describe('surfaceKind', () => {
  it.each([
    'src/renderer/App.tsx', 'web/pages/index.vue', 'styles/main.scss', 'public/index.html', 'assets/logo.SVG', 'img/banner.png',
    'App/MainWindow.xaml', 'ios/Base.lproj/Main.storyboard', 'Assets/Hud.uxml', 'scenes/menu.tscn',
  ])('counts %s as design', path => { expect(surfaceKind(path, rules)).toBe('surface'); });

  it.each(['models/chair.glb', 'assets/Train.rbxmx', 'art/tree.FBX', 'art/rock.blend'])('knows %s as a 3D model', path => {
    expect(surfaceKind(path, rules)).toBe('model');
  });

  it.each([
    'src/main/store.ts', 'README.md', 'package.json', 'server/api.py', 'src/shared/format.ts', 'src/client/Inventory.luau', 'Makefile',
  ])('leaves %s out', path => { expect(surfaceKind(path, rules)).toBeNull(); });

  it('takes game and app code as design only inside a folder made for it', () => {
    expect(surfaceKind('src/client/gui/Shop.luau', rules)).toBe('surface');
    expect(surfaceKind('src/Client/HUD/Health.lua', rules)).toBe('surface');
    expect(surfaceKind('lib/screens/home.dart', rules)).toBe('surface');
    expect(surfaceKind('src/server/Shop.luau', rules)).toBeNull();
    expect(surfaceKind('src/guild/Shop.luau', rules)).toBeNull();
    expect(surfaceKind('src/ui/format.ts', rules)).toBeNull();
  });

  it('does not take tests, generated folders and packages for design', () => {
    for (const path of ['tests/renderer/App.test.tsx', 'src/App.spec.tsx', 'src/__tests__/Card.tsx', 'dist/index.html',
      'node_modules/x/style.css', 'coverage/index.html', 'src/Card.test.jsx', 'test/fixtures/page.html'])
      expect(surfaceKind(path, rules), path).toBeNull();
  });

  it('follows the folders and endings of the project, and leaving out wins', () => {
    const own = { also: ['src/client/', '.lang', 'theme.json', 'kit/*/look-*.ts'], except: ['src/client/net/', '*.stories.tsx'] };
    expect(surfaceKind('src/client/Inventory.luau', own)).toBe('surface');
    expect(surfaceKind('src/client/net/Remote.luau', own)).toBeNull();
    expect(surfaceKind('src/client/net/View.tsx', own)).toBeNull();
    expect(surfaceKind('i18n/de.lang', own)).toBe('surface');
    expect(surfaceKind('theme.json', own)).toBe('surface');
    expect(surfaceKind('packages/a/theme.json', own)).toBe('surface');
    expect(surfaceKind('packages/a/src/client/Inventory.luau', own)).toBeNull();
    expect(surfaceKind('kit/button/look-dark.ts', own)).toBe('surface');
    expect(surfaceKind('kit/button/deep/look-dark.ts', own)).toBeNull();
    expect(surfaceKind('src/ui/Card.stories.tsx', own)).toBeNull();
    expect(surfaceKind('src/ui/Card.tsx', own)).toBe('surface');
  });

  it('finds a folder without a path anywhere, like a Git ignore file does', () => {
    const own = { also: ['menus/'], except: [] };
    expect(surfaceKind('src/menus/start.ts', own)).toBe('surface');
    expect(surfaceKind('menus/start.ts', own)).toBe('surface');
    expect(surfaceKind('src/submenus/start.ts', own)).toBeNull();
    expect(surfaceKind('src/menus.ts', own)).toBeNull();
  });

  it('counts a tested folder when the project names it itself', () => {
    expect(surfaceKind('tests/visual/page.html', { also: ['tests/visual/'], except: [] })).toBe('surface');
  });

  it('never lets a rule run away on a long path', () => {
    const started = Date.now();
    surfaceKind('a'.repeat(400) + '/b.ts', { also: ['*a*a*a*a*a*a*a*a*a*a*c'], except: ['**/*a*a*a*a*a*a*a*a*a*a*a*b*c'] });
    expect(Date.now() - started).toBeLessThan(200);
  });
});

describe('checkedSurfaceRules', () => {
  it('cleans what a person types', () => {
    expect(checkedSurfaceRules({ also: [' ./src\\gui/ ', '/src/gui/', '', '.lang'], except: [] }))
      .toEqual({ also: ['src/gui/', '.lang'], except: [] });
  });
  it.each([
    { also: ['../other/'], except: [] }, { also: ['a\u0000b'], except: [] }, { also: ['x'.repeat(201)], except: [] },
    { also: Array.from({ length: 31 }, (_, i) => `f${i}/`), except: [] }, { also: 'src/', except: [] }, { also: [3], except: [] }, null,
    { also: ['*'], except: [] }, { also: [], except: ['**/*'] },
  ])('refuses %j', value => { expect(() => checkedSurfaceRules(value as never)).toThrow('Designdateien'); });
});

describe('surfaceSize', () => {
  const limits = { files: 3, lines: 120 };
  it('is none without a design file', () => {
    expect(surfaceSize([file('src/main/a.ts', 500)], rules, limits)).toEqual({ size: 'none', files: 0, lines: 0, models: 0, paths: [] });
  });
  it('needs both many files and many lines', () => {
    const three = [file('a.css', 40), file('b.css', 40), file('c.tsx', 30, { removed: 10 })];
    expect(surfaceSize(three, rules, limits)).toMatchObject({ size: 'larger', files: 3, lines: 120 });
    expect(surfaceSize(three.slice(0, 2).map(item => ({ ...item, added: 900 })), rules, limits).size).toBe('small');
    expect(surfaceSize([...three.slice(0, 2), file('c.tsx', 39)], rules, limits)).toMatchObject({ size: 'small', lines: 119 });
  });
  it('takes one new 3D model as larger work, but not a changed or a deleted one', () => {
    expect(surfaceSize([file('m/chair.glb', 0, { status: 'added' })], rules, limits)).toMatchObject({ size: 'larger', models: 1, files: 1 });
    expect(surfaceSize([file('m/chair.glb', 0)], rules, limits)).toMatchObject({ size: 'small', models: 0 });
    expect(surfaceSize([file('m/chair.glb', 0, { status: 'deleted' })], rules, limits).size).toBe('small');
  });
  it('counts only design files and keeps the largest change first', () => {
    expect(surfaceSize([file('a.css', 5), file('src/x.ts', 900), file('b.css', 50)], rules, limits))
      .toEqual({ size: 'small', files: 2, lines: 55, models: 0, paths: ['b.css', 'a.css'] });
  });
});

describe('designDecision', () => {
  const none: SurfaceSize = { size: 'none', files: 0, lines: 0, models: 0, paths: [] };
  const small: SurfaceSize = { size: 'small', files: 1, lines: 20, models: 0, paths: ['a.css'] };
  const larger: SurfaceSize = { size: 'larger', files: 4, lines: 300, models: 0, paths: ['a.css'] };
  const ask = (input: Partial<DesignCase>) => designDecision({ mode: 'larger', surface: larger, declined: false, assigned: false, labelled: false, ...input });

  it.each<[string, Partial<DesignCase>, string, string]>([
    ['no design file', { surface: none }, 'none', 'no-surface'],
    ['a small change', { surface: small }, 'image', 'small'],
    ['larger work', {}, 'review', 'larger'],
    ['larger work without an own start', { mode: 'suggest' }, 'suggest', 'larger'],
    ['a small change while only suggesting', { mode: 'suggest', surface: small }, 'image', 'small'],
    ['any design change', { mode: 'any', surface: small }, 'review', 'any'],
    ['larger work in a project that checks everything', { mode: 'any' }, 'review', 'larger'],
    ['no design file in a project that checks everything', { mode: 'any', surface: none }, 'none', 'no-surface'],
    ['a reviewer put on the card by a person', { assigned: true, surface: none, mode: 'suggest' }, 'review', 'assigned'],
    ['a design label', { labelled: true, surface: small }, 'review', 'label'],
    ['a design label without a design file', { labelled: true, surface: none }, 'review', 'label'],
    ['a card that opted out', { declined: true, assigned: true, labelled: true }, 'none', 'declined'],
    ['a project that switched it off', { mode: 'off', assigned: true, labelled: true }, 'none', 'off'],
    ['an unreadable change', { surface: null }, 'none', 'unreadable'],
    ['an unreadable change of a card with a reviewer', { surface: null, assigned: true }, 'none', 'unreadable'],
  ])('%s', (_, input, action, reason) => { expect(ask(input)).toEqual({ action, reason }); });
});
