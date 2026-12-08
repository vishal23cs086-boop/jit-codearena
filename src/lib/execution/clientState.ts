// ==============================================================================
// Code Arena - Client Multi-Language State & Hydration Helpers
// ==============================================================================

import type { Question } from '@/types';
import type { SupportedLanguage } from './types';

export interface SavedLanguageMeta {
  languageId?: number | null;
  languageKey?: string | null;
}

export interface HydratedQuestionCodeState {
  codeByQuestionAndLanguage: Record<string, Record<string, string>>;
  savedLanguageMetaByQuestion: Record<string, SavedLanguageMeta>;
}

/**
 * Hydrates per-question and per-language code maps from server-saved
 * `test_attempts.answers`, maintaining backward compatibility with legacy
 * string or `{ code }` Python saves.
 */
export function hydrateQuestionCodeState(
  questions: Question[],
  rawSavedAnswers: unknown
): HydratedQuestionCodeState {
  const savedAnswers =
    rawSavedAnswers && typeof rawSavedAnswers === 'object' && !Array.isArray(rawSavedAnswers)
      ? (rawSavedAnswers as Record<string, unknown>)
      : {};

  const codeByQuestionAndLanguage: Record<string, Record<string, string>> = {};
  const savedLanguageMetaByQuestion: Record<string, SavedLanguageMeta> = {};

  for (const q of questions) {
    const langMap: Record<string, string> = {};
    const entry = savedAnswers[q.id];

    if (typeof entry === 'string') {
      langMap.python = entry;
      savedLanguageMetaByQuestion[q.id] = { languageKey: 'python' };
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const savedKey =
        typeof obj.language_key === 'string' && obj.language_key.trim()
          ? obj.language_key.trim()
          : 'python';
      const savedId =
        typeof obj.language_id === 'number' && Number.isInteger(obj.language_id)
          ? obj.language_id
          : null;

      if (obj.code_by_language && typeof obj.code_by_language === 'object') {
        for (const [k, v] of Object.entries(obj.code_by_language as Record<string, unknown>)) {
          if (typeof v === 'string') {
            langMap[k] = v;
          }
        }
      }

      if (typeof obj.code === 'string' && langMap[savedKey] === undefined) {
        langMap[savedKey] = obj.code;
      }

      savedLanguageMetaByQuestion[q.id] = {
        languageId: savedId,
        languageKey: savedKey,
      };
    } else if (q.starter_code && q.starter_code.trim()) {
      langMap.python = q.starter_code;
    }

    codeByQuestionAndLanguage[q.id] = langMap;
  }

  return { codeByQuestionAndLanguage, savedLanguageMetaByQuestion };
}

/**
 * Returns the starter code for a given question and verified language.
 * Question-level `starter_code` is used for Python (its historical language);
 * other languages use their clean verified starter template.
 */
export function getStarterCodeForLanguage(
  question: Question | null | undefined,
  language: SupportedLanguage | null | undefined
): string {
  if (!language) {
    return question?.starter_code || '';
  }
  if (language.key === 'python' && question?.starter_code && question.starter_code.trim()) {
    return question.starter_code;
  }
  return language.starterCode || '';
}

/**
 * Resolves the active verified language for a question.
 */
export function resolveActiveLanguageForQuestion(
  questionId: string,
  languages: SupportedLanguage[],
  selectedByQuestion: Record<string, number>,
  savedMetaByQuestion: Record<string, SavedLanguageMeta>
): SupportedLanguage | null {
  if (!languages.length) return null;

  const selectedId = selectedByQuestion[questionId];
  if (selectedId !== undefined) {
    const found = languages.find((l) => l.id === selectedId);
    if (found) return found;
  }

  const meta = savedMetaByQuestion[questionId];
  if (meta?.languageId !== undefined && meta.languageId !== null) {
    const found = languages.find((l) => l.id === meta.languageId);
    if (found) return found;
  }
  if (meta?.languageKey) {
    const found = languages.find((l) => l.key === meta.languageKey);
    if (found) return found;
  }

  return languages.find((l) => l.key === 'python') || languages[0];
}

/**
 * Retrieves the student's current source code for a specific (question, language),
 * falling back to that language's starter template if not yet edited.
 */
export function getCodeForQuestionLanguage(
  question: Question | null | undefined,
  language: SupportedLanguage | null | undefined,
  codeMap: Record<string, Record<string, string>>
): string {
  if (!question) return '';
  const qMap = codeMap[question.id] || {};
  const key = language?.key || 'python';
  if (qMap[key] !== undefined) {
    return qMap[key];
  }
  return getStarterCodeForLanguage(question, language);
}

/**
 * Computes non-negative remaining seconds from server-authoritative `ends_at`.
 * Falls back to `fallbackMinutes * 60` only when `ends_at` is absent or invalid.
 */
export function computeRemainingSecondsFromEndsAt(
  endsAt?: string | null,
  fallbackMinutes = 60,
  nowMs: number = Date.now()
): number {
  if (endsAt && typeof endsAt === 'string') {
    const endMs = new Date(endsAt).getTime();
    if (Number.isFinite(endMs)) {
      return Math.max(0, Math.floor((endMs - nowMs) / 1000));
    }
  }
  const safeMinutes = Number.isFinite(Number(fallbackMinutes)) && Number(fallbackMinutes) > 0
    ? Number(fallbackMinutes)
    : 60;
  return Math.max(0, Math.round(safeMinutes * 60));
}
