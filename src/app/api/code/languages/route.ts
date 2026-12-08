import { NextRequest, NextResponse } from 'next/server';
import { getExecutionProvider, getSupportedLanguages, resolveExecutionProviderId } from '@/lib/execution';
import { getStudentSession, verifySessionToken } from '@/lib/session';
import { validateStudentAccountAndSession } from '@/lib/turso';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const studentSession = await getStudentSession(req);
    let isAdmin = false;

    if (!studentSession) {
      let adminToken = req.cookies.get('jit_admin_session')?.value;
      if (!adminToken) {
        const authHeader = req.headers.get('authorization');
        if (authHeader && authHeader.startsWith('Bearer ')) {
          adminToken = authHeader.substring(7).trim();
        }
      }
      if (adminToken) {
        const adminPayload = await verifySessionToken(adminToken);
        if (adminPayload && adminPayload.role === 'admin') {
          isAdmin = true;
        }
      }
    } else {
      const validation = await validateStudentAccountAndSession(
        studentSession.id,
        studentSession.session_version
      );
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, error: validation.message },
          { status: validation.code || 401 }
        );
      }
    }

    if (!studentSession && !isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const providerId = resolveExecutionProviderId();
    const provider = getExecutionProvider();

    if (providerId === 'disabled' || !provider.isConfigured()) {
      return NextResponse.json({
        success: true,
        provider: providerId,
        configured: false,
        available: false,
        languages: [],
      });
    }

    const forceRefresh = isAdmin && new URL(req.url).searchParams.get('refresh') === 'true';
    const languages = await getSupportedLanguages({ forceRefresh });

    return NextResponse.json({
      success: true,
      provider: providerId,
      configured: true,
      available: languages.length > 0,
      languages,
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        provider: resolveExecutionProviderId(),
        configured: true,
        available: false,
        isExecutionServiceError: true,
        languages: [],
        error: 'Code execution service is temporarily unavailable.',
      },
      { status: 503 }
    );
  }
}
