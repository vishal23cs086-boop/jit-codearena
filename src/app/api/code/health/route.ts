import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { checkExecutionHealth } from '@/lib/execution';
import { verifySessionToken } from '@/lib/session';

export const dynamic = 'force-dynamic';

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function isAuthorizedHealthCaller(req: NextRequest): Promise<{ authorized: boolean; status: number }> {
  // Option 1: Internal health token header (must be explicitly configured >= 16 chars)
  const internalExpected = (process.env.INTERNAL_HEALTH_TOKEN || '').trim().replace(/^["']|["']$/g, '');
  const internalGiven = (req.headers.get('x-internal-health-key') || '').trim();
  if (internalExpected.length >= 16 && internalGiven.length > 0 && safeEqual(internalGiven, internalExpected)) {
    return { authorized: true, status: 200 };
  }

  // Option 2: Admin session cookie or Bearer token
  let token = req.cookies.get('jit_admin_session')?.value;
  if (!token) {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    }
  }

  if (!token) {
    return { authorized: false, status: 401 };
  }

  const payload = await verifySessionToken(token);
  if (!payload || payload.role !== 'admin') {
    return { authorized: false, status: 403 };
  }

  return { authorized: true, status: 200 };
}

export async function GET(req: NextRequest) {
  const auth = await isAuthorizedHealthCaller(req);
  if (!auth.authorized) {
    return NextResponse.json(
      {
        ok: false,
        error: auth.status === 401 ? 'Unauthorized: Admin or internal access required.' : 'Forbidden.',
      },
      { status: auth.status }
    );
  }

  const health = await checkExecutionHealth();

  // Never expose tunnel URLs, server IPs, API keys, or Cloudflare credentials
  return NextResponse.json(
    {
      ok: health.ok,
      provider: health.provider,
      configured: health.configured,
      reachable: health.reachable,
      latencyMs: health.latencyMs,
      languageCount: health.languageCount,
      version: typeof health.details?.version === 'string' ? health.details.version : null,
      error: health.error || null,
    },
    { status: health.ok ? 200 : 503 }
  );
}
