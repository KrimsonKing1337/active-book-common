import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const common = fileURLToPath(new URL('../../', import.meta.url));

export const lintCyclesCommand = [
  'oxlint --disable-nested-config',
  '--ignore-pattern "**/*.{js,jsx,mjs,cjs,mts,cts}"',
  '--ignore-pattern "**/d.ts"',
].join(' ');

export const installOxlintFixture = async (directory) => {
  const packagePath = join(common, 'node_modules', 'oxlint');
  // npm creates the consumer's local CLI shim for the installed test dependency.
  await execute(process.execPath, [
    process.env.npm_execpath,
    'install',
    '--offline',
    '--no-save',
    '--no-audit',
    '--no-fund',
    '--ignore-scripts',
    packagePath,
  ], { cwd: directory });

  const scope = join(directory, 'node_modules', '@active-book');
  await mkdir(scope, { recursive: true });
  await symlink(common, join(scope, 'common'), 'junction');

  const config = { extends: ['./node_modules/@active-book/common/configs/linters/oxlint.jsonc'] };
  await writeFile(join(directory, '.oxlintrc.json'), JSON.stringify(config));
};
