/**
 * The runtime here must be the runtime on the phones (12 December 2026).
 *
 * An over-the-air update reaches an installed app only when its runtime
 * version — the Expo fingerprint of this project — is the one that app was
 * built with. That number is written in the repository, in `ota-runtime.txt`
 * at its root, and this check computes the fingerprint of the code as it is
 * and asks for exactly that number. It replaces the old ban on touching
 * app/package.json, which guarded the wrong files: only the `scripts` block of
 * package.json is an input, while app.json, eas.json, the icons and the native
 * modules' versions in package-lock.json are inputs it never saw.
 *
 * Measured, not assumed (12 December 2026, clean `npm ci`, the same way as
 * the `ota` job): main twice → 6257b64b…, the i18next update → 6257b64b…, a
 * change to package.json `scripts` → 28b97f04…, a permission added in app.json
 * → 985844e3….
 *
 * Needs a clean install (`npm ci`): extra or missing modules in node_modules
 * change the number. CI runs it on every pull request and every push to main.
 * By hand: `node scripts/runtime-on-phones.mjs` after `npm ci` in app/.
 *
 * The day a new APK is built, `ota-runtime.txt` gets its runtime in the SAME
 * pull request as the change that moves it (separately, either half alone is
 * red); the `ota` job then stays red until the first update under the new
 * runtime is published by hand (stand docs/next-build.md).
 *
 * Called DIRECTLY, never through package.json `scripts` (an input itself).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const ANCHOR = join(APP, '..', 'ota-runtime.txt');

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

const want = readFileSync(ANCHOR, 'utf8').split(/\r?\n/)[0].trim();
if (!/^[0-9a-f]{40}$/.test(want)) fail(`ota-runtime.txt does not hold a runtime (40 hex): «${want}»`);

// The runtime is the fingerprint only under this policy.
const policy = JSON.parse(readFileSync(join(APP, 'app.json'), 'utf8')).expo?.runtimeVersion?.policy;
if (policy !== 'fingerprint') fail(`app.json runtimeVersion.policy is «${policy}», not «fingerprint»: this check no longer measures the runtime`);

// WHY THE CRLF (15 October 2026): the installed APK was built from a Windows
// checkout where app/.gitignore has CRLF endings, and the fingerprint hashes
// the file as it is on disk. Computed as the APK was built, then put back.
// A new APK built from an LF checkout: drop this here AND in the `ota` job.
const gi = join(APP, '.gitignore');
const original = readFileSync(gi);
const crlf = original.toString('utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
// Stopped by hand (Ctrl+C) the file goes back too; a killed process cannot.
const restore = () => writeFileSync(gi, original);
const onSignal = () => {
  restore();
  process.exit(130);
};
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);
// The CLI by its own path with this node: no `npx` (on Windows a .cmd that
// execFile cannot start without a shell), no network.
const cli = join(APP, 'node_modules', 'expo-updates', 'bin', 'cli.js');
let out;
try {
  writeFileSync(gi, crlf);
  out = execFileSync(process.execPath, [cli, 'fingerprint:generate', '--platform', 'android'], {
    cwd: APP,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
} finally {
  restore();
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
}

let fp;
try {
  fp = JSON.parse(out);
} catch {
  fail('expo-updates fingerprint:generate did not answer JSON');
}
// A failed autolinking is dropped from the fingerprint silently
// (@expo/fingerprint: catch → []); a number without it says nothing.
const ids = new Set((fp.sources ?? []).map((s) => s.id).filter(Boolean));
for (const id of ['expoAutolinkingConfig:android', 'rncoreAutolinkingConfig:android']) {
  if (!ids.has(id)) fail(`the fingerprint has no «${id}»: the native modules were not read, the number proves nothing`);
}

const here = fp.hash;
console.log(`runtime here:      ${here}`);
console.log(`runtime on phones: ${want} (ota-runtime.txt)`);
if (here !== want) {
  fail(
    'the runtime moved — an update from this code would reach no installed app.\n' +
      '  Something that goes into the Android build changed (package.json `scripts`, app.json, eas.json, icons,\n' +
      '  a native module in package-lock.json). Undo it, or keep it for the next APK (stand docs/next-build.md).',
  );
}
console.log('✓ the runtime is the phones\': updates from this code reach them');
