import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const instance = randomUUID();
let restarting = false;

export async function GET() {
  return NextResponse.json({ instance }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  // Next.js may construct request.url with its internal listening hostname,
  // which differs from the browser origin (localhost, LAN host or tunnel).
  // A custom header requires a CORS preflight; this route never grants CORS.
  if (request.headers.get('x-flux-action') !== 'restart' ||
      request.headers.get('sec-fetch-site') === 'cross-site' ||
      !request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'INVALID_REQUEST' }, { status: 403 });
  }
  if (process.env.FLUX_RESTART_SUPPORTED !== '1') {
    return NextResponse.json({ error: 'RESTART_UNSUPPORTED' }, { status: 409 });
  }
  if (!restarting) {
    restarting = true;
    // Give the response time to reach the browser before the launcher restarts us.
    setTimeout(() => process.exit(75), 1000);
  }
  return NextResponse.json({ success: true, instance }, { status: 202 });
}
