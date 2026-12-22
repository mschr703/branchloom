import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, transform } from 'esbuild';
import postcss from 'postcss';

function boardStyles(source) {
  // Share the desktop rules without leaking desktop resets or theme selectors into the site.
  const sheet = postcss.parse(source);
  sheet.walkRules(rule => {
    const selectors = rule.selectors
      .map(s => s.replace(/^:root\[data-theme\]\s*/, ''))
      // Keep the column tint and plain cards on the compact web surface.
      .filter(s => !s.includes('.task-card::before') && !s.includes('.task-card:before'))
      .filter(s => /^\.(?:board|column|card-(?:quick|move)|empty-column|new-card|task-card|team-card-assignee|planner|priority|count-pill|primary-button|secondary-button|icon-button|small|sr-only)(?:[-.: #\[]|$)/.test(s))
      .map(s => /^\.card-(quick|move)|^\.board-(card-)?drag/.test(s) ? s : '.bl-app ' + s);
    if (!selectors.length) rule.remove();
    else rule.selectors = selectors;
  });
  sheet.walkAtRules(rule => {
    if (!['media', 'supports', 'container'].includes(rule.name) || !rule.nodes?.length) rule.remove();
  });
  return sheet.toString();
}

export async function browserBoard(root) {
  const renderer = join(root, '..', 'src', 'renderer');
  const scripts = join(root, 'src', 'scripts');
  const pkg = name => join(root, 'node_modules', name);
  const notices = ['react', 'react-dom', 'scheduler', 'lucide-react', '@primer/octicons']
    .map(name => name + '\n' + readFileSync(join(pkg(name), 'LICENSE'), 'utf8').replaceAll('\r', ''));
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['src/scripts/demo.js'],
    outfile: 'demo.js',
    bundle: true, write: false, metafile: true, minify: true,
    platform: 'browser', target: 'es2022', jsx: 'automatic', legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"', 'window.studio': 'sampleStudio' },
    inject: [join(scripts, 'sample-studio.js')],
    alias: Object.fromEntries(['react', 'react-dom', 'lucide-react'].map(name => [name, pkg(name)])),
    plugins: [{
      name: 'branchloom-browser-boundary',
      setup(api) {
        api.onResolve({ filter: /^\.\.\/board-language$/ }, () => ({ path: join(scripts, 'sample-language.js') }));
        // The desktop review rail reads its open state before a team session exists.
        // The browser demo has no saved review rail or persistent preferences.
        api.onResolve({ filter: /^\.\.\/board-view-preference$/ }, args => {
          if (args.importer === join(renderer, 'components', 'BoardReviews.tsx')) {
            return { path: join(scripts, 'sample-review-preference.js') };
          }
        });
        api.onResolve({ filter: /^(\.\/(CardPanel|TrelloImportPanel|TaskDraftAssistant|QaCoveragePanel|ColumnSettingsSheet|BoardDependencyTrace|BoardSessionDock)|\.\.\/(team-presence-location|board-view-preference))$/ }, args => {
          if (args.importer === join(renderer, 'components', 'BoardView.tsx')) {
            return { path: join(scripts, 'sample-panels.jsx') };
          }
        });
      },
    }],
  });
  for (const name of Object.keys(result.metafile.inputs)) {
    if (!/^(?:src\/scripts\/|node_modules\/(?:react\/|react-dom\/|scheduler\/|lucide-react\/)|\.\.\/src\/(?:renderer|shared)\/)/.test(name)) {
      throw new Error('Review unexpected demo dependency ' + name);
    }
  }
  const code = result.outputFiles.find(file => file.path.endsWith('.js')).text;
  if (/\b(?:window\.studio|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|fetch\()/.test(code)) {
    throw new Error('Unexpected persistence or network capability in browser demo');
  }
  const css = ['styles.css', 'navigation.css'].map(name => readFileSync(join(renderer, name), 'utf8'));
  css.push(result.outputFiles.find(file => file.path.endsWith('.css')).text, readFileSync(join(renderer, 'signals.css'), 'utf8'));
  const scoped = await transform(boardStyles(css.join('\n')), { loader: 'css', minify: true });
  return { js: '/*!\n' + notices.join('\n') + '\n*/\n' + code, css: scoped.code };
}
