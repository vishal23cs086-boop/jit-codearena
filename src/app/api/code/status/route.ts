import { NextRequest, NextResponse } from 'next/server';
import {
  checkExecutionRateLimit,
  getExecutionStatus,
} from '@/lib/execution';
import {
  buildServiceUnavailableResponse,
  claimExecutionJobForFinalization,
  finalizeRunCustomResult,
  finalizeRunSampleResult,
  finalizeSubmitResult,
  getExecutionJobById,
  markExecutionJobFailed,
} from '@/lib/execution/jobs';
import { getStudentSession } from '@/lib/session';
import { verifyQuestionForStudentAttempt } from '@/lib/turso';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const session = await getStudentSession(req);
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Authentication required. Please log in.' },
        { status: 401 }
      );
    }

    const rate = checkExecutionRateLimit(`status:${session.id}`, 120, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many status requests. Please slow down.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    const body = await req.json().catch(() => null);
    const jobId = body && typeof body.jobId === 'string' ? body.jobId.trim() : '';
    if (!jobId) {
      return NextResponse.json(
        { success: false, error: 'jobId is required.' },
        { status: 400 }
      );
    }

    const job = await getExecutionJobById(jobId);
    if (!job) {
      return NextResponse.json(
        { success: false, error: 'Execution job not found.' },
        { status: 404 }
      );
    }

    // Strict ownership verification: students can only poll their own jobs
    if (job.student_id !== session.id) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Execution job belongs to another candidate.' },
        { status: 403 }
      );
    }

    // Validate active student session, attempt ownership, question assignment, and deadline
    const verification = await verifyQuestionForStudentAttempt(
      session.id,
      job.question_id,
      job.attempt_id || undefined,
      session.session_version
    );
    if (!verification.valid) {
      return NextResponse.json(
        {
          success: false,
          error: verification.error || 'Execution status request rejected.',
          message: verification.error || 'Execution status request rejected.',
        },
        { status: verification.code || 403 }
      );
    }

    if (job.status === 'COMPLETED' && job.result_payload) {
      return NextResponse.json(job.result_payload, { status: 200 });
    }

    if (job.status === 'FAILED') {
      const errMsg =
        typeof job.result_payload?.error === 'string' ? job.result_payload.error : undefined;
      const unavail = buildServiceUnavailableResponse(errMsg);
      return NextResponse.json(unavail.payload, { status: unavail.statusCode });
    }

    if (job.status === 'FINALIZING') {
      return NextResponse.json(
        { success: true, pending: true, jobId: job.id, status: 'PENDING' },
        { status: 202 }
      );
    }

    // Job is PENDING: check expiration before polling upstream
    if (Date.now() > new Date(job.expires_at).getTime()) {
      await markExecutionJobFailed(
        job.id,
        'Execution timed out waiting for the compiler service. Your assessment attempt remains active. Please try again.'
      );
      const unavail = buildServiceUnavailableResponse();
      return NextResponse.json(unavail.payload, { status: unavail.statusCode });
    }

    if (!job.judge0_tokens.length) {
      return NextResponse.json(
        { success: true, pending: true, jobId: job.id, status: 'PENDING' },
        { status: 202 }
      );
    }

    const polled = await getExecutionStatus(job.judge0_tokens);
    if (polled.error || polled.results.length === 0) {
      await markExecutionJobFailed(job.id, polled.error || 'Execution engine unreachable.');
      const unavail = buildServiceUnavailableResponse(polled.error);
      return NextResponse.json(unavail.payload, { status: unavail.statusCode });
    }

    if (polled.pending) {
      return NextResponse.json(
        { success: true, pending: true, jobId: job.id, status: 'PENDING' },
        { status: 202 }
      );
    }

    // All Judge0 tokens finished: atomically claim finalization so concurrent polls
    // never duplicate DB submissions or scores.
    const claimed = await claimExecutionJobForFinalization(job.id, session.id);
    if (!claimed) {
      const refreshed = await getExecutionJobById(job.id);
      if (refreshed?.status === 'COMPLETED' && refreshed.result_payload) {
        return NextResponse.json(refreshed.result_payload, { status: 200 });
      }
      if (refreshed?.status === 'FAILED') {
        const unavail = buildServiceUnavailableResponse();
        return NextResponse.json(unavail.payload, { status: unavail.statusCode });
      }
      return NextResponse.json(
        { success: true, pending: true, jobId: job.id, status: 'PENDING' },
        { status: 202 }
      );
    }

    try {
      let finalized: { statusCode: number; payload: Record<string, unknown> };
      if (job.mode === 'run_custom') {
        finalized = await finalizeRunCustomResult({
          jobId: job.id,
          studentId: session.id,
          attemptId: job.attempt_id,
          questionId: job.question_id,
          sourceCode: job.source_code,
          languageId: job.language_id,
          languageKey: job.language_key,
          result: polled.results[0],
        });
      } else if (job.mode === 'run_sample') {
        finalized = await finalizeRunSampleResult({
          jobId: job.id,
          studentId: session.id,
          attemptId: job.attempt_id,
          questionId: job.question_id,
          sourceCode: job.source_code,
          languageId: job.language_id,
          languageKey: job.language_key,
          publicTestCases: job.case_meta,
          execResults: polled.results,
        });
      } else {
        finalized = await finalizeSubmitResult({
          jobId: job.id,
          studentId: session.id,
          attemptId: job.attempt_id || 'general',
          testId: job.test_id || job.attempt_id || 'general',
          questionId: job.question_id,
          sourceCode: job.source_code,
          languageId: job.language_id,
          languageKey: job.language_key,
          timeLimitMs: job.time_limit_ms,
          questionMarks: job.question_marks,
          attemptNumber: job.attempt_number,
          allTestCases: job.case_meta,
          execResults: polled.results,
        });
      }

      return NextResponse.json(finalized.payload, { status: finalized.statusCode });
    } catch (err) {
      console.error('Error finalizing pending execution job:', err);
      await markExecutionJobFailed(job.id, 'Failed to finalize execution result.').catch(() => {});
      const unavail = buildServiceUnavailableResponse();
      return NextResponse.json(unavail.payload, { status: unavail.statusCode });
    }
  } catch (error) {
    console.error('Execution status error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to check execution status.' },
      { status: 500 }
    );
  }
}
