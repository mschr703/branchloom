import { registerHooks } from 'node:module';
import * as plist from 'plist';

// The patched plist releases have named exports. Electron Packager, Universal
// and OS X Sign still import the old default at startup, even on Windows.
// Keep the adapter local to Forge and leave other imports and require() alone.
export default plist;
export * from 'plist';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'plist' && context.conditions.includes('import') &&
        context.parentURL?.includes('/node_modules/@electron/')) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
