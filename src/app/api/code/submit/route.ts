import { NextRequest, NextResponse } from 'next/server';
import {
  checkExecutionRateLimit,
  MAX_SOURCE_CODE_BYTES,
  normalizeMemoryLimitKb,
  resolveRequestedLanguage,
  submitAssessment,
} from '@/lib/execution';
import {
  buildServiceUnavailableResponse,
  checkRecentIdenticalSubmission,
  createExecutionJob,
  finalizeSubmitResult,
  markExecutionJobFailed,
  updateExecutionJobTokens,
} from '@/lib/execution/jobs';
import { getStudentSession } from '@/lib/session';
import { getTursoClient, verifyQuestionForStudentAttempt } from '@/lib/turso';
import type { TestCase } from '@/types';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  let activeJobId: string | null = null;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const { questionId, code, attemptId, languageId, language } = body;

    // Identity comes only from the signed session cookie
    const session = await getStudentSession(req);
    if (!session) {
      return NextResponse.json({ error: 'Authentication required. Please log in.' }, { status: 401 });
    }
    const studentId = session.id;

    if (
      !questionId ||
      typeof questionId !== 'string' ||
      typeof code !== 'string' ||
      !attemptId ||
      typeof attemptId !== 'string' ||
      attemptId === 'general'
    ) {
      return NextResponse.json({ error: 'Question, attempt and code are required' }, { status: 400 });
    }

    if (Buffer.byteLength(code, 'utf8') > MAX_SOURCE_CODE_BYTES) {
      return NextResponse.json(
        { error: `Source code exceeds maximum allowed size (${MAX_SOURCE_CODE_BYTES / 1024} KB).` },
        { status: 413 }
      );
    }

    const rate = checkExecutionRateLimit(`submit:${studentId}`, 12, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many submission requests. Please wait a moment before submitting again.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    // Validate account, question ownership/year, attempt ownership, status, and deadline
    const verification = await verifyQuestionForStudentAttempt(
      studentId,
      questionId,
      attemptId,
      session.session_version
    );
    if (!verification.valid) {
      return NextResponse.json(
        {
          error: verification.error || 'Submission rejected.',
          message: verification.error || 'Submission rejected.',
        },
        { status: verification.code || 401 }
      );
    }

    // Resolve and verify selected programming language
    const langRes = await resolveRequestedLanguage(languageId, language);
    if (!langRes.ok) {
      if (langRes.reason === 'invalid') {
        return NextResponse.json({ error: langRes.error }, { status: 400 });
      }
      const unavail = buildServiceUnavailableResponse(langRes.error);
      return NextResponse.json(unavail.payload, { status: unavail.statusCode });
    }
    const resolvedLang = langRes.language;

    // Everything affecting evaluation & grading comes strictly from Turso
    let allTestCases: TestCase[] = [];
    let timeLimitMs = 2000;
    let memoryLimitKb = 131072;
    let questionMarks = 25;
    let targetTestId = '';
    let attemptNumber = 1;

    try {
      const client = getTursoClient();
      const qRes = await client.execute({
        sql: 'SELECT test_cases, time_limit, memory_limit, marks FROM questions WHERE id = ? LIMIT 1',
        args: [questionId],
      });
      if (qRes.rows.length > 0) {
        const row = qRes.rows[0] as Record<string, unknown>;
        allTestCases = row.test_cases ? JSON.parse(String(row.test_cases)) : [];
        timeLimitMs = Math.min(10000, Math.max(500, Number(row.time_limit || 2000)));
        memoryLimitKb = normalizeMemoryLimitKb(row.memory_limit, 131072);
        questionMarks = Number(row.marks || 25);
      }

      const aRes = await client.execute({
        sql: 'SELECT test_id FROM test_attempts WHERE id = ? AND student_id = ? LIMIT 1',
        args: [attemptId, studentId],
      });
      if (aRes.rows.length > 0) {
        targetTestId = String(aRes.rows[0].test_id);
      }

      const cRes = await client.execute({
        sql: 'SELECT COUNT(*) AS n FROM submissions WHERE student_id = ? AND question_id = ? AND attempt_id = ?',
        args: [studentId, questionId, attemptId],
      });
      attemptNumber = Number(cRes.rows[0]?.n || 0) + 1;
    } catch (err) {
      console.warn('Turso question lookup notice:', err);
    }

    if (allTestCases.length === 0) {
      return NextResponse.json(
        { error: 'No test cases found for the specified question in database' },
        { status: 404 }
      );
    }

    // Persistent duplicate-submission protection (recent identical code)
    const isRecentDuplicate = await checkRecentIdenticalSubmission(
      studentId,
      attemptId,
      questionId,
      code,
      resolvedLang.key,
      5
    );
    if (isRecentDuplicate) {
      return NextResponse.json(
        {
          success: false,
          duplicateSubmission: true,
          error: 'Duplicate submission ignored. Your identical submission was just evaluated.',
        },
        { status: 409 }
      );
    }

    // Persistent active-submit lock across all Vercel serverless instances
    const jobCreated = await createExecutionJob({
      mode: 'submit',
      studentId,
      attemptId,
      testId: targetTestId || attemptId,
      questionId,
      languageId: resolvedLang.id,
      languageKey: resolvedLang.key,
      sourceCode: code,
      timeLimitMs,
      memoryLimitKb,
      questionMarks,
      attemptNumber,
      provider: langRes.providerId,
      judge0Tokens: [],
      caseMeta: allTestCases,
    });

    if (!jobCreated.ok) {
      return NextResponse.json(
        {
          success: false,
          duplicateInProgress: true,
          jobId: jobCreated.existingJobId,
          error: 'A submission for this question is already being evaluated. Please wait for it to finish.',
        },
        { status: 409 }
      );
    }

    activeJobId = jobCreated.jobId;

    // Evaluate ALL test cases (public + hidden) on the server
    const batchRes = await submitAssessment({
      sourceCode: code,
      languageId: resolvedLang.id,
      cases: allTestCases.map((tc) => ({
        id: tc.id,
        stdin: tc.input || '',
        isHidden: Boolean(tc.is_hidden),
      })),
      timeLimitMs,
      memoryLimitKb,
    });

    if (batchRes.pending && batchRes.tokens.length > 0) {
      await updateExecutionJobTokens(activeJobId, batchRes.tokens);
      return NextResponse.json(
        {
          success: true,
          pending: true,
          jobId: activeJobId,
          status: 'PENDING',
          language: resolvedLang.key,
          languageId: resolvedLang.id,
        },
        { status: 202 }
      );
    }

    const finalized = await finalizeSubmitResult({
      jobId: activeJobId,
      studentId,
      attemptId,
      testId: targetTestId || attemptId,
      questionId,
      sourceCode: code,
      languageId: resolvedLang.id,
      languageKey: resolvedLang.key,
      timeLimitMs,
      questionMarks,
      attemptNumber,
      allTestCases,
      execResults: batchRes.results,
    });

    return NextResponse.json(finalized.payload, { status: finalized.statusCode });
  } catch (error) {
    console.error('Submit code error:', error);
    if (activeJobId) {
      await markExecutionJobFailed(activeJobId, 'Server error during submission evaluation.').catch(() => {});
    }
    return NextResponse.json(
      { error: 'Server error during submission evaluation' },
      { status: 500 }
    );
  }
}
