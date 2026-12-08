import { NextRequest, NextResponse } from 'next/server';
import {
  checkExecutionRateLimit,
  executeCode,
  executeSampleTests,
  MAX_SOURCE_CODE_BYTES,
  MAX_STDIN_BYTES,
  normalizeMemoryLimitKb,
  resolveRequestedLanguage,
} from '@/lib/execution';
import {
  buildServiceUnavailableResponse,
  createExecutionJob,
  finalizeRunCustomResult,
  finalizeRunSampleResult,
} from '@/lib/execution/jobs';
import { getStudentSession } from '@/lib/session';
import { getTursoClient, verifyQuestionForStudentAttempt } from '@/lib/turso';
import type { TestCase } from '@/types';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const {
      code,
      input,
      customInput,
      isCustom,
      timeLimitMs,
      questionId,
      attemptId,
      languageId,
      language,
    } = body;

    // Identity comes only from the signed session cookie
    const session = await getStudentSession(req);
    if (!session) {
      return NextResponse.json({ error: 'Authentication required. Please log in.' }, { status: 401 });
    }
    const studentId = session.id;

    if (typeof code !== 'string' || !questionId || typeof questionId !== 'string') {
      return NextResponse.json({ error: 'Code and question are required' }, { status: 400 });
    }

    if (Buffer.byteLength(code, 'utf8') > MAX_SOURCE_CODE_BYTES) {
      return NextResponse.json(
        { error: `Source code exceeds maximum allowed size (${MAX_SOURCE_CODE_BYTES / 1024} KB).` },
        { status: 413 }
      );
    }

    const rate = checkExecutionRateLimit(`run:${studentId}`, 20, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many code execution requests. Please wait a moment before running again.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    // 1. Authoritative Attempt & Question Validation
    const verification = await verifyQuestionForStudentAttempt(
      studentId,
      questionId,
      attemptId,
      session.session_version
    );
    if (!verification.valid) {
      return NextResponse.json(
        {
          error: verification.error || 'Execution rejected.',
          message: verification.error || 'Execution rejected.',
        },
        { status: verification.code || 401 }
      );
    }

    // 2. Resolve & verify requested language against the configured provider
    const langRes = await resolveRequestedLanguage(languageId, language);
    if (!langRes.ok) {
      if (langRes.reason === 'invalid') {
        return NextResponse.json({ error: langRes.error }, { status: 400 });
      }
      const unavail = buildServiceUnavailableResponse(langRes.error);
      return NextResponse.json(unavail.payload, { status: unavail.statusCode });
    }
    const resolvedLang = langRes.language;

    // 3. Load question limits & test cases from Turso
    let dbTimeLimitMs = Math.min(10000, Math.max(500, Number(timeLimitMs) || 2000));
    let memoryLimitKb = 131072;
    let allTestCases: TestCase[] = [];

    try {
      const client = getTursoClient();
      const qRes = await client.execute({
        sql: 'SELECT test_cases, time_limit, memory_limit FROM questions WHERE id = ? LIMIT 1',
        args: [questionId],
      });
      if (qRes.rows.length > 0) {
        const row = qRes.rows[0] as Record<string, unknown>;
        if (row.test_cases) {
          allTestCases = JSON.parse(String(row.test_cases));
        }
        dbTimeLimitMs = Math.min(10000, Math.max(500, Number(row.time_limit || 2000)));
        memoryLimitKb = normalizeMemoryLimitKb(row.memory_limit, 131072);
      }
    } catch (err) {
      console.warn('Notice loading question test cases for run:', err);
    }

    const isCustomRun = Boolean(
      isCustom ||
        (typeof customInput === 'string' && customInput.trim() !== '') ||
        body.tab === 'custom'
    );

    // Run Code MUST NEVER execute hidden test cases
    const publicTestCases = allTestCases.filter((tc) => !tc.is_hidden);

    // 4. Execution path A: Custom input (or fallback when no public sample cases exist)
    if (isCustomRun || publicTestCases.length === 0) {
      const stdinToUse = isCustomRun
        ? typeof customInput === 'string'
          ? customInput
          : typeof input === 'string'
          ? input
          : ''
        : typeof input === 'string'
        ? input
        : '';

      if (Buffer.byteLength(stdinToUse, 'utf8') > MAX_STDIN_BYTES) {
        return NextResponse.json(
          { error: `Standard input exceeds maximum allowed size (${MAX_STDIN_BYTES / 1024} KB).` },
          { status: 413 }
        );
      }

      const result = await executeCode({
        sourceCode: code,
        languageId: resolvedLang.id,
        stdin: stdinToUse,
        timeLimitMs: dbTimeLimitMs,
        memoryLimitKb,
      });

      if ((result.status === 'IN_QUEUE' || result.status === 'PROCESSING') && result.token) {
        const jobCreated = await createExecutionJob({
          mode: 'run_custom',
          studentId,
          attemptId: attemptId || null,
          questionId,
          languageId: resolvedLang.id,
          languageKey: resolvedLang.key,
          sourceCode: code,
          timeLimitMs: dbTimeLimitMs,
          memoryLimitKb,
          provider: langRes.providerId,
          judge0Tokens: [result.token],
          caseMeta: [],
        });

        if (jobCreated.ok) {
          return NextResponse.json(
            {
              success: true,
              pending: true,
              jobId: jobCreated.jobId,
              status: 'PENDING',
              language: resolvedLang.key,
              languageId: resolvedLang.id,
            },
            { status: 202 }
          );
        }
      }

      const finalized = await finalizeRunCustomResult({
        studentId,
        attemptId: attemptId || null,
        questionId,
        sourceCode: code,
        languageId: resolvedLang.id,
        languageKey: resolvedLang.key,
        result,
      });

      return NextResponse.json(finalized.payload, { status: finalized.statusCode });
    }

    // 5. Execution path B: Sample / Public test cases only (never hidden cases)
    const batchRes = await executeSampleTests({
      sourceCode: code,
      languageId: resolvedLang.id,
      cases: publicTestCases.map((tc) => ({
        id: tc.id,
        stdin: tc.input || '',
        isHidden: false,
      })),
      timeLimitMs: dbTimeLimitMs,
      memoryLimitKb,
    });

    if (batchRes.pending && batchRes.tokens.length > 0) {
      const jobCreated = await createExecutionJob({
        mode: 'run_sample',
        studentId,
        attemptId: attemptId || null,
        questionId,
        languageId: resolvedLang.id,
        languageKey: resolvedLang.key,
        sourceCode: code,
        timeLimitMs: dbTimeLimitMs,
        memoryLimitKb,
        provider: langRes.providerId,
        judge0Tokens: batchRes.tokens,
        caseMeta: publicTestCases,
      });

      if (jobCreated.ok) {
        return NextResponse.json(
          {
            success: true,
            pending: true,
            jobId: jobCreated.jobId,
            status: 'PENDING',
            language: resolvedLang.key,
            languageId: resolvedLang.id,
          },
          { status: 202 }
        );
      }
    }

    const finalized = await finalizeRunSampleResult({
      studentId,
      attemptId: attemptId || null,
      questionId,
      sourceCode: code,
      languageId: resolvedLang.id,
      languageKey: resolvedLang.key,
      publicTestCases,
      execResults: batchRes.results,
    });

    return NextResponse.json(finalized.payload, { status: finalized.statusCode });
  } catch (error) {
    console.error('Run code error:', error);
    return NextResponse.json({ error: 'Failed to execute code' }, { status: 500 });
  }
}
