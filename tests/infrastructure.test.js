import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

const execute = promisify(execFile);
const source = new URL('../', import.meta.url);

async function json(path, value) {
  await writeFile(path, JSON.stringify(value));
}

async function fixture(t, policy = {}) {
  const parent = await mkdtemp(join(tmpdir(), 'active book-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const common = join(parent, 'active-book-common');
  await cp(new URL('scripts', source), join(common, 'scripts'), { recursive: true });
  await cp(new URL('presets', source), join(common, 'presets'), { recursive: true });
  const configuration = { repositories: { first: '', second: '' }, ...policy };
  await json(join(common, 'package.json'), { type: 'module', activeBook: configuration });
  for (const name of ['first', 'second']) {
    await mkdir(join(parent, name));
    await json(join(parent, name, 'package.json'), { name, private: true });
  }
  const calls = join(parent, 'calls.jsonl');
  const npm = join(parent, 'npm.cjs');
  await writeFile(npm, `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({args, cwd:process.cwd()})+'\\n');
    if (args[0] === 'pkg') console.log(process.env.WORKSPACES || '{}');
    if (args.includes('fail') || (args[0] === 'install' && process.env.FAIL_INSTALL)) process.exit(7);
  `);
  const env = { ...process.env, npm_execpath: npm };
  const run = (script, args = [], extraEnv = {}) => execute(process.execPath,
    [join(common, 'scripts', `${script}.js`), ...args], { cwd: parent, env: { ...env, ...extraEnv } });
  const recorded = async () => {
    try {
      return (await readFile(calls, 'utf8')).trim().split('\n').map(JSON.parse);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }

      return [];
    }
  };

  return { parent, common, calls, configuration, run, recorded };
}

test('missing policies, absent packages and matching versions cause no npm calls', async (t) => {
  const f = await fixture(t);
  await json(join(f.common, 'package.json'), {
    type: 'module', devDependencies: { tool: '2.0.0' }, activeBook: f.configuration,
  });
  await json(join(f.parent, 'first/package.json'), { devDependencies: { tool: '1.0.0' } });
  await f.run('deps-sync');
  assert.deepEqual(await f.recorded(), []);
  f.configuration.devDependencies = { tool: '1.0.0', absent: '2.0.0' };
  await json(join(f.common, 'package.json'), { type: 'module', activeBook: f.configuration });
  await json(join(f.parent, 'first/package.json'), { devDependencies: { tool: '1.0.0' } });
  await f.run('deps-sync');
  assert.deepEqual(await f.recorded(), []);
});

test('peer/optional-only declarations and policies are completely ignored', async (t) => {
  const f = await fixture(t, {
    dependencies: { host: '2.0.0' }, devDependencies: { extra: '2.0.0' },
    peerDependencies: { legacy: '2.0.0' }, optionalDependencies: { optional: '2.0.0' },
  });
  const path = join(f.parent, 'first/package.json');
  await json(path, {
    peerDependencies: { host: '^1.0.0' }, optionalDependencies: { extra: '^1.0.0' },
    dependencies: { legacy: '1.0.0', optional: '1.0.0' },
  });
  const before = await readFile(path, 'utf8');
  await f.run('deps-sync');
  assert.deepEqual(await f.recorded(), []);
  assert.equal(await readFile(path, 'utf8'), before);
});

test('a peer declaration does not conflict with an existing dev dependency', async (t) => {
  const f = await fixture(t, { devDependencies: { host: '2.0.0' } });
  const path = join(f.parent, 'first/package.json');
  await json(path, { devDependencies: { host: '1.0.0' }, peerDependencies: { host: '^1.0.0' } });
  await f.run('deps-sync', ['--repo=first']);
  assert.deepEqual((await f.recorded()).map(({ args }) => args), [
    ['install', 'host@2.0.0', '--save-dev', '--save-exact', '--no-audit', '--no-fund'],
  ]);
  assert.equal(JSON.parse(await readFile(path)).peerDependencies.host, '^1.0.0');
});

test('prod/dev versions are grouped and workspaces use native npm discovery', async (t) => {
  const f = await fixture(t, {
    dependencies: { runtime: '2.0.0' },
    devDependencies: { tool: '2.0.0', compiler: '2.0.0', absent: '2.0.0', local: '2.0.0' },
  });
  await json(join(f.parent, 'first/package.json'), {
    workspaces: ['packages/*'], dependencies: { runtime: '^1.0.0' },
    devDependencies: { tool: '^1.0.0', compiler: '^1.0.0', local: 'file:../local.tgz' },
    peerDependencies: { host: '^1.0.0' }, optionalDependencies: { extra: '^1.0.0' },
  });
  await f.run('deps-sync', ['--repo=first'], {
    WORKSPACES: JSON.stringify({ workspace: { devDependencies: { tool: '^1.0.0' } } }),
  });
  const calls = await f.recorded();
  assert.deepEqual(calls[0].args, ['pkg', 'get', '--workspaces', '--json']);
  const installs = calls.filter((call) => call.args[0] === 'install');
  assert.equal(installs.length, 3);
  assert.ok(installs.some(({ args }) => args.includes('--save-dev') && args.includes('tool@2.0.0') && args.includes('compiler@2.0.0')));
  assert.ok(installs.some(({ args }) => args.includes('--save-prod') && args.includes('runtime@2.0.0')));
  assert.ok(calls.every(({ args }) => args[0] === 'install' || (args[0] === 'pkg' && args[1] === 'get')));
  assert.ok(installs.every(({ args }) => args.includes('--save-exact')
    && !args.includes('--save-peer') && !args.includes('--save-optional')));
  assert.ok(installs.some(({ args }) => args.includes('--workspace') && args.includes('workspace')));
  assert.ok(installs.every(({ args }) => !args.some((arg) => arg.startsWith('absent@') || arg.startsWith('local@'))));
});

test('dual declarations report configuration errors; duplicate policies fail before installation', async (t) => {
  const f = await fixture(t, { dependencies: { host: '1.0.0' } });
  await json(join(f.parent, 'first/package.json'), {
    dependencies: { host: '1.0.0' }, devDependencies: { host: '1.0.0' },
  });
  await assert.rejects(f.run('deps-sync'), /actual dependencies, devDependencies/);
  f.configuration.devDependencies = { host: '1.0.0' };
  await json(join(f.common, 'package.json'), { type: 'module', activeBook: f.configuration });
  await assert.rejects(f.run('deps-sync'), /multiple dependency sections: host/);
  assert.deepEqual(await f.recorded(), []);
});

test('category errors collect across roots/workspaces while valid version updates continue', async (t) => {
  const f = await fixture(t, { devDependencies: { wrong: '2.0.0', dual: '2.0.0', good: '2.0.0' } });
  const first = join(f.parent, 'first/package.json');
  await json(first, {
    workspaces: ['packages/*'], dependencies: { wrong: '1.0.0', dual: '1.0.0' },
    devDependencies: { dual: '1.0.0', good: '1.0.0' },
  });
  const before = await readFile(first, 'utf8');
  await json(join(f.parent, 'second/package.json'), { devDependencies: { good: '1.0.0' } });
  await assert.rejects(f.run('deps-sync', [], {
    WORKSPACES: JSON.stringify({ workspace: {
      dependencies: { wrong: '1.0.0' }, devDependencies: { good: '1.0.0' },
    } }),
  }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /expected devDependencies/);
    assert.match(error.stderr, /actual dependencies, devDependencies/);
    assert.match(error.stderr, /first\/workspace.*wrong: expected devDependencies, actual dependencies/);
    assert.match(error.stdout, /Finished with 3 configuration error/);

    return true;
  });
  const installs = (await f.recorded()).filter(({ args }) => args[0] === 'install');
  assert.equal(installs.length, 3);
  assert.ok(installs.every(({ args }) => args.includes('good@2.0.0')
    && !args.some((arg) => /^(wrong|dual)@/.test(arg))));
  assert.equal(installs.at(-1).cwd, join(f.parent, 'second'));
  assert.equal(await readFile(first, 'utf8'), before);
});

test('test repositories are excluded from synchronization and all common check groups', async (t) => {
  const manifest = JSON.parse(await readFile(new URL('package.json', source)));
  assert.deepEqual(Object.keys(manifest.activeBook.repositories), [
    'active-book-types', 'active-book-core', 'active-book-editor',
  ]);
  const f = await fixture(t);
  for (const name of ['active-book-custom-test', 'active-book-custom-test-book']) {
    for (const [script, args] of [['deps-sync', []], ['check', ['check']]]) {
      await assert.rejects(execute(process.execPath, [fileURLToPath(new URL(`scripts/${script}.js`, source)),
        ...args, `--repo=${name}`], { env: { ...process.env, npm_execpath: join(f.parent, 'npm.cjs') } }),
      /Unknown repository/);
    }
  }
  assert.deepEqual(await f.recorded(), []);
});

test('npm install failure stops dependency synchronization before the next repository', async (t) => {
  const f = await fixture(t, { devDependencies: { tool: '2.0.0' } });
  for (const name of ['first', 'second']) {
    await json(join(f.parent, name, 'package.json'), { devDependencies: { tool: '1.0.0' } });
  }
  await assert.rejects(f.run('deps-sync', [], { FAIL_INSTALL: '1' }), { code: 1 });
  assert.equal((await f.recorded()).length, 1);
});

test('check groups select only their scripts; missing scripts skip; errors do not stop later checks/repos', async (t) => {
  const checks = {
    typecheck: ['types'], lint: { ts: ['ts'], css: ['css'] },
    test: { unit: ['unit'], component: ['component'], browser: ['browser'] },
  };
  const f = await fixture(t, { checks });
  const scripts = Object.fromEntries(['types', 'ts', 'css', 'unit', 'component', 'browser'].map((name) => [name, 'test']));
  await json(join(f.parent, 'first/package.json'), { scripts });
  for (const [group, expected] of Object.entries({
    check: ['types', 'ts', 'css', 'unit', 'component', 'browser'], typecheck: ['types'],
    lint: ['ts', 'css'], 'lint:ts': ['ts'], 'lint:css': ['css'], test: ['unit', 'component', 'browser'],
    'test:unit': ['unit'], 'test:component': ['component'], 'test:browser': ['browser'],
  })) {
    await rm(f.calls, { force: true });
    await f.run('check', [group, '--repo=first']);
    assert.deepEqual((await f.recorded()).map(({ args }) => args[1]), expected, group);
  }
  f.configuration.checks = { lint: ['fail', 'css', 'missing'] };
  await json(join(f.common, 'package.json'), { type: 'module', activeBook: f.configuration });
  for (const name of ['first', 'second']) {
    await json(join(f.parent, name, 'package.json'), { scripts: { fail: 'fail', css: 'pass' } });
  }
  await rm(f.calls);
  await assert.rejects(f.run('check', ['lint', '--repo=second,first']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /SKIP missing scripts: missing/);
    assert.match(error.stderr, /Failed checks/);

    return true;
  });
  const calls = await f.recorded();
  assert.equal(calls.length, 4);
  assert.equal(calls[0].cwd, join(f.parent, 'first'));
  assert.equal(calls[3].args[1], 'css');
});

test('bad repo paths and unknown groups are errors; checks continue for available repositories', async (t) => {
  const f = await fixture(t, { checks: { lint: ['lint'] } });
  await rm(join(f.parent, 'first'), { recursive: true });
  await json(join(f.parent, 'second/package.json'), { scripts: { lint: 'pass' } });
  await assert.rejects(f.run('check', ['lint']), { code: 1 });
  assert.equal((await f.recorded()).length, 1);
  await assert.rejects(f.run('check', ['unknown']), /Unknown check group/);
  await assert.rejects(f.run('deps-sync', ['--repo=unknown']), /Unknown repository/);
});

test('lint runs Oxlint before ESLint and Stylelint, continuing after diagnostics', async (t) => {
  const manifest = JSON.parse(await readFile(new URL('package.json', source)));
  const checks = { lint: manifest.activeBook.checks.lint };
  const f = await fixture(t, { checks });
  const directory = join(f.parent, 'first');
  const scope = join(directory, 'node_modules', '@active-book');
  await mkdir(scope, { recursive: true });
  await symlink(fileURLToPath(source), join(scope, 'common'), 'junction');
  await mkdir(join(directory, 'src'));
  await writeFile(join(directory, 'src', 'a.ts'), "import './b';");
  await writeFile(join(directory, 'src', 'b.ts'), "import './a';");
  await json(join(directory, 'package.json'), {
    scripts: {
      'lint:cycles': 'node ./node_modules/@active-book/common/scripts/lint-cycles.js src',
      'lint:ts:check': 'node -e "console.log(\'ESLint ran\'); process.exitCode = 2"',
      'lint:css:check': 'node -e "console.log(\'Stylelint ran\')"',
    },
  });
  await assert.rejects(f.run('check', ['lint', '--repo=first'], { npm_execpath: process.env.npm_execpath }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /import\(no-cycle\)[\s\S]*ESLint ran[\s\S]*Stylelint ran/u);
    assert.match(error.stderr, /Failed checks/u);
    assert.match(error.stdout, /'lint:cycles'\s+│\s+1\s+│/u);
    assert.match(error.stdout, /'lint:ts:check'\s+│\s+2\s+│/u);

    return true;
  });
});

test('local lint uses the invoking copy even when Common registers another copy', async (t) => {
  const manifest = JSON.parse(await readFile(new URL('package.json', source)));
  const checks = { lint: manifest.activeBook.checks.lint };
  const f = await fixture(t, { checks });
  const registered = join(f.parent, 'first');
  const current = join(f.parent, 'other checkout');
  const scope = join(current, 'node_modules', '@active-book');
  const name = 'same-editor-package';
  await mkdir(scope, { recursive: true });
  await symlink(f.common, join(scope, 'common'), 'junction');
  await json(join(f.common, 'package.json'), {
    type: 'module',
    scripts: { lint: 'node scripts/check.js lint' },
    activeBook: f.configuration,
  });
  await json(join(registered, 'package.json'), {
    name,
    scripts: { 'lint:cycles': 'node -e "console.log(\'Registered copy\')"' },
  });
  await json(join(current, 'package.json'), {
    name,
    scripts: {
      check: 'node ./node_modules/@active-book/common/scripts/check.js lint --local',
      'lint:cycles': 'node -e "console.log(\'Current Oxlint\'); process.exitCode = 1"',
      'lint:ts:check': 'node -e "console.log(\'Current ESLint\')"',
      'lint:css:check': 'node -e "console.log(\'Current Stylelint\')"',
    },
  });

  const npm = process.env.npm_execpath;
  const central = await execute(process.execPath, [
    npm,
    '--prefix',
    f.common,
    'run',
    'lint',
    '--',
    '--repo=first',
  ], { cwd: current });
  assert.match(central.stdout, /Registered copy/u);
  assert.doesNotMatch(central.stdout, /Current Oxlint/u);

  await assert.rejects(execute(process.execPath, [npm, 'run', 'check'], { cwd: current }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /Current Oxlint[\s\S]*Current ESLint[\s\S]*Current Stylelint/u);
    assert.doesNotMatch(error.stdout, /Registered copy/u);
    assert.match(error.stderr, /Failed checks/u);

    return true;
  });
  await assert.rejects(f.run('check', [
    'lint',
    '--local',
    '--repo=first',
  ]), /Use either --local or --repo/u);
});

test('init:repo copies minimal presets, preserves existing files and supports explicit force', async (t) => {
  const f = await fixture(t);
  await f.run('init-repo', ['--repo=new-project']);
  const agents = join(f.parent, 'new-project/AGENTS.md');
  assert.match(await readFile(agents, 'utf8'), /active-book-common\/AGENTS.md/);
  await writeFile(agents, 'local rules');
  await f.run('init-repo', ['--repo=new-project']);
  assert.equal(await readFile(agents, 'utf8'), 'local rules');
  await f.run('init-repo', ['--repo=new-project', '--force']);
  assert.notEqual(await readFile(agents, 'utf8'), 'local rules');
});

test('real npm updates versions/locks and workspaces without moving a conflicting dependency', async (t) => {
  const f = await fixture(t, {
    dependencies: { runtime: '1.1.0' }, devDependencies: { tool: '1.1.0', host: '1.1.0', extra: '1.1.0' },
  });
  const archives = new Map();
  const npm = process.env.npm_execpath;
  for (const name of ['runtime', 'tool', 'host', 'extra']) {
    const directory = join(f.parent, name);
    await mkdir(directory);
    await json(join(directory, 'package.json'), { name, version: '1.1.0' });
    await execute(process.execPath, [npm, 'pack', '--ignore-scripts'], { cwd: directory });
    archives.set(name, await readFile(join(directory, `${name}-1.1.0.tgz`)));
  }
  const server = createServer((request, response) => {
    const name = request.url.slice(1).split('/')[0];
    if (request.url.endsWith('.tgz')) {
      response.end(archives.get(name));
      return;
    }
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ name, 'dist-tags': { latest: '1.1.0' }, versions: {
      '1.1.0': { name, version: '1.1.0', dist: { tarball: `http://127.0.0.1:${server.address().port}/${name}/${name}.tgz` } },
    } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await mkdir(join(f.parent, 'first/packages/a'), { recursive: true });
  await json(join(f.parent, 'first/package.json'), {
    name: 'first', private: true, workspaces: ['packages/*'],
    dependencies: { runtime: '^1.0.0', tool: '^1.0.0' }, devDependencies: { host: '^1.0.0' },
    peerDependencies: { host: '^1.0.0' }, optionalDependencies: { extra: '^1.0.0' },
  });
  await json(join(f.parent, 'first/packages/a/package.json'), {
    name: 'workspace-a', version: '1.0.0', devDependencies: { tool: '^1.0.0' },
  });
  await assert.rejects(f.run('deps-sync', ['--repo=first'], {
    npm_execpath: npm, npm_config_cache: join(f.parent, 'cache'),
    npm_config_registry: `http://127.0.0.1:${server.address().port}`,
  }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /tool: expected devDependencies, actual dependencies/);
    assert.match(error.stdout, /Finished with 1 configuration error/);

    return true;
  });
  const manifest = JSON.parse(await readFile(join(f.parent, 'first/package.json'), 'utf8'));
  assert.equal(manifest.dependencies.runtime, '1.1.0');
  assert.equal(manifest.dependencies.tool, '^1.0.0');
  assert.equal(manifest.devDependencies?.tool, undefined);
  assert.equal(manifest.devDependencies.host, '1.1.0');
  assert.equal(manifest.peerDependencies.host, '^1.0.0');
  assert.equal(manifest.optionalDependencies.extra, '^1.0.0');
  assert.equal(manifest.devDependencies.extra, undefined);
  const lock = JSON.parse(await readFile(join(f.parent, 'first/package-lock.json'), 'utf8'));
  assert.equal(lock.packages['packages/a'].devDependencies.tool, '1.1.0');
});
