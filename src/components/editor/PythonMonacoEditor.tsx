'use client';

import React, { useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  RotateCcw,
  Check,
  Sparkles,
  Code2,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import type { SupportedLanguage } from '@/lib/execution/types';

interface PythonMonacoEditorProps {
  code: string;
  onChange: (value: string) => void;
  starterCode?: string;
  isReadOnly?: boolean;
  saveStatus?: 'saved' | 'saving' | 'unsaved';
  lastSavedText?: string;
  languages?: SupportedLanguage[];
  selectedLanguage?: SupportedLanguage | null;
  onSelectLanguage?: (language: SupportedLanguage) => void;
  languagesLoading?: boolean;
  languagesUnavailable?: boolean;
  onRetryLanguages?: () => void;
  disabledLanguageSwitch?: boolean;
}

export const PythonMonacoEditor: React.FC<PythonMonacoEditorProps> = ({
  code,
  onChange,
  starterCode,
  isReadOnly = false,
  saveStatus = 'saved',
  lastSavedText = 'All changes saved',
  languages = [],
  selectedLanguage = null,
  onSelectLanguage,
  languagesLoading = false,
  languagesUnavailable = false,
  onRetryLanguages,
  disabledLanguageSwitch = false,
}) => {
  const [fontSize, setFontSize] = useState<number>(14);

  const handleEditorChange = (value: string | undefined) => {
    onChange(value || '');
  };

  const handleReset = () => {
    const langLabel = selectedLanguage?.name || 'current language';
    if (
      starterCode !== undefined &&
      window.confirm(
        `Reset ${langLabel} code to starter template? Your current edits for this language will be replaced.`
      )
    ) {
      onChange(starterCode);
    }
  };

  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = Number(e.target.value);
    const chosen = languages.find((l) => l.id === id);
    if (chosen && onSelectLanguage) {
      onSelectLanguage(chosen);
    }
  };

  const monacoLanguage = selectedLanguage?.monacoLanguage || 'python';

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl overflow-hidden border border-slate-200/90 shadow-sm">
      {/* Editor Header Toolbar */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50/90 border-b border-slate-200/90 text-xs backdrop-blur-md gap-2">
        <div className="flex items-center gap-3 min-w-0">
          {/* Dynamic Verified Language Selector */}
          {languagesLoading ? (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-600 border border-slate-200 rounded-lg font-mono font-medium">
              <Code2 className="w-3.5 h-3.5 animate-pulse" />
              <span>Loading languages...</span>
            </div>
          ) : languages.length > 0 ? (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg font-mono font-medium">
              <Code2 className="w-3.5 h-3.5 shrink-0" />
              {languages.length === 1 || !onSelectLanguage ? (
                <span className="truncate">{selectedLanguage?.name || languages[0].name}</span>
              ) : (
                <select
                  aria-label="Select programming language"
                  value={selectedLanguage?.id ?? languages[0].id}
                  onChange={handleLanguageChange}
                  disabled={isReadOnly || disabledLanguageSwitch}
                  className="bg-transparent text-indigo-700 font-mono font-medium focus:outline-none cursor-pointer disabled:cursor-not-allowed max-w-[230px] truncate"
                >
                  {languages.map((lang) => (
                    <option key={lang.id} value={lang.id} className="text-slate-900 bg-white">
                      {lang.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : languagesUnavailable ? (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg font-mono font-medium">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>Compiler offline</span>
              {onRetryLanguages && (
                <button
                  type="button"
                  onClick={onRetryLanguages}
                  className="ml-1 inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-amber-900 hover:underline"
                  title="Retry loading available languages"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg font-mono font-medium">
              <Code2 className="w-3.5 h-3.5" />
              <span>Code Editor</span>
            </div>
          )}

          <div className="flex items-center gap-1.5 text-slate-500 shrink-0">
            {saveStatus === 'saving' && (
              <span className="flex items-center gap-1.5 text-amber-600 animate-pulse font-medium text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                Saving...
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="flex items-center gap-1.5 text-emerald-600 font-medium text-[11px]">
                <Check className="w-3.5 h-3.5" />
                {lastSavedText}
              </span>
            )}
            {saveStatus === 'unsaved' && (
              <span className="flex items-center gap-1.5 text-slate-400 text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                Unsaved changes
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Font size zoom */}
          <div className="flex items-center gap-1 bg-white rounded-lg px-1.5 py-0.5 border border-slate-200 shadow-xs">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(12, s - 1))}
              className="p-1 text-slate-500 hover:text-slate-900 transition"
              title="Decrease font size"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <span className="text-[11px] font-mono text-slate-700 px-1">{fontSize}px</span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(22, s + 1))}
              className="p-1 text-slate-500 hover:text-slate-900 transition"
              title="Increase font size"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
          </div>

          {/* Reset starter code */}
          {starterCode !== undefined && starterCode.length > 0 && !isReadOnly && (
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1 px-2.5 py-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition border border-slate-200 text-xs shadow-xs"
              title="Reset to starter code"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Monaco Code Editor */}
      <div className="flex-1 w-full relative">
        <Editor
          height="100%"
          language={monacoLanguage}
          theme="vs"
          value={code}
          onChange={handleEditorChange}
          options={{
            readOnly: isReadOnly,
            fontSize,
            fontFamily: "var(--font-mono, 'Fira Code', 'Cascadia Code', Consolas, monospace)",
            minimap: { enabled: false },
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            tabSize: 4,
            insertSpaces: true,
            automaticLayout: true,
            padding: { top: 12, bottom: 12 },
            renderLineHighlight: 'all',
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            smoothScrolling: true,
          }}
          loading={
            <div className="flex items-center justify-center h-full text-slate-500 gap-2">
              <Sparkles className="w-4 h-4 animate-spin text-indigo-600" />
              <span>Loading Monaco Code Editor...</span>
            </div>
          }
        />
      </div>
    </div>
  );
};
