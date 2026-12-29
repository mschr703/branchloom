import { registerHooks } from 'node:module';

// Check the actual Node entry point in a fresh process. Desktop modules may be
// present on a developer machine, but loading the coordinator must not need them.
let desktopModule;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (/^(?:electron|node-pty)(?:\/|$)/.test(specifier)) {
      desktopModule = specifier;
      throw new Error('Desktop module reached from the coordinator');
    }
    return next(specifier, context);
  },
});
try {
  const runtime = await import('../dist-main/main/coordinator-runtime.js');
  if (typeof runtime.StudioStore !== 'function' || typeof runtime.TeamCoordinatorHttp !== 'function')
    throw new Error('The coordinator entry point is incomplete');
} finally {
  hooks.deregister();
  // An optional require can catch its own error. It still crossed the boundary.
  if (desktopModule) throw new Error('Unexpected coordinator dependency: ' + desktopModule);
}
console.log('Coordinator loaded without desktop dependencies.');
