// ==============================================================================
// Code Arena - Shared Test-Case Evaluation & Sanitization Helpers
// ==============================================================================

import type { TestCase, TestCaseResult } from '@/types';
import type { ExecutionCaseResult } from './types';

export type OverallEvaluationStatus =
  | 'Accepted'
  | 'Wrong Answer'
  | 'Runtime Error'
  | 'Time Limit Exceeded'
  | 'Compilation Error'
  | 'Execution Error';

export interface EvaluationSummary {
  allPassed: boolean;
  testCasesPassed: number;
  totalTestCases: number;
  results: TestCaseResult[];
  averageTimeMs: number;
  maxMemoryKb: number;
  overallStatus: OverallEvaluationStatus;
  compileOutput: string | null;
  firstStdout: string;
  firstStderr: string | null;
  errorDetails?: string;
}

export function normalizeOutput(value: string | null | undefined): string {
  return (value || '').trim().replace(/\r\n/g, '\n');
}

export function evaluateTestCaseResults(
  execResults: ExecutionCaseResult[],
  testCases: TestCase[],
  isSubmission: boolean
): EvaluationSummary {
  const effectiveCases = isSubmission ? testCases : testCases.filter((tc) => !tc.is_hidden);

  if (effectiveCases.length === 0) {
    return {
      allPassed: false,
      testCasesPassed: 0,
      totalTestCases: 0,
      results: [],
      averageTimeMs: 0,
      maxMemoryKb: 0,
      overallStatus: 'Accepted',
      compileOutput: null,
      firstStdout: '',
      firstStderr: null,
    };
  }

  const results: TestCaseResult[] = [];
  let testCasesPassed = 0;
  let totalTimeMs = 0;
  let maxMemoryKb = 0;
  let hasRuntimeError = false;
  let hasCompilationError = false;
  let hasTimeLimitError = false;
  let firstCompileOutput: string | null = null;

  for (let i = 0; i < effectiveCases.length; i++) {
    const tc = effectiveCases[i];
    const execRes = execResults[i];

    if (
      !execRes ||
      execRes.status === 'CONFIGURATION_ERROR' ||
      execRes.status === 'EXECUTION_UNAVAILABLE'
    ) {
      return {
        allPassed: false,
        testCasesPassed: 0,
        totalTestCases: effectiveCases.length,
        results: [],
        averageTimeMs: 0,
        maxMemoryKb: 0,
        overallStatus: 'Execution Error',
        compileOutput: null,
        firstStdout: '',
        firstStderr: null,
        errorDetails:
          execRes?.stderr ||
          'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.',
      };
    }

    const execTime = Math.max(0, Math.round(execRes.timeMs || 0));
    const execMem = execRes.memoryKb || 0;
    totalTimeMs += execTime;
    maxMemoryKb = Math.max(maxMemoryKb, execMem);

    if (execRes.compileOutput && !firstCompileOutput) {
      firstCompileOutput = execRes.compileOutput;
    }

    if (execRes.status === 'COMPILATION_ERROR') {
      hasCompilationError = true;
    } else if (execRes.status === 'TIME_LIMIT') {
      hasTimeLimitError = true;
    } else if (
      execRes.status === 'RUNTIME_ERROR' ||
      execRes.status === 'MEMORY_LIMIT' ||
      execRes.status === 'OUTPUT_LIMIT'
    ) {
      hasRuntimeError = true;
    }

    const actualClean = normalizeOutput(execRes.stdout);
    const expectedClean = normalizeOutput(tc.expected_output);
    const caseError =
      execRes.status === 'COMPILATION_ERROR'
        ? execRes.compileOutput || execRes.stderr || 'Compilation error'
        : execRes.status === 'MEMORY_LIMIT'
        ? execRes.stderr || 'Memory limit exceeded'
        : execRes.status === 'OUTPUT_LIMIT'
        ? execRes.stderr || 'Output limit exceeded'
        : execRes.stderr || undefined;

    const passed =
      execRes.status === 'SUCCESS' &&
      !execRes.stderr &&
      actualClean === expectedClean;

    if (passed) {
      testCasesPassed++;
    }

    const item: TestCaseResult = {
      test_case_id: tc.id || `tc-${i + 1}`,
      is_hidden: Boolean(tc.is_hidden),
      passed,
      execution_time_ms: execTime,
      memory_kb: execMem,
      error: caseError || undefined,
    };

    // Never leak hidden test input, expected output, or actual output
    if (!tc.is_hidden) {
      item.input = tc.input;
      item.expected_output = tc.expected_output;
      item.actual_output = actualClean;
    }

    results.push(item);
  }

  const allPassed = testCasesPassed === effectiveCases.length;
  let overallStatus: OverallEvaluationStatus = 'Accepted';
  if (hasCompilationError) {
    overallStatus = 'Compilation Error';
  } else if (hasRuntimeError) {
    overallStatus = 'Runtime Error';
  } else if (hasTimeLimitError) {
    overallStatus = 'Time Limit Exceeded';
  } else if (!allPassed) {
    overallStatus = 'Wrong Answer';
  }

  const firstFailedPublic = results.find((r) => !r.passed && !r.is_hidden);
  const firstPublic = results.find((r) => !r.is_hidden);
  const firstStdout = firstFailedPublic?.actual_output ?? firstPublic?.actual_output ?? '';
  const firstStderr = firstCompileOutput || results.find((r) => r.error)?.error || null;

  return {
    allPassed,
    testCasesPassed,
    totalTestCases: effectiveCases.length,
    results,
    averageTimeMs: Math.round(totalTimeMs / effectiveCases.length),
    maxMemoryKb,
    overallStatus,
    compileOutput: firstCompileOutput,
    firstStdout,
    firstStderr,
  };
}
