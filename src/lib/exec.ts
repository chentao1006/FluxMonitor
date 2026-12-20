import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import os from 'os';

const execAsyncPipe = promisify(exec);

// Dynamically augment PATH with likely Node.js global bin paths (NVM, etc.)
let dynamicPaths = '';
try {
  const nvmVersionsDir = path.join(os.homedir(), '.nvm', 'versions', 'node');
  if (fs.existsSync(nvmVersionsDir)) {
    const dirs = fs.readdirSync(nvmVersionsDir).filter(d => d.startsWith('v')).sort().reverse();
    dynamicPaths = dirs.map(d => path.join(nvmVersionsDir, d, 'bin')).join(':');
  }

  // Also include bun, fnm, and common others just in case
  const extraPaths = [
    path.join(os.homedir(), '.fnm', 'current', 'bin'),
    path.join(os.homedir(), '.bun', 'bin'),
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ].filter(p => fs.existsSync(p)).join(':');

  if (extraPaths) {
    dynamicPaths = dynamicPaths ? `${dynamicPaths}:${extraPaths}` : extraPaths;
  }
} catch {
  // Ignore
}

const COMMON_PATH = `/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin${dynamicPaths ? ':' + dynamicPaths : ''}`;

export const EXEC_ENV = {
  ...process.env,
  PATH: `${COMMON_PATH}:${process.env.PATH || ''}`
};

export async function execAsync(command: string, options: Record<string, unknown> = {}): Promise<{ stdout: string; stderr: string }> {
  return execAsyncPipe(command, {
    encoding: 'utf8',
    ...options,
    env: { ...EXEC_ENV, ...(options.env || {}) }
  }) as unknown as Promise<{ stdout: string; stderr: string }>;
}

export async function runCommandWithSudo(command: string[], password?: string) {
  if (!password) {
    const error = new Error('SUDO_REQUIRED') as Error & { code?: string };
    error.code = 'SUDO_REQUIRED';
    throw error;
  }

  if (typeof password !== 'string' || /[\r\n\0]/.test(password)) {
    throw new Error('SUDO_AUTH_FAILED');
  }

  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile('/usr/bin/sudo', ['-S', '-p', '', '--', ...command], {
      env: EXEC_ENV, encoding: 'utf8', shell: false,
    }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
    // sudo may close the pipe early when authentication is cached or denied.
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') reject(error);
    }).end(password + '\n');
  });
}

export async function writeFileWithSudo(filePath: string, content: string, password?: string) {
  const tempPath = path.join(os.tmpdir(), `flux_config_${Math.random().toString(36).substring(7)}`);
  await fs.promises.writeFile(tempPath, content, 'utf-8');

  try {
    await runCommandWithSudo(['/bin/mv', tempPath, filePath], password);
  } catch (e: unknown) { const error = e as { code?: string; stderr?: string; message?: string };
    if (fs.existsSync(tempPath)) {
      try { await fs.promises.unlink(tempPath); } catch { }
    }
    throw error;
  }
}
