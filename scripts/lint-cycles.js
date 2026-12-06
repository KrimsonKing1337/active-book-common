import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const oxlintManifestPath = require.resolve('oxlint/package.json');
const oxlintManifest = require(oxlintManifestPath);

const cli = resolve(dirname(oxlintManifestPath), oxlintManifest.bin.oxlint);
const config = fileURLToPath(new URL('../configs/linters/oxlint.jsonc', import.meta.url));

const args = [
  cli,
  '--config', config,
  '--disable-nested-config',
  '--ignore-pattern', '**/*.{js,jsx,mjs,cjs,mts,cts}',
  '--ignore-pattern', '**/d.ts',
  ...process.argv.slice(2),
];

const result = spawnSync(process.execPath, args, { stdio: 'inherit' });

if (result.error) {
  throw result.error;
}

if (result.signal) {
  console.error(`Oxlint terminated by ${result.signal}`);
}

process.exitCode = result.status ?? 1;
