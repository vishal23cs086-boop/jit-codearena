'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { fetchTests, fetchQuestions, saveAttempt, recordActivityLog } from '@/lib/db';
import { Test, Question, TestCaseResult, TestAttempt } from '@/types';
import { useExamGuard } from '@/hooks/useExamGuard';
import { ExamGuardModal } from '@/components/exam/ExamGuard';
import { QuestionPanel } from '@/components/exam/QuestionPanel';
import { PythonMonacoEditor } from '@/components/editor/PythonMonacoEditor';
import { ConsolePanel, type ConsoleRunResult } from '@/components/exam/ConsolePanel';
import { TimerBadge } from '@/components/exam/TimerBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { preloadBrowserPython, runInBrowser } from '@/lib/browserPython';
import { McqAssessmentView } from '@/components/exam/McqAssessmentView';
import type { ExecutionProviderId, SupportedLanguage } from '@/lib/execution/types';
import {
  computeRemainingSecondsFromEndsAt,
  getCodeForQuestionLanguage,
  getStarterCodeForLanguage,
  hydrateQuestionCodeState,
  resolveActiveLanguageForQuestion,
  type SavedLanguageMeta,
} from '@/lib/execution/clientState';
import {
  Code2,
  ChevronLeft,
  ChevronRight,
  Send,
  AlertTriangle,
  CheckCircle2,
  Shield,
  LogOut,
  Maximize2,
  Loader2,
  FileCode,
  Lock,
} from 'lucide-react';

export default function CodingTestPage() {
  const params = useParams();
  const router = useRouter();
  const { user, isLoading: authLoading, sendPresenceHeartbeat } = useAuth();

  const testId = typeof params?.id === 'string' ? params.id : '';

  const [loading, setLoading] = useState<boolean>(true);
  const [test, setTest] = useState<Test | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentQIndex, setCurrentQIndex] = useState<number>(0);
  const [attemptId, setAttemptId] = useState<string>('');
  const [endsAt, setEndsAt] = useState<string>('');
  const [initialAnswers, setInitialAnswers] = useState<any>({});
  const [isExistingAttempt, setIsExistingAttempt] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<{ status: number; text: string } | null>(null);

  // Map of student's current code per questionId and languageKey
  const [codeByQuestionAndLanguage, setCodeByQuestionAndLanguage] = useState<
    Record<string, Record<string, string>>
  >({});
  const [selectedLanguageByQuestion, setSelectedLanguageByQuestion] = useState<
    Record<string, number>
  >({});
  const [savedLanguageMetaByQuestion, setSavedLanguageMetaByQuestion] = useState<
    Record<string, SavedLanguageMeta>
  >({});

  // Verified languages & safe provider mode from backend (/api/code/languages)
  const [languages, setLanguages] = useState<SupportedLanguage[]>([]);
  const [executionProvider, setExecutionProvider] = useState<ExecutionProviderId | null>(null);
  const [languagesLoading, setLanguagesLoading] = useState<boolean>(false);
  const [languagesUnavailable, setLanguagesUnavailable] = useState<boolean>(false);

  // Track status of questions: solved, attempted, unattempted
  const [questionScores, setQuestionScores] = useState<Record<string, number>>({});
  const [solvedQuestions, setSolvedQuestions] = useState<Record<string, boolean>>({});
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, string>>({});

  // Auto-save state
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [lastSavedTimestamp, setLastSavedTimestamp] = useState<number>(Date.now());
  const [lastSavedText, setLastSavedText] = useState<string>('● Saved just now');

  // Execution states
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [lastRunResult, setLastRunResult] = useState<ConsoleRunResult | null>(null);

  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [remainingTimerSeconds, setRemainingTimerSeconds] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const inFlightActionRef = useRef(false);
  const autoSubmitTriggeredRef = useRef(false);
  const lastActionRef = useRef<{ type: 'run'; customInput?: string } | { type: 'submit' } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSupportedLanguages = useCallback(async () => {
    if (!user) return;
    setLanguagesLoading(true);
    try {
      const res = await fetch('/api/code/languages');
      const data = await res.json().catch(() => ({}));
      if (!mountedRef.current) return;

      if (typeof data.provider === 'string') {
        setExecutionProvider(data.provider as ExecutionProviderId);
      }

      if (res.ok && data.success && Array.isArray(data.languages) && data.languages.length > 0) {
        setLanguages(data.languages);
        setLanguagesUnavailable(false);
        // Only preload in-browser Pyodide when legacy Python-only provider is active
        if (data.provider === 'legacy_runner') {
          preloadBrowserPython();
        }
      } else {
        setLanguages([]);
        setLanguagesUnavailable(true);
      }
    } catch {
      if (!mountedRef.current) return;
      setLanguages([]);
      setLanguagesUnavailable(true);
    } finally {
      if (mountedRef.current) {
        setLanguagesLoading(false);
      }
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading && user && test && test.test_type !== 'mcq') {
      let cancelled = false;
      Promise.resolve().then(() => {
        if (!cancelled) void loadSupportedLanguages();
      });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [authLoading, user, test, loadSupportedLanguages]);

  // Load Test and its Questions from Database via secure Server-Side Year-Based Start Attempt API
  useEffect(() => {
    async function loadAssessmentData() {
      if (authLoading) return;
      if (!user) {
        setErrorMessage({
          status: 401,
          text: 'Authentication required. Please log in to take the assessment.',
        });
        setLoading(false);
        return;
      }

      setLoading(true);
      setErrorMessage(null);

      try {
        const res = await fetch('/api/exam/start-attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            testId,
            studentId: user.id,
          }),
        });

        const data = await res.json();

        if (!res.ok || !data.success) {
          setErrorMessage({
            status: res.status,
            text: data.error || 'Failed to start or retrieve assessment attempt.',
          });
          setLoading(false);
          return;
        }

        setAttemptId(data.attempt.id);
        setEndsAt(data.attempt.ends_at || '');
        setRemainingTimerSeconds(
          computeRemainingSecondsFromEndsAt(
            data.attempt.ends_at,
            data.test?.duration_minutes || 60
          )
        );
        setInitialAnswers(data.attempt?.answers || {});
        setIsExistingAttempt(Boolean(data.isExisting));
        setTest(data.test);
        setQuestions(data.questions || []);

        // Hydrate per-question, per-language code map (backward compatible with legacy Python saves)
        const hydrated = hydrateQuestionCodeState(data.questions || [], data.attempt?.answers);
        setCodeByQuestionAndLanguage(hydrated.codeByQuestionAndLanguage);
        setSavedLanguageMetaByQuestion(hydrated.savedLanguageMetaByQuestion);

        // Hydrate any saved MCQ answers (used when test_type === 'both')
        const rawAnswers = data.attempt?.answers || {};
        const hydratedMcqs: Record<string, string> = {};
        if (rawAnswers && typeof rawAnswers === 'object') {
          for (const [qId, val] of Object.entries(rawAnswers)) {
            if (val && typeof val === 'object' && typeof (val as any).selected_option === 'string') {
              hydratedMcqs[qId] = String((val as any).selected_option).toUpperCase().trim();
            } else if (typeof val === 'string' && ['A', 'B', 'C', 'D'].includes(val.toUpperCase().trim())) {
              hydratedMcqs[qId] = val.toUpperCase().trim();
            }
          }
        }
        setMcqAnswers(hydratedMcqs);
      } catch (err) {
        console.error('Failed to load assessment data:', err);
        setErrorMessage({
          status: 500,
          text: 'Network error communicating with assessment engine.',
        });
      } finally {
        setLoading(false);
      }
    }
    loadAssessmentData();
  }, [testId, user, authLoading]);

  const currentQuestion = questions[currentQIndex] || null;
  const activeLanguage = currentQuestion
    ? resolveActiveLanguageForQuestion(
        currentQuestion.id,
        languages,
        selectedLanguageByQuestion,
        savedLanguageMetaByQuestion
      )
    : null;
  const activeLanguageKey = activeLanguage?.key || savedLanguageMetaByQuestion[currentQuestion?.id || '']?.languageKey || 'python';
  const currentCode = getCodeForQuestionLanguage(
    currentQuestion,
    activeLanguage,
    codeByQuestionAndLanguage
  );
  const currentStarterCode = getStarterCodeForLanguage(currentQuestion, activeLanguage);

  // Anti-cheating guard integration
  const examGuard = useExamGuard({
    enabled: Boolean(test && questions.length > 0 && !errorMessage),
    studentId: user?.id || 'candidate',
    attemptId: attemptId || `att-${testId}`,
  });

  const handleSelectMcqOption = useCallback(
    async (qId: string, optionKey: 'A' | 'B' | 'C' | 'D') => {
      if (!attemptId) return;
      const nextOption = mcqAnswers[qId] === optionKey ? null : optionKey;
      setMcqAnswers((prev) => {
        const copy = { ...prev };
        if (nextOption) copy[qId] = nextOption;
        else delete copy[qId];
        return copy;
      });
      setSaveStatus('saving');
      try {
        const res = await fetch(`/api/student/mcq/${testId}/answer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            attemptId,
            questionId: qId,
            selectedOption: nextOption,
          }),
        });
        if (res.ok) {
          setSaveStatus('saved');
          setLastSavedTimestamp(Date.now());
        } else {
          setSaveStatus('unsaved');
        }
      } catch {
        setSaveStatus('unsaved');
      }
    },
    [attemptId, mcqAnswers, testId]
  );

  // Relative autosave time label updater
  useEffect(() => {
    const timer = setInterval(() => {
      if (saveStatus === 'saving') {
        setLastSavedText('Saving...');
        return;
      }
      const elapsedSeconds = Math.floor((Date.now() - lastSavedTimestamp) / 1000);
      if (elapsedSeconds <= 3) {
        setLastSavedText('● Saved just now');
      } else {
        setLastSavedText(`● Saved ${elapsedSeconds} seconds ago`);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [lastSavedTimestamp, saveStatus]);

  // Helper to persist draft code and selected language to server
  const saveCodeToServer = useCallback(
    async (
      qId: string,
      codeToSave: string,
      lang?: SupportedLanguage | null,
      codeByLang?: Record<string, string>
    ) => {
      setSaveStatus('saving');
      try {
        await fetch('/api/exam/save-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            attemptId: attemptId || `att-${testId}`,
            questionId: qId,
            studentId: user?.id || 'candidate',
            code: codeToSave,
            languageId: lang?.id ?? savedLanguageMetaByQuestion[qId]?.languageId ?? undefined,
            languageKey: lang?.key ?? savedLanguageMetaByQuestion[qId]?.languageKey ?? 'python',
            codeByLanguage: codeByLang || codeByQuestionAndLanguage[qId] || undefined,
          }),
        });
        setSaveStatus('saved');
        setLastSavedTimestamp(Date.now());
      } catch {
        setSaveStatus('saved');
      }
    },
    [attemptId, testId, user, codeByQuestionAndLanguage, savedLanguageMetaByQuestion]
  );

  // Periodic Auto-save every 20 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      if (!currentQuestion) return;
      const qMap = codeByQuestionAndLanguage[currentQuestion.id] || {};
      const hasContent = currentCode.length > 0 || Object.keys(qMap).length > 0;
      if (hasContent) {
        saveCodeToServer(currentQuestion.id, currentCode, activeLanguage, qMap);
      }
    }, 20000);
    return () => clearInterval(interval);
  }, [currentQuestion, currentCode, activeLanguage, codeByQuestionAndLanguage, saveCodeToServer]);

  // Code editor change (scoped to active question + active language)
  const handleCodeChange = (newCode: string) => {
    if (!currentQuestion) return;
    setCodeByQuestionAndLanguage((prev) => ({
      ...prev,
      [currentQuestion.id]: {
        ...(prev[currentQuestion.id] || {}),
        [activeLanguageKey]: newCode,
      },
    }));
    setSaveStatus('unsaved');
  };

  // Switch programming language without losing previously written code
  const handleSelectLanguage = (nextLang: SupportedLanguage) => {
    if (!currentQuestion || isRunning || isSubmitting) return;
    const qId = currentQuestion.id;
    const existingQMap = codeByQuestionAndLanguage[qId] || {};
    const preservedCurrent =
      existingQMap[activeLanguageKey] !== undefined ? existingQMap[activeLanguageKey] : currentCode;
    const nextCode =
      existingQMap[nextLang.key] !== undefined
        ? existingQMap[nextLang.key]
        : getStarterCodeForLanguage(currentQuestion, nextLang);

    const updatedQMap: Record<string, string> = {
      ...existingQMap,
      [activeLanguageKey]: preservedCurrent,
      [nextLang.key]: nextCode,
    };

    setCodeByQuestionAndLanguage((prev) => ({
      ...prev,
      [qId]: updatedQMap,
    }));
    setSelectedLanguageByQuestion((prev) => ({
      ...prev,
      [qId]: nextLang.id,
    }));
    setSavedLanguageMetaByQuestion((prev) => ({
      ...prev,
      [qId]: { languageId: nextLang.id, languageKey: nextLang.key },
    }));
    setLastRunResult(null);
    saveCodeToServer(qId, nextCode, nextLang, updatedQMap);
  };

  // Change question handler
  const handleSelectQuestion = (index: number) => {
    if (currentQuestion) {
      const qMap = codeByQuestionAndLanguage[currentQuestion.id] || {};
      if (currentCode || Object.keys(qMap).length > 0) {
        saveCodeToServer(currentQuestion.id, currentCode, activeLanguage, qMap);
      }
    }
    setCurrentQIndex(index);
    setLastRunResult(null);

    // Notify telemetry heartbeat so invigilator monitor reflects active question order
    sendPresenceHeartbeat({
      active_assessment_id: testId,
      current_question_index: index,
      total_questions: questions.length,
    });

    if (user && questions[index]) {
      recordActivityLog({
        id: `act-${Date.now()}`,
        attempt_id: attemptId || undefined,
        student_id: user.id,
        event_type: 'QUESTION_VIEWED',
        details: {
          testId,
          questionIndex: index + 1,
          totalQuestions: questions.length,
          questionId: questions[index]?.id,
          questionTitle: questions[index]?.title,
        },
        created_at: new Date().toISOString(),
      });
    }
  };

  // Poll opaque jobId via POST /api/code/status until completion or failure
  const pollExecutionStatus = useCallback(
    async (
      jobId: string,
      isSubmission: boolean
    ): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> => {
      const maxAttempts = 120; // ~90s at 750ms interval
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (!mountedRef.current) {
          return { ok: false, status: 499, data: { error: 'Cancelled' } };
        }
        await new Promise((r) => setTimeout(r, 750));
        if (!mountedRef.current) {
          return { ok: false, status: 499, data: { error: 'Cancelled' } };
        }

        try {
          const pollRes = await fetch('/api/code/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jobId }),
          });
          const pollData = await pollRes.json().catch(() => ({}));

          if (pollRes.status === 202 || pollData.pending) {
            setLastRunResult({
              status: 'PENDING',
              isPending: true,
              isSubmission,
              language: activeLanguageKey,
            });
            continue;
          }

          return { ok: pollRes.ok, status: pollRes.status, data: pollData };
        } catch {
          return {
            ok: false,
            status: 503,
            data: {
              isExecutionServiceError: true,
              error: 'Network interruption while checking execution status. Your code is preserved. Please retry.',
            },
          };
        }
      }

      return {
        ok: false,
        status: 503,
        data: {
          isExecutionServiceError: true,
          error: 'Execution is taking longer than expected. Your code is preserved. Please retry.',
        },
      };
    },
    [activeLanguageKey]
  );

  // Run Code (runs on public sample test cases or custom input)
  const handleRunCode = async (customInput?: string) => {
    if (!currentQuestion || inFlightActionRef.current) return;
    inFlightActionRef.current = true;
    lastActionRef.current = { type: 'run', customInput };
    setIsRunning(true);
    const code = currentCode;

    try {
      const isCustom = customInput !== undefined;

      // Preserve Pyodide custom-input execution ONLY when legacy Python-only provider is active
      if (isCustom && executionProvider === 'legacy_runner' && activeLanguageKey === 'python') {
        const local = await runInBrowser(code, customInput, currentQuestion.time_limit_ms || 2000);
        if (local) {
          setLastRunResult({
            status: local.status,
            stdout: local.stdout,
            stderr: local.stderr,
            timeMs: local.timeMs,
            isSubmission: false,
            language: 'python',
          });
          return;
        }
      }

      let res = await fetch('/api/code/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          isCustom,
          customInput: isCustom ? customInput : undefined,
          timeLimitMs: currentQuestion.time_limit_ms,
          questionId: currentQuestion.id,
          attemptId: attemptId || undefined,
          languageId: activeLanguage?.id,
          language: activeLanguageKey,
        }),
      });

      let data: Record<string, unknown> = await res.json().catch(() => ({}));

      if (res.status === 202 && data.pending && typeof data.jobId === 'string') {
        setLastRunResult({
          status: 'PENDING',
          isPending: true,
          isSubmission: false,
          language: activeLanguageKey,
        });
        const polled = await pollExecutionStatus(data.jobId, false);
        res = { ok: polled.ok, status: polled.status } as Response;
        data = polled.data;
      }

      if (!res.ok) {
        const isServiceErr = res.status === 503 || Boolean(data.isExecutionServiceError);
        setLastRunResult({
          status:
            res.status === 403
              ? 'Access Denied (403)'
              : isServiceErr
              ? 'Service Unavailable'
              : 'Execution Error',
          stderr: typeof data.error === 'string' ? data.error : 'Execution rejected by server.',
          isServiceError: isServiceErr,
          isSubmission: false,
          language: activeLanguageKey,
        });
        return;
      }

      setLastRunResult({
        status: typeof data.status === 'string' ? data.status : 'Executed',
        stdout: typeof data.stdout === 'string' ? data.stdout : '',
        stderr: typeof data.stderr === 'string' ? data.stderr : '',
        compile_output: typeof data.compile_output === 'string' ? data.compile_output : null,
        timeMs: typeof data.timeMs === 'number' ? data.timeMs : undefined,
        memoryKb: typeof data.memoryKb === 'number' ? data.memoryKb : undefined,
        passedCases: typeof data.passedCases === 'number' ? data.passedCases : undefined,
        totalCases: typeof data.totalCases === 'number' ? data.totalCases : undefined,
        caseResults: Array.isArray(data.caseResults) ? (data.caseResults as TestCaseResult[]) : undefined,
        isSubmission: false,
        language: typeof data.language === 'string' ? data.language : activeLanguageKey,
      });
    } catch {
      setLastRunResult({
        status: 'Service Unavailable',
        stderr: 'Network failure connecting to execution service. Your code is preserved. Please try again.',
        isServiceError: true,
        isSubmission: false,
      });
    } finally {
      inFlightActionRef.current = false;
      if (mountedRef.current) {
        setIsRunning(false);
      }
    }
  };

  // Submit Code (evaluates against all public + hidden test cases on server and assigns score)
  const handleSubmitCode = async () => {
    if (!currentQuestion || inFlightActionRef.current) return;
    inFlightActionRef.current = true;
    lastActionRef.current = { type: 'submit' };
    setIsSubmitting(true);
    const code = currentCode;

    try {
      let res = await fetch('/api/code/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: currentQuestion.id,
          code,
          attemptId: attemptId || `att-${testId}`,
          languageId: activeLanguage?.id,
          language: activeLanguageKey,
        }),
      });

      let data: Record<string, unknown> = await res.json().catch(() => ({}));

      if (res.status === 202 && data.pending && typeof data.jobId === 'string') {
        setLastRunResult({
          status: 'PENDING',
          isPending: true,
          isSubmission: true,
          language: activeLanguageKey,
        });
        const polled = await pollExecutionStatus(data.jobId, true);
        res = { ok: polled.ok, status: polled.status } as Response;
        data = polled.data;
      }

      if (!res.ok || !data.success) {
        const isServiceErr =
          res.status === 503 || Boolean(data.isExecutionServiceError) || Boolean(data.isInfrastructureError);
        const isDup = res.status === 409;
        setLastRunResult({
          status:
            res.status === 403
              ? 'Access Denied (403)'
              : isDup
              ? data.duplicateInProgress
                ? 'Submission In Progress'
                : 'Duplicate Submission'
              : isServiceErr
              ? 'Service Unavailable'
              : 'Submission Error',
          stderr: typeof data.error === 'string' ? data.error : 'Submission rejected by server.',
          isServiceError: isServiceErr,
          isSubmission: true,
          language: activeLanguageKey,
        });
        return;
      }

      const subStatus = typeof data.status === 'string' ? data.status : undefined;
      const passedCases = typeof data.testCasesPassed === 'number' ? data.testCasesPassed : undefined;
      const totalCases = typeof data.totalTestCases === 'number' ? data.totalTestCases : undefined;
      const score = typeof data.score === 'number' ? data.score : undefined;

      setLastRunResult({
        status: subStatus,
        passedCases,
        totalCases,
        caseResults: Array.isArray(data.results) ? (data.results as TestCaseResult[]) : undefined,
        compile_output: typeof data.compile_output === 'string' ? data.compile_output : null,
        stderr: typeof data.stderr === 'string' ? data.stderr : null,
        score,
        timeMs: typeof data.executionTimeMs === 'number' ? data.executionTimeMs : undefined,
        memoryKb: typeof data.memoryKb === 'number' ? data.memoryKb : undefined,
        isSubmission: true,
        language: typeof data.language === 'string' ? data.language : activeLanguageKey,
      });

      if (subStatus === 'Accepted' || (passedCases && totalCases && passedCases === totalCases)) {
        setSolvedQuestions((prev) => ({ ...prev, [currentQuestion.id]: true }));
      }
      if (score !== undefined) {
        setQuestionScores((prev) => ({ ...prev, [currentQuestion.id]: score }));
      }
    } catch {
      setLastRunResult({
        status: 'Service Unavailable',
        stderr: 'Network failure reaching evaluation server. Your code is preserved and you were not penalized.',
        isServiceError: true,
        isSubmission: true,
      });
    } finally {
      inFlightActionRef.current = false;
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handleRetryLastAction = () => {
    const last = lastActionRef.current;
    if (!last) {
      loadSupportedLanguages();
      return;
    }
    if (last.type === 'submit') {
      handleSubmitCode();
    } else {
      handleRunCode(last.customInput);
    }
  };

  // Finalize & Submit Test (manual or when timer expires)
  const handleFinalizeTest = useCallback(
    async (isAutoSubmit = false) => {
      if (isAutoSubmit) {
        if (autoSubmitTriggeredRef.current) return;
        autoSubmitTriggeredRef.current = true;
      }

      const realAttemptId = attemptId || `att-${testId}-${user?.register_number || 'candidate'}`;

      try {
        const res = await fetch('/api/exam/submit-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            attemptId: realAttemptId,
            studentId: user?.id,
            testId,
            isAutoSubmit,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (data.terminated) {
            router.replace(`/student/test/${testId}/result`);
            return;
          }
          if (!isAutoSubmit) {
            alert(data.error || 'Failed to submit test. All questions must be answered before submitting.');
          }
          return;
        }
      } catch (err) {
        console.warn('Finalize test warning:', err);
      }

      router.push(`/student/test/${testId}/result`);
    },
    [attemptId, testId, user?.id, user?.register_number, router]
  );

  // Re-sync countdown from server ends_at on tab focus/visibility and auto-submit if already expired
  useEffect(() => {
    if (!endsAt || !test || test.test_type === 'mcq') return;

    const syncFromServerDeadline = () => {
      const remaining = computeRemainingSecondsFromEndsAt(endsAt, test.duration_minutes || 60);
      setRemainingTimerSeconds(remaining);
      if (remaining <= 0 && attemptId && !autoSubmitTriggeredRef.current) {
        void handleFinalizeTest(true);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncFromServerDeadline();
      }
    };

    window.addEventListener('focus', syncFromServerDeadline);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    let expiryTimeout: ReturnType<typeof setTimeout> | null = null;
    if (remainingTimerSeconds !== null && remainingTimerSeconds <= 0 && attemptId && !autoSubmitTriggeredRef.current) {
      expiryTimeout = setTimeout(() => {
        void handleFinalizeTest(true);
      }, 0);
    }

    return () => {
      window.removeEventListener('focus', syncFromServerDeadline);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      if (expiryTimeout) clearTimeout(expiryTimeout);
    };
  }, [endsAt, test, attemptId, remainingTimerSeconds, handleFinalizeTest]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-[#F7F9FC] flex flex-col items-center justify-center text-slate-900 space-y-4">
        <Loader2 className="w-10 h-10 text-indigo-600 animate-spin" />
        <p className="text-sm font-semibold text-slate-600">Loading Assessment Environment...</p>
      </div>
    );
  }

  // Display specific server-side errors (e.g. 403 Academic Year Mismatch, 400 Insufficient Questions Pool)
  if (errorMessage) {
    const is403 = errorMessage.status === 403;
    const is400 = errorMessage.status === 400;

    return (
      <div className="fixed inset-0 bg-[#F7F9FC] flex items-center justify-center p-4 z-50">
        <div className="glass-card rounded-3xl max-w-lg w-full p-8 space-y-6 shadow-xl border border-slate-200/90 bg-white text-center">
          <div
            className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center ${
              is403
                ? 'bg-rose-100 text-rose-600'
                : is400
                ? 'bg-amber-100 text-amber-600'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {is403 ? (
              <Lock className="w-8 h-8" />
            ) : is400 ? (
              <AlertTriangle className="w-8 h-8" />
            ) : (
              <Shield className="w-8 h-8" />
            )}
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold bg-slate-100 text-slate-700">
              <span>HTTP {errorMessage.status}</span>
              <span>•</span>
              <span>{is403 ? 'ACCESS DENIED' : is400 ? 'REQUIREMENT NOT MET' : 'ERROR'}</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              {is403
                ? 'Academic Year Restriction'
                : is400
                ? 'Assessment Pool Notice'
                : 'Unable to Load Assessment'}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed max-w-md mx-auto">
              {errorMessage.text}
            </p>
          </div>

          <div className="pt-2 flex justify-center gap-3">
            <button
              onClick={() => router.push('/student/assessments')}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold transition shadow-md shadow-indigo-600/20"
            >
              Return to My Assessments
            </button>
          </div>
        </div>
      </div>
    );
  }

  // If this is an MCQ assessment, render dedicated high-performance MCQ assessment view
  if (test?.test_type === 'mcq') {
    return (
      <McqAssessmentView
        test={test}
        attemptId={attemptId}
        endsAt={endsAt}
        questions={questions as any}
        initialAnswers={initialAnswers}
      />
    );
  }

  if (questions.length === 0 || !currentQuestion) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16">
        <EmptyState
          icon={FileCode}
          title="No questions available for this assessment"
          description="The examination coordinator has not linked any questions to this assessment yet. Please contact the invigilator."
          actionText="Return to Assessments"
          actionHref="/student/assessments"
        />
      </div>
    );
  }

  const solvedCount = questions.filter(
    (q) => Boolean(solvedQuestions[q.id]) || (q.question_type === 'mcq' && Boolean(mcqAnswers[q.id]))
  ).length;
  const answeredCount = questions.filter((q) => {
    if (q.question_type === 'mcq') {
      return Boolean(mcqAnswers[q.id]);
    }
    const qMap = codeByQuestionAndLanguage[q.id] || {};
    const hasWrittenCode = Object.values(qMap).some((v) => v.trim().length > 0);
    return hasWrittenCode || solvedQuestions[q.id] || questionScores[q.id] !== undefined;
  }).length;
  const isAllAnswered = answeredCount === questions.length && questions.length > 0;
  const progressPercent = Math.round((solvedCount / questions.length) * 100);

  return (
    <div className="fixed inset-0 bg-[#F7F9FC] flex flex-col z-30 select-none overflow-hidden font-sans">
      {/* Anti-Cheating Fullscreen Enforcement and Warning Modals */}
      <ExamGuardModal
        isFullscreen={examGuard.isFullscreen}
        warningMessage={examGuard.warningMessage}
        showWarningModal={examGuard.showWarningModal}
        tabSwitchCount={examGuard.tabSwitchCount}
        fullscreenExitCount={examGuard.fullscreenExitCount}
        copyPasteCount={examGuard.copyPasteCount}
        onRequestFullscreen={examGuard.requestFullscreen}
        onDismissWarning={examGuard.dismissWarning}
        isTerminated={examGuard.isTerminated || initialAnswers?.status === 'terminated'}
        terminationReason={examGuard.terminationReason}
        onViewScorecard={() => router.replace(`/student/test/${testId}/result`)}
      />

      {/* TOP NAVIGATION BAR */}
      <header className="h-14 bg-white/95 border-b border-slate-200/90 px-4 flex items-center justify-between flex-shrink-0 backdrop-blur-md shadow-xs">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center p-1 shrink-0 shadow-xs">
              <img
                src="/jit-logo.png"
                alt="Jansons Institute of Technology Crest"
                className="w-full h-full object-contain filter drop-shadow-sm"
              />
            </div>
            <div>
              <span className="font-black text-sm text-slate-900">{test?.title || 'JIT Assessment'}</span>
              <p className="text-[10px] text-slate-500 font-mono">
                {user?.register_number} • {user?.full_name}
              </p>
            </div>
          </div>

          {/* Question Selector Bubbles */}
          <div className="hidden md:flex items-center gap-1.5 pl-4 border-l border-slate-200">
            {questions.map((q, idx) => {
              const isCurrent = currentQIndex === idx;
              const isSolved = solvedQuestions[q.id];
              const isAttempted = questionScores[q.id] !== undefined;

              return (
                <button
                  key={q.id}
                  onClick={() => handleSelectQuestion(idx)}
                  className={`w-7 h-7 rounded-lg text-xs font-mono font-bold transition flex items-center justify-center ${
                    isCurrent
                      ? 'ring-2 ring-indigo-500 bg-indigo-600 text-white shadow-xs'
                      : isSolved
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : isAttempted
                      ? 'bg-amber-50 text-amber-700 border border-amber-200'
                      : 'bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200'
                  }`}
                  title={`Question ${idx + 1}: ${q.title}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>

        {/* Center / Progress bar */}
        <div className="hidden lg:flex items-center gap-3">
          <span className="text-xs text-slate-500">Progress: {solvedCount}/{questions.length} Solved</span>
          <div className="w-32 bg-slate-200 rounded-full h-2 overflow-hidden">
            <div
              className="bg-emerald-500 h-full transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Right side: Countdown Timer & End Test */}
        <div className="flex items-center gap-3">
          <TimerBadge
            initialSeconds={remainingTimerSeconds ?? (test?.duration_minutes || 60) * 60}
            onTimeExpire={() => handleFinalizeTest(true)}
          />

          <button
            onClick={() => setShowExitConfirm(true)}
            disabled={!isAllAnswered}
            title={
              !isAllAnswered
                ? `Complete all questions to submit (${answeredCount}/${questions.length} answered)`
                : 'Ready to submit assessment'
            }
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition shadow-xs ${
              isAllAnswered
                ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{isAllAnswered ? 'Finish Test' : `Answered: ${answeredCount} / ${questions.length}`}</span>
          </button>
        </div>
      </header>

      {/* MAIN TWO-PANE WORKSPACE */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-2 p-2 overflow-hidden bg-[#F7F9FC]">
        {/* LEFT PANE: Question Problem Specs (5 cols on desktop) */}
        <div className="lg:col-span-5 h-full overflow-hidden">
          <QuestionPanel
            question={currentQuestion}
            questionNumber={currentQIndex + 1}
            totalQuestions={questions.length}
            solved={Boolean(solvedQuestions[currentQuestion.id])}
          />
        </div>

        {/* RIGHT PANE: MCQ Selector (for MCQ items in 'both' mode) OR Monaco Editor + Console */}
        <div className="lg:col-span-7 h-full flex flex-col gap-2 overflow-hidden">
          {currentQuestion.question_type === 'mcq' ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 flex-1 overflow-y-auto flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <span className="px-2.5 py-1 rounded-full bg-purple-50 border border-purple-200 text-purple-700 font-bold text-[10px] uppercase tracking-wider">
                      Multiple Choice Question ({currentQuestion.marks} Marks)
                    </span>
                    <h3 className="text-base font-bold text-slate-900 mt-2">Select Your Answer</h3>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">{lastSavedText}</span>
                </div>

                <div className="space-y-3">
                  {(['A', 'B', 'C', 'D'] as const).map((optKey) => {
                    const optText =
                      optKey === 'A'
                        ? currentQuestion.option_a
                        : optKey === 'B'
                        ? currentQuestion.option_b
                        : optKey === 'C'
                        ? currentQuestion.option_c
                        : currentQuestion.option_d;
                    if (!optText) return null;
                    const isSelected = mcqAnswers[currentQuestion.id] === optKey;
                    return (
                      <button
                        key={optKey}
                        type="button"
                        onClick={() => handleSelectMcqOption(currentQuestion.id, optKey)}
                        className={`w-full text-left p-4 rounded-2xl border-2 transition flex items-start gap-3 ${
                          isSelected
                            ? 'bg-indigo-50/90 border-indigo-600 shadow-xs'
                            : 'bg-slate-50/70 border-slate-200 hover:border-indigo-300 hover:bg-white'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          {optKey}
                        </span>
                        <span className="text-sm text-slate-800 leading-relaxed font-medium pt-0.5 whitespace-pre-wrap">
                          {optText}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-500 flex items-center justify-between">
                <span>Answers are saved immediately to the server and evaluated on test submission.</span>
                {mcqAnswers[currentQuestion.id] && (
                  <span className="font-mono font-bold text-indigo-700">
                    Selected: Option {mcqAnswers[currentQuestion.id]}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Top Half: Multi-Language Monaco Editor */}
              <div className="flex-[6] min-h-[300px] overflow-hidden">
                <PythonMonacoEditor
                  code={currentCode}
                  onChange={handleCodeChange}
                  starterCode={currentStarterCode}
                  saveStatus={saveStatus}
                  lastSavedText={lastSavedText}
                  languages={languages}
                  selectedLanguage={activeLanguage}
                  onSelectLanguage={handleSelectLanguage}
                  languagesLoading={languagesLoading}
                  languagesUnavailable={languagesUnavailable}
                  onRetryLanguages={loadSupportedLanguages}
                  disabledLanguageSwitch={isRunning || isSubmitting}
                />
              </div>

              {/* Bottom Half: Console & Execution Results */}
              <div className="flex-[4] min-h-[220px] overflow-hidden">
                <ConsolePanel
                  testCases={currentQuestion.test_cases || []}
                  isRunning={isRunning}
                  isSubmitting={isSubmitting}
                  onRunCode={handleRunCode}
                  onSubmitCode={handleSubmitCode}
                  onRetry={handleRetryLastAction}
                  activeLanguageName={activeLanguage?.name}
                  lastRunResult={lastRunResult}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* FOOTER BAR: Next / Prev Question Navigator & Autosave */}
      <footer className="h-10 bg-white/95 border-t border-slate-200/90 px-4 flex items-center justify-between text-xs flex-shrink-0 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleSelectQuestion(Math.max(0, currentQIndex - 1))}
            disabled={currentQIndex === 0}
            className="flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 disabled:opacity-30 text-slate-700 rounded-lg border border-slate-200 transition text-xs shadow-xs"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous Problem</span>
          </button>

          <button
            onClick={() => handleSelectQuestion(Math.min(questions.length - 1, currentQIndex + 1))}
            disabled={currentQIndex === questions.length - 1}
            className="flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 disabled:opacity-30 text-slate-700 rounded-lg border border-slate-200 transition text-xs shadow-xs"
          >
            <span>Next Problem</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-3 text-slate-500 font-mono text-[11px]">
          <span className="text-emerald-700 font-medium">{lastSavedText}</span>
          <span>•</span>
          <span>Security Audit Active</span>
        </div>
      </footer>

      {/* Confirmation modal before final submit */}
      {showExitConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-card rounded-3xl max-w-md w-full p-7 space-y-4 shadow-2xl border border-slate-200/90 bg-white">
            <h3 className="text-lg font-bold text-slate-900">Finalize & Submit Assessment?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              You have answered <strong>{answeredCount} of {questions.length}</strong> questions.
              Once submitted, your answers will be locked, your server completion timestamp will be recorded, and you cannot re-attempt.
            </p>
            {!isAllAnswered && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-semibold">
                Submission Blocked: All {questions.length} questions must have code written before you can submit the assessment.
              </div>
            )}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                onClick={() => setShowExitConfirm(false)}
                className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-medium transition border border-slate-200 shadow-xs"
              >
                Return to Test
              </button>
              <button
                onClick={() => handleFinalizeTest(false)}
                disabled={!isAllAnswered}
                className={`px-5 py-2 text-white rounded-xl text-xs font-semibold transition shadow-md ${
                  isAllAnswered
                    ? 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-600/20'
                    : 'bg-slate-300 text-slate-500 cursor-not-allowed'
                }`}
              >
                {isAllAnswered ? 'Yes, Submit Assessment' : `Answer All (${answeredCount}/${questions.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
