// ==============================================================================
// Code Arena - Persistent Execution Jobs & Server-Authoritative Finalization
// ==============================================================================
// Maintains opaque jobId -> Judge0 tokens mapping in Turso so:
//   1. Raw Judge0 submission tokens NEVER reach the browser.
//   2. Duplicate concurrent Submit Assessment requests are blocked across all
//      Vercel serverless instances via Turso's partial unique index.
//   3. Polling /api/code/status is idempotent and enforces server-side scoring.

import crypto from 'node:crypto';
import type { TestCase } from '@/types';
import { calculateSubmissionScore } from '@/lib/scoring';
import {
  getTursoClient,
  initTursoDb,
  recordActivityLogInDb,
  recordCodeExecutionInDb,
} from '@/lib/turso';
import { evaluateTestCaseResults } from './evaluator';
import type { ExecutionCaseResult, ExecutionProviderId } from './types';

export type ExecutionJobMode = 'run_custom' | 'run_sample' | 'submit';
export type ExecutionJobStatus = 'PENDING' | 'FINALIZING' | 'COMPLETED' | 'FAILED';

export interface StoredExecutionJob {
  id: string;
  mode: ExecutionJobMode;
  student_id: string;
  attempt_id: string | null;
  test_id: string | null;
  question_id: string;
  language_id: number;
  language_key: string;
  source_code: string;
  time_limit_ms: number;
  memory_limit_kb: number;
  question_marks: number;
  attempt_number: number;
  provider: ExecutionProviderId;
  judge0_tokens: string[];
  case_meta: TestCase[];
  status: ExecutionJobStatus;
  submission_id: string | null;
  result_payload: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

const JOB_TTL_MS = 90 * 1000;

export async function expireStaleExecutionJobs(studentId?: string): Promise<void> {
  await initTursoDb();
  const client = getTursoClient();
  const now = new Date().toISOString();

  if (studentId) {
    await client.execute({
      sql: `UPDATE execution_jobs
            SET status = 'FAILED', updated_at = ?
            WHERE student_id = ? AND status IN ('PENDING', 'FINALIZING') AND expires_at < ?`,
      args: [now, studentId, now],
    });
  } else {
    await client.execute({
      sql: `UPDATE execution_jobs
            SET status = 'FAILED', updated_at = ?
            WHERE status IN ('PENDING', 'FINALIZING') AND expires_at < ?`,
      args: [now, now],
    });
  }
}

export async function checkRecentIdenticalSubmission(
  studentId: string,
  attemptId: string,
  questionId: string,
  sourceCode: string,
  languageKey: string,
  windowSeconds = 5
): Promise<boolean> {
  await initTursoDb();
  const client = getTursoClient();
  const cutoff = new Date(Date.now() - windowSeconds * 1000).toISOString();

  const res = await client.execute({
    sql: `SELECT id FROM submissions
          WHERE student_id = ? AND attempt_id = ? AND question_id = ?
            AND code = ? AND language = ? AND created_at >= ?
          LIMIT 1`,
    args: [studentId, attemptId, questionId, sourceCode, languageKey, cutoff],
  });
  return res.rows.length > 0;
}

export async function createExecutionJob(params: {
  mode: ExecutionJobMode;
  studentId: string;
  attemptId?: string | null;
  testId?: string | null;
  questionId: string;
  languageId: number;
  languageKey: string;
  sourceCode: string;
  timeLimitMs: number;
  memoryLimitKb: number;
  questionMarks?: number;
  attemptNumber?: number;
  provider: ExecutionProviderId;
  judge0Tokens?: string[];
  caseMeta?: TestCase[];
}): Promise<{ ok: true; jobId: string } | { ok: false; conflict: true; existingJobId?: string }> {
  await initTursoDb();
  const client = getTursoClient();

  await expireStaleExecutionJobs(params.studentId);

  const jobId = `job-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + JOB_TTL_MS).toISOString();

  try {
    await client.execute({
      sql: `INSERT INTO execution_jobs (
              id, mode, student_id, attempt_id, test_id, question_id,
              language_id, language_key, source_code, time_limit_ms, memory_limit_kb,
              question_marks, attempt_number, provider, judge0_tokens, case_meta,
              status, created_at, updated_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
      args: [
        jobId,
        params.mode,
        params.studentId,
        params.attemptId || null,
        params.testId || null,
        params.questionId,
        params.languageId,
        params.languageKey,
        params.sourceCode,
        params.timeLimitMs,
        params.memoryLimitKb,
        params.questionMarks ?? 25,
        params.attemptNumber ?? 1,
        params.provider,
        JSON.stringify(params.judge0Tokens || []),
        JSON.stringify(params.caseMeta || []),
        now,
        now,
        expiresAt,
      ],
    });
    return { ok: true, jobId };
  } catch (err: unknown) {
    // Check if conflict was triggered by active submit unique index
    if (params.mode === 'submit' && params.attemptId) {
      const existingRes = await client.execute({
        sql: `SELECT id FROM execution_jobs
              WHERE student_id = ? AND attempt_id = ? AND question_id = ?
                AND mode = 'submit' AND status IN ('PENDING', 'FINALIZING')
              LIMIT 1`,
        args: [params.studentId, params.attemptId, params.questionId],
      });
      if (existingRes.rows.length > 0) {
        return { ok: false, conflict: true, existingJobId: String(existingRes.rows[0].id) };
      }
    }
    throw err;
  }
}

export async function updateExecutionJobTokens(jobId: string, tokens: string[]): Promise<void> {
  await initTursoDb();
  const client = getTursoClient();
  const now = new Date().toISOString();
  await client.execute({
    sql: 'UPDATE execution_jobs SET judge0_tokens = ?, updated_at = ? WHERE id = ?',
    args: [JSON.stringify(tokens), now, jobId],
  });
}

export async function markExecutionJobFailed(jobId: string, errorMessage: string): Promise<void> {
  await initTursoDb();
  const client = getTursoClient();
  const now = new Date().toISOString();
  await client.execute({
    sql: `UPDATE execution_jobs
          SET status = 'FAILED', result_payload = ?, updated_at = ?
          WHERE id = ?`,
    args: [JSON.stringify({ error: errorMessage }), now, jobId],
  });
}

export async function getExecutionJobById(jobId: string): Promise<StoredExecutionJob | null> {
  await initTursoDb();
  const client = getTursoClient();
  const res = await client.execute({
    sql: 'SELECT * FROM execution_jobs WHERE id = ? LIMIT 1',
    args: [jobId],
  });
  if (res.rows.length === 0) return null;

  const row = res.rows[0] as Record<string, unknown>;
  let tokens: string[] = [];
  let caseMeta: TestCase[] = [];
  let resultPayload: Record<string, unknown> | null = null;
  try {
    tokens = JSON.parse(String(row.judge0_tokens || '[]'));
  } catch {}
  try {
    caseMeta = JSON.parse(String(row.case_meta || '[]'));
  } catch {}
  try {
    if (row.result_payload) {
      resultPayload = JSON.parse(String(row.result_payload));
    }
  } catch {}

  return {
    id: String(row.id),
    mode: String(row.mode) as ExecutionJobMode,
    student_id: String(row.student_id),
    attempt_id: row.attempt_id ? String(row.attempt_id) : null,
    test_id: row.test_id ? String(row.test_id) : null,
    question_id: String(row.question_id),
    language_id: Number(row.language_id),
    language_key: String(row.language_key),
    source_code: String(row.source_code),
    time_limit_ms: Number(row.time_limit_ms || 2000),
    memory_limit_kb: Number(row.memory_limit_kb || 131072),
    question_marks: Number(row.question_marks || 25),
    attempt_number: Number(row.attempt_number || 1),
    provider: String(row.provider) as ExecutionProviderId,
    judge0_tokens: tokens,
    case_meta: caseMeta,
    status: String(row.status) as ExecutionJobStatus,
    submission_id: row.submission_id ? String(row.submission_id) : null,
    result_payload: resultPayload,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    expires_at: String(row.expires_at),
  };
}

export async function claimExecutionJobForFinalization(jobId: string, studentId: string): Promise<boolean> {
  await initTursoDb();
  const client = getTursoClient();
  const now = new Date().toISOString();
  const res = await client.execute({
    sql: `UPDATE execution_jobs
          SET status = 'FINALIZING', updated_at = ?
          WHERE id = ? AND student_id = ? AND status = 'PENDING'`,
    args: [now, jobId, studentId],
  });
  return res.rowsAffected === 1;
}

async function completeExecutionJob(
  jobId: string,
  resultPayload: Record<string, unknown>,
  submissionId?: string | null
): Promise<void> {
  await initTursoDb();
  const client = getTursoClient();
  const now = new Date().toISOString();
  await client.execute({
    sql: `UPDATE execution_jobs
          SET status = 'COMPLETED', submission_id = ?, result_payload = ?, updated_at = ?
          WHERE id = ?`,
    args: [submissionId || null, JSON.stringify(resultPayload), now, jobId],
  });
}

export function buildServiceUnavailableResponse(customMessage?: string) {
  const message =
    customMessage ||
    'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.';
  return {
    statusCode: 503,
    payload: {
      success: false,
      status: 'Execution Error',
      isExecutionServiceError: true,
      isInfrastructureError: true,
      error: message,
      message,
    },
  };
}

export async function finalizeRunCustomResult(params: {
  jobId?: string;
  studentId: string;
  attemptId?: string | null;
  questionId: string;
  sourceCode: string;
  languageId: number;
  languageKey: string;
  result: ExecutionCaseResult;
}): Promise<{ statusCode: number; payload: Record<string, unknown> }> {
  const { result } = params;

  if (result.status === 'EXECUTION_UNAVAILABLE' || result.status === 'CONFIGURATION_ERROR') {
    if (params.jobId) {
      await markExecutionJobFailed(params.jobId, result.stderr || 'Execution service unavailable.');
    }
    return buildServiceUnavailableResponse(result.stderr || undefined);
  }

  const timeMs = Math.max(0, Math.round(result.timeMs || 0));
  const memoryKb = result.memoryKb ?? 0;

  const recorded = await recordCodeExecutionInDb({
    student_id: params.studentId,
    attempt_id: params.attemptId || null,
    question_id: params.questionId || null,
    source_code: params.sourceCode,
    language: params.languageKey,
    language_id: params.languageId,
    execution_status: result.status,
    execution_time: timeMs,
    memory_used: memoryKb,
    stdout: result.stdout,
    stderr: result.stderr,
    compile_output: result.compileOutput,
  }).catch(() => undefined);

  await recordActivityLogInDb({
    test_id: params.attemptId ? params.attemptId.replace(/^att-/, '').split('-')[0] : undefined,
    student_id: params.studentId,
    event_type: 'CODE_RUN',
    description: `Candidate executed ${params.languageKey} code (custom input) for question ${params.questionId}. Status: ${result.status}`,
    metadata: {
      questionId: params.questionId,
      language: params.languageKey,
      languageId: params.languageId,
      status: result.status,
      timeMs,
      memoryKb,
    },
  }).catch(() => {});

  const payload: Record<string, unknown> = {
    success: result.status === 'SUCCESS',
    pending: false,
    status: result.status,
    language: params.languageKey,
    languageId: params.languageId,
    stdout: result.stdout,
    stderr: result.stderr,
    compile_output: result.compileOutput,
    timeMs,
    memoryKb,
    executionId: recorded?.id,
    executionNumber: recorded?.execution_number,
  };

  if (params.jobId) {
    await completeExecutionJob(params.jobId, payload);
  }

  return { statusCode: 200, payload };
}

export async function finalizeRunSampleResult(params: {
  jobId?: string;
  studentId: string;
  attemptId?: string | null;
  questionId: string;
  sourceCode: string;
  languageId: number;
  languageKey: string;
  publicTestCases: TestCase[];
  execResults: ExecutionCaseResult[];
}): Promise<{ statusCode: number; payload: Record<string, unknown> }> {
  const execSummary = evaluateTestCaseResults(params.execResults, params.publicTestCases, false);

  if (execSummary.overallStatus === 'Execution Error') {
    if (params.jobId) {
      await markExecutionJobFailed(params.jobId, execSummary.errorDetails || 'Execution service unavailable.');
    }
    return buildServiceUnavailableResponse(execSummary.errorDetails);
  }

  const recorded = await recordCodeExecutionInDb({
    student_id: params.studentId,
    attempt_id: params.attemptId || null,
    question_id: params.questionId || null,
    source_code: params.sourceCode,
    language: params.languageKey,
    language_id: params.languageId,
    execution_status: execSummary.overallStatus,
    test_cases_passed: execSummary.testCasesPassed,
    test_cases_failed: execSummary.totalTestCases - execSummary.testCasesPassed,
    execution_time: execSummary.averageTimeMs,
    memory_used: execSummary.maxMemoryKb,
    stdout: execSummary.firstStdout,
    stderr: execSummary.firstStderr,
    compile_output: execSummary.compileOutput,
  }).catch(() => undefined);

  await recordActivityLogInDb({
    test_id: params.attemptId ? params.attemptId.replace(/^att-/, '').split('-')[0] : undefined,
    student_id: params.studentId,
    event_type: 'CODE_RUN',
    description: `Candidate ran ${params.languageKey} sample tests for question ${params.questionId}. Status: ${execSummary.overallStatus} (${execSummary.testCasesPassed}/${execSummary.totalTestCases} sample cases passed)`,
    metadata: {
      questionId: params.questionId,
      language: params.languageKey,
      languageId: params.languageId,
      status: execSummary.overallStatus,
      testCasesPassed: execSummary.testCasesPassed,
      totalTestCases: execSummary.totalTestCases,
      timeMs: execSummary.averageTimeMs,
      memoryKb: execSummary.maxMemoryKb,
      executionId: recorded?.id,
      executionNumber: recorded?.execution_number,
    },
  }).catch(() => {});

  const payload: Record<string, unknown> = {
    success: execSummary.allPassed,
    pending: false,
    status: execSummary.overallStatus,
    language: params.languageKey,
    languageId: params.languageId,
    passedCases: execSummary.testCasesPassed,
    totalCases: execSummary.totalTestCases,
    caseResults: execSummary.results,
    stdout: execSummary.firstStdout,
    stderr: execSummary.firstStderr,
    compile_output: execSummary.compileOutput,
    timeMs: execSummary.averageTimeMs,
    memoryKb: execSummary.maxMemoryKb,
    executionId: recorded?.id,
    executionNumber: recorded?.execution_number,
  };

  if (params.jobId) {
    await completeExecutionJob(params.jobId, payload);
  }

  return { statusCode: 200, payload };
}

export async function finalizeSubmitResult(params: {
  jobId: string;
  studentId: string;
  attemptId: string;
  testId: string;
  questionId: string;
  sourceCode: string;
  languageId: number;
  languageKey: string;
  timeLimitMs: number;
  questionMarks: number;
  attemptNumber: number;
  allTestCases: TestCase[];
  execResults: ExecutionCaseResult[];
}): Promise<{ statusCode: number; payload: Record<string, unknown> }> {
  const execSummary = evaluateTestCaseResults(params.execResults, params.allTestCases, true);

  if (execSummary.overallStatus === 'Execution Error') {
    await markExecutionJobFailed(params.jobId, execSummary.errorDetails || 'Execution service unavailable.');
    await recordActivityLogInDb({
      test_id: params.testId || undefined,
      student_id: params.studentId,
      event_type: 'INFRASTRUCTURE_ERROR',
      description: `Execution engine error during submission evaluation for question ${params.questionId}.`,
      metadata: {
        questionId: params.questionId,
        language: params.languageKey,
        languageId: params.languageId,
        error: execSummary.errorDetails,
      },
    }).catch(() => {});

    return buildServiceUnavailableResponse(execSummary.errorDetails);
  }

  // Server-authoritative scoring (preserving existing weights and formulas)
  const scoreResult = calculateSubmissionScore({
    totalTestCases: execSummary.totalTestCases,
    testCasesPassed: execSummary.testCasesPassed,
    executionTimeMs: execSummary.averageTimeMs,
    timeLimitMs: params.timeLimitMs,
    codeLength: params.sourceCode.length,
    code: params.sourceCode,
    language: params.languageKey,
    attemptNumber: params.attemptNumber,
    questionMaxMarks: params.questionMarks,
  });

  const now = new Date().toISOString();
  const submissionId = `sub-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

  const client = getTursoClient();
  await client.execute({
    sql: `INSERT INTO submissions (id, test_id, question_id, student_id, code, language, language_id, status, execution_time, memory_used, passed_test_cases, total_test_cases, score, created_at, attempt_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      submissionId,
      params.testId || params.attemptId || 'general',
      params.questionId,
      params.studentId,
      params.sourceCode,
      params.languageKey,
      params.languageId,
      execSummary.overallStatus,
      execSummary.averageTimeMs,
      execSummary.maxMemoryKb,
      execSummary.testCasesPassed,
      execSummary.totalTestCases,
      scoreResult.finalMarks,
      now,
      params.attemptId,
    ],
  });

  await recordCodeExecutionInDb({
    student_id: params.studentId,
    attempt_id: params.attemptId,
    question_id: params.questionId,
    source_code: params.sourceCode,
    language: params.languageKey,
    language_id: params.languageId,
    execution_status: execSummary.overallStatus,
    test_cases_passed: execSummary.testCasesPassed,
    test_cases_failed: execSummary.totalTestCases - execSummary.testCasesPassed,
    execution_time: execSummary.averageTimeMs,
    memory_used: execSummary.maxMemoryKb,
    stdout: execSummary.firstStdout,
    stderr: execSummary.firstStderr,
    compile_output: execSummary.compileOutput,
  }).catch(() => {});

  await recordActivityLogInDb({
    test_id: params.testId || undefined,
    student_id: params.studentId,
    event_type: 'SUBMISSION',
    description: `Submitted ${params.languageKey} solution for question ${params.questionId}. Status: ${execSummary.overallStatus}. Score: ${scoreResult.finalMarks}/${params.questionMarks}`,
    metadata: {
      submissionId,
      questionId: params.questionId,
      language: params.languageKey,
      languageId: params.languageId,
      score: scoreResult.finalMarks,
      maxMarks: params.questionMarks,
      testCasesPassed: execSummary.testCasesPassed,
      totalTestCases: execSummary.totalTestCases,
    },
  }).catch(() => {});

  const payload: Record<string, unknown> = {
    success: true,
    pending: false,
    submissionId,
    status: execSummary.overallStatus,
    language: params.languageKey,
    languageId: params.languageId,
    testCasesPassed: execSummary.testCasesPassed,
    totalTestCases: execSummary.totalTestCases,
    results: execSummary.results,
    compile_output: execSummary.compileOutput,
    stderr: execSummary.firstStderr,
    score: scoreResult.finalMarks,
    maxMarks: scoreResult.maxMarks,
    percentage: scoreResult.percentage,
    breakdown: scoreResult.breakdown,
    executionTimeMs: execSummary.averageTimeMs,
    memoryKb: execSummary.maxMemoryKb,
  };

  await completeExecutionJob(params.jobId, payload, submissionId);

  return { statusCode: 200, payload };
}
