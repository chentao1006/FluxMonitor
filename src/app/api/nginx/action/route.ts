import { NextResponse } from 'next/server';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EXEC_ENV, execAsync, runCommandWithSudo } from '@/lib/exec';

export async function POST(request: Request) {
  try {
    const { action, password } = await request.json();

    // Find Nginx binary path dynamically
    let NGINX_BIN = 'nginx';
    try {
      const { stdout } = await execAsync('which nginx');
      if (stdout.trim()) {
        NGINX_BIN = stdout.trim();
      }
    } catch {
      // If `which nginx` fails, default to 'nginx' in PATH
    }

    const executeNginxCmd = async (...args: string[]) => {
      try {
        if (password) {
          return await runCommandWithSudo([NGINX_BIN, ...args], password);
        }
        return await promisify(execFile)(NGINX_BIN, args, { env: EXEC_ENV });
      } catch (err: unknown) {
        const error = err as Error;
        const msg = error.message || '';

        // If we tried with a password and it failed with incorrect password, throw specific error
        if (password && (msg.includes('incorrect password') || msg.includes('Sorry, try again'))) {
          throw new Error('SUDO_AUTH_FAILED');
        }

        if (
          !password && (
            msg.includes('Permission denied') ||
            msg.includes('permission denied') ||
            msg.includes('Operation not permitted') ||
            (msg.includes('bind() to') && msg.includes('failed'))
          )
        ) {
          // Tell the frontend we need a sudo password instead of spawning a GUI prompt 
          // (which would hang or fail if accessed remotely)
          throw new Error('REQUIRES_SUDO_PASSWORD');
        }
        throw error;
      }
    };

    if (action === 'status') {
      try {
        const { stdout } = await execAsync('pgrep nginx');
        const pids = stdout.trim().split('\n');
        return NextResponse.json({ success: true, running: pids.length > 0, pids, binPath: NGINX_BIN });
      } catch {
        return NextResponse.json({ success: true, running: false, pids: [], binPath: NGINX_BIN });
      }
    }

    if (action === 'start') {
      await executeNginxCmd();
      return NextResponse.json({ success: true });
    }

    if (action === 'stop') {
      await executeNginxCmd('-s', 'stop');
      return NextResponse.json({ success: true });
    }

    if (action === 'reload') {
      await executeNginxCmd('-s', 'reload');
      return NextResponse.json({ success: true });
    }

    if (action === 'restart') {
      try {
        await executeNginxCmd('-s', 'stop');
      } catch {
        // Ignore error if it was already stopped
      }
      await executeNginxCmd();
      return NextResponse.json({ success: true });
    }

    if (action === 'test') {
      try {
        const { stdout, stderr } = await executeNginxCmd('-t');
        return NextResponse.json({ success: true, details: stdout || stderr });
      } catch (e: unknown) { const err = e as { code?: string; stderr?: string; message?: string };
        const errorMsg = err instanceof Error ? err.message : String(err);
        if (errorMsg === 'REQUIRES_SUDO_PASSWORD' || errorMsg === 'SUDO_AUTH_FAILED') {
          throw err;
        }
        const error = err as { stderr?: string; stdout?: string; message: string };
        return NextResponse.json({ 
          success: false, 
          error: 'NGINX_TEST_FAILED',
          details: error.stderr || error.stdout || error.message 
        });
      }
    }

    if (action === 'logs') {
      try {
        // Try multiple common paths for nginx error log
        const logPaths = [
          '/var/log/nginx/error.log',
          '/opt/homebrew/var/log/nginx/error.log',
          '/usr/local/var/log/nginx/error.log'
        ];
        
        let logs = '';
        for (const path of logPaths) {
          try {
            const { stdout } = await executeNginxCmd(`tail -n 100 ${path}`);
            logs = stdout;
            if (logs) break;
          } catch {
            continue;
          }
        }
        
        return NextResponse.json({ success: true, logs: logs || '' });
      } catch (e: unknown) { const err = e as { code?: string; stderr?: string; message?: string };
        const errorMsg = err instanceof Error ? err.message : String(err);
        if (errorMsg === 'REQUIRES_SUDO_PASSWORD' || errorMsg === 'SUDO_AUTH_FAILED') {
          throw err;
        }
        const error = err as Error;
        return NextResponse.json({ success: false, error: 'logReadError', details: error.message });
      }
    }

    return NextResponse.json({ error: 'INVALID_ACTION' }, { status: 400 });
  } catch (error: unknown) {
    const err = error as Error;

    if (err.message === 'REQUIRES_SUDO_PASSWORD') {
      return NextResponse.json({ success: false, requiresPassword: true });
    }

    if (err.message.includes('SUDO_AUTH_FAILED')) {
      return NextResponse.json({ success: false, error: 'SUDO_AUTH_FAILED' }, { status: 403 });
    }

    return NextResponse.json({
      error: 'NGINX_ACTION_FAILED',
      details: err?.message || 'UNKNOWN_ERROR'
    }, { status: 500 });
  }
}
