import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';

/** The app cannot clear away its own test profile when it quits: Chromium holds the caches to the very end, and Git protects its files.
 *  So the app names the folder when it starts, and the script that started it removes the folder once the app has ended. */
export async function removeProfileAfter(child) {
  let start = '';
  child.stdout.on('data', (chunk) => { if (start.length < 10_000) start += chunk; });
  await new Promise((done) => child.once('close', done));
  const profile = /^STUDIO_SMOKE_PROFILE (.+?)\r?$/m.exec(start)?.[1];
  // Only ever the new folder of this one check.
  if (!profile || dirname(profile) !== resolve(tmpdir()) || !basename(profile).startsWith('branchloom-smoke-')) {
    console.warn('This check named no test profile of its own. It may still be in the temporary folder.');
    return;
  }
  // The recursive rmSync of Node 24.11 does nothing under Windows if the path has an umlaut, for example in the user name.
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    .catch((error) => console.warn(`The test profile stays in the temporary folder: ${error.message}`));
}
