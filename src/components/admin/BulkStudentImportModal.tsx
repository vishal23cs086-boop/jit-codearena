'use client';

import React, { useState, useRef } from 'react';
import {
  X,
  Upload,
  Download,
  FileSpreadsheet,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  ValidatedStudentImportRow,
  BulkImportPreviewSummary,
} from '@/lib/students/bulkImport';

const STUDENT_DEPARTMENTS = ['CSE', 'AI&DS', 'CSBS', 'ECE', 'MECH', 'CIVIL'] as const;
const ACADEMIC_YEARS = [1, 2, 3, 4] as const;

interface BulkStudentImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (message: string) => void;
}

export const BulkStudentImportModal: React.FC<BulkStudentImportModalProps> = ({
  isOpen,
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rows, setRows] = useState<ValidatedStudentImportRow[]>([]);
  const [summary, setSummary] = useState<BulkImportPreviewSummary | null>(null);
  const [duplicateMode, setDuplicateMode] = useState<'skip' | 'update'>('skip');
  const [confirmedCheck, setConfirmedCheck] = useState(false);

  if (!isOpen) return null;

  const resetState = () => {
    setSelectedFileName('');
    setRows([]);
    setSummary(null);
    setErrorMsg(null);
    setDuplicateMode('skip');
    setConfirmedCheck(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (parsing || confirming) return;
    resetState();
    onClose();
  };

  const handleDownloadTemplate = (format: 'xlsx' | 'csv' | 'pdf') => {
    window.open(`/api/admin/students/template?format=${format}`, '_blank', 'noopener');
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setErrorMsg(null);
    setSelectedFileName(file.name);
    setConfirmedCheck(false);
    setParsing(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/admin/students/bulk-import/preview', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json()) as {
        success: boolean;
        error?: string;
        rows?: ValidatedStudentImportRow[];
        summary?: BulkImportPreviewSummary;
      };
      if (!res.ok || !json.success || !json.rows) {
        setRows([]);
        setSummary(null);
        setErrorMsg(json.error || 'Failed to parse uploaded file.');
        return;
      }
      setRows(json.rows);
      setSummary(json.summary || null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error reading uploaded file.');
    } finally {
      setParsing(false);
    }
  };

  const runServerRevalidation = async (candidateRows: ValidatedStudentImportRow[]) => {
    setRevalidating(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/students/bulk-import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: candidateRows.map((r) => ({
            row_number: r.row_number,
            full_name: r.full_name,
            register_number: r.register_number,
            department: r.department,
            year: r.year,
            section: r.section,
            email: r.email,
            phone: r.phone,
            password: r.password,
          })),
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        error?: string;
        rows?: ValidatedStudentImportRow[];
        summary?: BulkImportPreviewSummary;
      };
      if (!res.ok || !json.success || !json.rows) {
        setErrorMsg(json.error || 'Validation failed.');
        return null;
      }
      setRows(json.rows);
      setSummary(json.summary || null);
      return json;
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Validation request failed.');
      return null;
    } finally {
      setRevalidating(false);
    }
  };

  const updateRowField = (
    idx: number,
    field: 'full_name' | 'register_number' | 'department' | 'year' | 'section' | 'email',
    value: string | number
  ) => {
    setConfirmedCheck(false);
    setRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const base = {
          ...row,
          duplicate_in_file: false,
          exists_in_db: false,
          errors: [],
          warnings: [],
        };
        if (field === 'year') {
          const yr = Number(value);
          return { ...base, year: yr >= 1 && yr <= 4 ? yr : null };
        }
        if (field === 'register_number') {
          return { ...base, register_number: String(value).toUpperCase() };
        }
        return { ...base, [field]: String(value) };
      })
    );
  };

  const handleRemoveRow = (idx: number) => {
    const next = rows.filter((_, i) => i !== idx);
    setRows(next);
    if (next.length > 0) {
      void runServerRevalidation(next);
    } else {
      setSummary(null);
    }
  };

  const handleAddEmptyRow = () => {
    const nextNum = rows.length > 0 ? Math.max(...rows.map((r) => r.row_number)) + 1 : 1;
    const newRow: ValidatedStudentImportRow = {
      row_number: nextNum,
      full_name: '',
      register_number: '',
      department: 'CSE',
      year: 2,
      section: 'A',
      email: '',
      phone: '',
      status: 'invalid',
      errors: ['Student Name is required', 'Roll Number is required'],
      warnings: [],
      duplicate_in_file: false,
      exists_in_db: false,
    };
    setRows((prev) => [...prev, newRow]);
    setConfirmedCheck(false);
  };

  const handleConfirmImport = async () => {
    if (!confirmedCheck || rows.length === 0) return;
    setErrorMsg(null);
    setConfirming(true);
    try {
      // Re-validate first so inline edits are strictly checked before insert
      const latest = await runServerRevalidation(rows);
      const finalRows = latest?.rows || rows;

      const res = await fetch('/api/admin/students/bulk-import/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: true,
          duplicateMode,
          rows: finalRows.map((r) => ({
            row_number: r.row_number,
            full_name: r.full_name,
            register_number: r.register_number,
            department: r.department,
            year: r.year,
            section: r.section,
            email: r.email,
            phone: r.phone,
            password: r.password,
          })),
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Import failed. Please review highlighted rows.');
        return;
      }

      const msg = json.message || 'Students imported successfully.';
      resetState();
      onImported(msg);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error during import.');
    } finally {
      setConfirming(false);
    }
  };

  const actionableCount = rows.filter((r) => {
    const hasCore =
      r.full_name.trim().length >= 2 &&
      /^[A-Z0-9_-]{3,24}$/.test(r.register_number.trim().toUpperCase()) &&
      (STUDENT_DEPARTMENTS as readonly string[]).includes(r.department) &&
      typeof r.year === 'number' &&
      r.year >= 1 &&
      r.year <= 4;
    if (!hasCore || r.duplicate_in_file) return false;
    if (r.exists_in_db && duplicateMode !== 'update') return false;
    return true;
  }).length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-6xl w-full border border-slate-200 overflow-hidden my-4 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="bg-linear-to-r from-indigo-700 via-indigo-600 to-blue-700 px-6 py-5 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/15 rounded-2xl">
              <FileSpreadsheet className="w-6 h-6 text-white" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold">Bulk Student Import (Excel, CSV &amp; PDF)</h3>
              <p className="text-indigo-100 text-xs mt-0.5">
                Upload a student roster, preview &amp; edit rows, resolve duplicates, and confirm before saving to Turso.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="text-white/80 hover:text-white p-2 rounded-xl hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Templates & Upload Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Downloadable Templates */}
            <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                1. Download Sample Templates
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Includes required columns: <strong>Student Name</strong>, <strong>Roll Number</strong>,{' '}
                <strong>Department</strong> (CSE, AI&amp;DS, CSBS), and <strong>Year</strong> (1–4).
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadTemplate('xlsx')}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadTemplate('pdf')}
                  className="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Sample PDF (.pdf)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadTemplate('csv')}
                  className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample CSV (.csv)</span>
                </button>
              </div>
            </div>

            {/* File Upload Box */}
            <div className="lg:col-span-7 bg-indigo-50/50 border-2 border-dashed border-indigo-200 rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-indigo-950 uppercase tracking-wider">
                    2. Upload Student Roster (.xlsx, .csv, .pdf)
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Default password for imported accounts is the student&apos;s Roll Number (hashed with PBKDF2).
                  </p>
                </div>
                {selectedFileName && (
                  <span className="px-2.5 py-1 bg-white border border-indigo-200 rounded-lg text-[11px] font-mono text-indigo-700 truncate max-w-[200px]">
                    {selectedFileName}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv,.pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,application/pdf"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {parsing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  <span>{parsing ? 'Parsing & Validating...' : 'Choose Excel / CSV / PDF File'}</span>
                </button>

                {rows.length > 0 && (
                  <button
                    type="button"
                    disabled={revalidating}
                    onClick={() => void runServerRevalidation(rows)}
                    className="px-3.5 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${revalidating ? 'animate-spin' : ''}`} />
                    <span>Re-Validate Edits</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAddEmptyRow}
                  className="px-3 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ml-auto"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Row</span>
                </button>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 flex items-center gap-2.5 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Summary KPIs & Duplicate Handling */}
          {summary && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Total Rows</span>
                  <span className="text-xl font-black text-slate-900">{summary.total}</span>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3">
                  <span className="text-[10px] font-bold uppercase text-emerald-600 block">Valid New</span>
                  <span className="text-xl font-black text-emerald-700">{summary.valid}</span>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3">
                  <span className="text-[10px] font-bold uppercase text-amber-600 block">In-File Duplicates</span>
                  <span className="text-xl font-black text-amber-700">{summary.duplicatesInFile}</span>
                </div>
                <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3">
                  <span className="text-[10px] font-bold uppercase text-blue-600 block">Existing in DB</span>
                  <span className="text-xl font-black text-blue-700">{summary.duplicatesInDb}</span>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3">
                  <span className="text-[10px] font-bold uppercase text-rose-600 block">Invalid Rows</span>
                  <span className="text-xl font-black text-rose-700">{summary.invalid}</span>
                </div>
              </div>

              {summary.duplicatesInDb > 0 && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <span className="text-blue-900 font-medium">
                    <strong>{summary.duplicatesInDb}</strong> roll number(s) already exist in the database:
                  </span>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-blue-950">
                      <input
                        type="radio"
                        name="duplicateMode"
                        checked={duplicateMode === 'skip'}
                        onChange={() => setDuplicateMode('skip')}
                      />
                      <span>Skip existing records (recommended)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-blue-950">
                      <input
                        type="radio"
                        name="duplicateMode"
                        checked={duplicateMode === 'update'}
                        onChange={() => setDuplicateMode('update')}
                      />
                      <span>Update name/dept/year (keeps attempts &amp; scores)</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Editable Preview Table */}
          {rows.length > 0 && (
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto max-h-[340px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3 w-10">#</th>
                      <th className="py-2.5 px-2">Student Name *</th>
                      <th className="py-2.5 px-2">Roll Number *</th>
                      <th className="py-2.5 px-2">Department *</th>
                      <th className="py-2.5 px-2">Year *</th>
                      <th className="py-2.5 px-2 w-20">Section</th>
                      <th className="py-2.5 px-2">Email</th>
                      <th className="py-2.5 px-3">Validation &amp; Status</th>
                      <th className="py-2.5 px-2 w-10 text-right">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((row, idx) => {
                      const rowBg =
                        row.status === 'invalid'
                          ? 'bg-rose-50/40'
                          : row.status === 'duplicate'
                          ? 'bg-amber-50/40'
                          : 'bg-white';

                      return (
                        <tr key={`${row.row_number}-${idx}`} className={rowBg}>
                          <td className="py-2 px-3 font-mono text-slate-400">{row.row_number}</td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.full_name}
                              onChange={(e) => updateRowField(idx, 'full_name', e.target.value)}
                              className="w-40 px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-900 font-medium focus:outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.register_number}
                              onChange={(e) => updateRowField(idx, 'register_number', e.target.value)}
                              className="w-28 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono uppercase text-slate-900 focus:outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={
                                (STUDENT_DEPARTMENTS as readonly string[]).includes(row.department)
                                  ? row.department
                                  : ''
                              }
                              onChange={(e) => updateRowField(idx, 'department', e.target.value)}
                              className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-semibold text-slate-900 focus:outline-none focus:border-indigo-500"
                            >
                              {!(STUDENT_DEPARTMENTS as readonly string[]).includes(row.department) && (
                                <option value="">{row.department || 'Select...'}</option>
                              )}
                              {STUDENT_DEPARTMENTS.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={row.year ?? ''}
                              onChange={(e) => updateRowField(idx, 'year', e.target.value)}
                              className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
                            >
                              {!row.year && <option value="">--</option>}
                              {ACADEMIC_YEARS.map((y) => (
                                <option key={y} value={y}>
                                  Year {y}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.section}
                              onChange={(e) => updateRowField(idx, 'section', e.target.value)}
                              className="w-14 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono uppercase text-center text-slate-900"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.email}
                              onChange={(e) => updateRowField(idx, 'email', e.target.value)}
                              className="w-44 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-700"
                            />
                          </td>
                          <td className="py-2 px-3 min-w-[200px]">
                            {row.status === 'valid' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                <CheckCircle2 className="w-3 h-3" />
                                Ready
                              </span>
                            ) : row.status === 'duplicate' ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  <AlertTriangle className="w-3 h-3" />
                                  {row.duplicate_in_file ? 'In-File Duplicate' : 'Exists in DB'}
                                </span>
                                {row.errors.map((e, i) => (
                                  <p key={i} className="text-[10px] text-rose-700">{e}</p>
                                ))}
                                {row.warnings.map((w, i) => (
                                  <p key={i} className="text-[10px] text-amber-800">{w}</p>
                                ))}
                              </div>
                            ) : (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                                  <AlertTriangle className="w-3 h-3" />
                                  Invalid
                                </span>
                                {row.errors.map((e, i) => (
                                  <p key={i} className="text-[10px] text-rose-700">{e}</p>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(idx)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg"
                              title="Remove row from import"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer with Explicit Import Confirmation */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          {rows.length > 0 ? (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmedCheck}
                onChange={(e) => setConfirmedCheck(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>
                Confirm import of <strong>{actionableCount}</strong> valid student record(s) into the existing{' '}
                <code>students</code> table
              </span>
            </label>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Imported students authenticate via normal student login and department eligibility rules.</span>
            </div>
          )}

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={handleClose}
              disabled={confirming}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-xl transition"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!confirmedCheck || actionableCount === 0 || confirming || revalidating}
              onClick={() => void handleConfirmImport()}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
            >
              {confirming ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              <span>{confirming ? 'Importing Students...' : `Confirm & Import (${actionableCount})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
