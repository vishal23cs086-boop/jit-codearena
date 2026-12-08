import { NextRequest, NextResponse } from 'next/server';
import { MAX_SOURCE_CODE_BYTES } from '@/lib/execution';
import { getStudentSession } from '@/lib/session';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const { attemptId, questionId, code, languageId, languageKey, codeByLanguage } = body;

    // Identity comes only from the signed session cookie
    const session = await getStudentSession(req);
    if (!session) {
      return NextResponse.json({ error: 'Authentication required. Please log in.' }, { status: 401 });
    }
    const studentId = session.id;

    if (!attemptId || !questionId || typeof code !== 'string') {
      return NextResponse.json({ error: 'Missing attempt or question parameters' }, { status: 400 });
    }

    if (Buffer.byteLength(code, 'utf8') > MAX_SOURCE_CODE_BYTES) {
      return NextResponse.json({ error: 'Source code exceeds maximum allowed size.' }, { status: 413 });
    }

    const { verifyQuestionForStudentAttempt, getTursoClient } = await import('@/lib/turso');

    const verification = await verifyQuestionForStudentAttempt(
      studentId,
      questionId,
      attemptId,
      session.session_version
    );
    if (!verification.valid) {
      return NextResponse.json(
        {
          error: verification.error || 'Auto save rejected.',
          message: verification.error || 'Auto save rejected.',
        },
        { status: verification.code || 401 }
      );
    }

    const savedAt = new Date().toISOString();

    // Persist active code + per-language code map into Turso test_attempts.answers JSON
    try {
      const client = getTursoClient();
      const aRes = await client.execute({
        sql: 'SELECT answers FROM test_attempts WHERE id = ? AND student_id = ? LIMIT 1',
        args: [attemptId, studentId],
      });
      if (aRes.rows.length > 0) {
        let answers: Record<string, unknown> = {};
        try {
          answers = aRes.rows[0].answers ? JSON.parse(String(aRes.rows[0].answers)) : {};
        } catch {}

        const rawPrev = answers[questionId];
        const prevEntry =
          rawPrev && typeof rawPrev === 'object' && !Array.isArray(rawPrev)
            ? (rawPrev as Record<string, unknown>)
            : {};

        const mergedByLanguage: Record<string, string> = {};
        if (prevEntry.code_by_language && typeof prevEntry.code_by_language === 'object') {
          for (const [k, v] of Object.entries(prevEntry.code_by_language as Record<string, unknown>)) {
            if (typeof v === 'string') mergedByLanguage[k] = v;
          }
        }
        if (codeByLanguage && typeof codeByLanguage === 'object') {
          for (const [k, v] of Object.entries(codeByLanguage as Record<string, unknown>)) {
            if (typeof v === 'string' && Buffer.byteLength(v, 'utf8') <= MAX_SOURCE_CODE_BYTES) {
              mergedByLanguage[k] = v;
            }
          }
        }
        const cleanLangKey = typeof languageKey === 'string' ? languageKey.trim() : '';
        if (cleanLangKey) {
          mergedByLanguage[cleanLangKey] = code;
        }

        const parsedLangId =
          typeof languageId === 'number' && Number.isInteger(languageId)
            ? languageId
            : typeof prevEntry.language_id === 'number'
            ? prevEntry.language_id
            : null;

        answers[questionId] = {
          code,
          language_id: parsedLangId,
          language_key: cleanLangKey || (typeof prevEntry.language_key === 'string' ? prevEntry.language_key : null),
          code_by_language: mergedByLanguage,
          last_saved_at: savedAt,
        };

        await client.execute({
          sql: 'UPDATE test_attempts SET answers = ? WHERE id = ? AND student_id = ?',
          args: [JSON.stringify(answers), attemptId, studentId],
        });
      }
    } catch (saveErr) {
      console.warn('Notice saving code in Turso:', saveErr);
    }

    return NextResponse.json({
      success: true,
      lastSavedAt: savedAt,
      message: 'Code auto-saved successfully to assessment server',
    });
  } catch (error) {
    console.error('Auto save error:', error);
    return NextResponse.json({ error: 'Failed to auto save code' }, { status: 500 });
  }
}
