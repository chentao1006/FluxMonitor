import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { PHASE_PRODUCTION_SERVER } from 'next/constants';
import nextConfig from '../next.config';
import { runCommandWithSudo } from '../src/lib/exec';

test('sudo receives literal arguments and a single password line on stdin', async t => {
  const password = 'a"$ b\\c\u0060';
  const command = ['/bin/mv', '/tmp/file with spaces', '/tmp/$literal'];
  const stdin = new PassThrough();
  const mock = t.mock.method(childProcess, 'execFile', (
    file: string, args: string[], options: { shell: boolean }, done: (err: null, out: string, errOut: string) => void
  ) => {
    assert.equal(file, '/usr/bin/sudo');
    assert.deepEqual(args, ['-S', '-p', '', '--', ...command]);
    assert.equal(options.shell, false);
    stdin.on('finish', () => done(null, '', ''));
    return { stdin };
  });
  await runCommandWithSudo(command, password);
  assert.equal(stdin.read().toString(), password + '\n');
  await assert.rejects(runCommandWithSudo(command), /SUDO_REQUIRED/);
  await assert.rejects(runCommandWithSudo(command, 'a\nb'), /SUDO_AUTH_FAILED/);
  assert.equal(mock.mock.callCount(), 1);
});

test('production startup rejects missing and placeholder secrets', () => {
  const previous = process.env.JWT_SECRET;
  try {
    delete process.env.JWT_SECRET;
    assert.throws(() => nextConfig(PHASE_PRODUCTION_SERVER), /JWT_SECRET/);
    process.env.JWT_SECRET = 'CHANGE_ME';
    assert.throws(() => nextConfig(PHASE_PRODUCTION_SERVER), /JWT_SECRET/);
    process.env.JWT_SECRET = 'configured-for-test';
    assert.doesNotThrow(() => nextConfig(PHASE_PRODUCTION_SERVER));
  } finally {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
});

test('manual deployment defaults to loopback and validates secrets on every start', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-deploy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = fs.readFileSync('deploy.sh', 'utf8');
  const step = script.slice(script.indexOf('echo "7.'), script.indexOf('chmod +x "$APP_DIR/start.sh"'));
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ jwtSecret: 'CHANGE_ME' }));
  fs.writeFileSync(path.join(dir, 'server.js'), 'console.log(process.env.HOSTNAME)');
  const deploy = () => childProcess.execFileSync('/bin/bash', ['-ec', step], {
    env: { ...process.env, APP_DIR: dir, APP_PORT: '4210' },
  });
  const start = () => childProcess.spawnSync('/bin/bash', [path.join(dir, 'start.sh')], {
    encoding: 'utf8', env: { ...process.env, HOSTNAME: '0.0.0.0' },
  });
  deploy();
  const { jwtSecret } = JSON.parse(fs.readFileSync(config, 'utf8'));
  assert.match(jwtSecret, /^[a-f0-9]{64}$/);
  deploy();
  assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).jwtSecret, jwtSecret);
  assert.equal(start().stdout.trim(), '127.0.0.1');
  fs.writeFileSync(config, JSON.stringify({ jwtSecret, deploy: { allowLAN: true } }));
  assert.equal(start().stdout.trim(), '0.0.0.0');
  fs.writeFileSync(config, '{}');
  assert.equal(start().status, 1);
});
