/** Portable Windows package. Forge rebuilds native SQLite and PTY modules. */
const { join } = require('node:path');
const { readFile, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');

module.exports = {
  // A local diagnostic package can reuse native binaries already proven to
  // load in Electron. Release builds always rebuild them for Electron's ABI.
  rebuildConfig: process.env.JARVIS_STUDIO_SKIP_NATIVE_REBUILD === '1'
    ? { ignoreModules: ['better-sqlite3', 'node-pty'] }
    : {},
  packagerConfig: {
    name: 'Branchloom',
    icon: join(__dirname, 'assets', 'branchloom'),
    asar: false,
    ignore: [
      // Test and bundler caches can contain transformed sources with absolute local paths.
      /(?:^|[\\/])\.(?:vitest-cache|vite|vite-temp|cache)(?:[\\/]|$)/i,
      /^\/(?:branchloom-cloud\.json|data|\.codex|\.claude|\.kangentic)(?:\/|$)/i,
      /\.(?:secret|bundle|sqlite(?:-wal|-shm)?|pem|p12|key)$|\/team-[^/]+\.bin(?:\.[^/]+\.tmp)?$/i,
      /^\/(?:\.git|\.github|\.githooks|\.venv|coverage|mobile|out|src|tests|website)(?:\/|$)/,
      /^\/(?:AGENTS\.md|vite\.config\.mts|vitest\.config\.mts|tsconfig\..*\.json)$/,
      /^\/(?:\.env(?:\..*)?|.*\.sqlite(?:-wal|-shm)?|.*\.log)$/,
    ],
  },
  makers: [{ name: '@electron-forge/maker-zip' }],
};

// Only the explicit cloud build may pin a service. Write into Forge's staging
// copy so another package never inherits this build's setting from the source.
if (process.env.npm_lifecycle_event === 'package:win:cloud') {
  const origin = process.env.BRANCHLOOM_BUILD_CLOUD_ORIGIN;
  if (!origin || origin.length + '/cloud'.length > 300 || !origin.startsWith('https://') || URL.parse(origin)?.origin !== origin) {
    throw new Error('BRANCHLOOM_BUILD_CLOUD_ORIGIN must be one canonical HTTPS origin without a trailing slash.');
  }
  module.exports.buildIdentifier = 'cloud';
  module.exports.hooks = {
    async packageAfterCopy(_config, buildPath, _version, platform) {
      if (platform !== 'win32') throw new Error('The cloud package requires Windows.');
      const manifestPath = join(buildPath, 'package.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      await writeFile(join(buildPath, 'branchloom-cloud.json'), JSON.stringify(origin) + '\n', { flag: 'wx' });
      manifest.branchloomTeamService = createHash('sha256').update(origin).digest('hex');
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    },
  };
}
