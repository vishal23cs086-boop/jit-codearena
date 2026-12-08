'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import {
  Layers,
  Plus,
  Play,
  Square,
  Calendar,
  Clock,
  Award,
  Users,
  CheckCircle2,
  X,
  FileCode,
  ExternalLink,
  Copy,
  Edit,
  Trash2,
  Archive,
  ArchiveRestore,
  AlertTriangle,
  Search,
  Filter,
  Check,
  RefreshCw,
  Eye,
  Info,
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  ACADEMIC_YEARS,
  ASSESSMENT_TYPES,
  type AcademicYear,
  type AssessmentType,
  TEST_DEPARTMENTS,
  departmentBadgeClasses,
  formatDepartmentLabel,
  formatTestTypeLabel,
  isAcademicYear,
  normalizeDepartment,
  normalizeTestType,
  ordinalYear,
  yearBadgeClasses,
} from '@/lib/utils';

interface QuestionDraft {
  id?: string;
  title: string;
  description: string;
  difficulty: 'easy' | 'medium' | 'hard';
  marks: number;
  initial_code?: string;
  solution_code?: string;
  test_cases: Array<{
    input: string;
    expected_output: string;
    is_hidden: boolean;
  }>;
}

interface AssessmentItem {
  id: string;
  title: string;
  description: string;
  code: string;
  instructions: string;
  duration: number;
  total_marks: number;
  passing_marks: number;
  start_time: string;
  end_time: string;
  status: 'draft' | 'scheduled' | 'published' | 'live' | 'completed' | 'closed' | 'archived';
  test_type?: 'coding' | 'mcq' | 'both' | string;
  department?: string;
  department_label?: string;
  question_bank?: string;
  year: number; // 1, 2, 3, or 4
  question_count: number;
  question_ids?: string[];
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  participant_count: number;
  submission_count?: number;
  average_score?: number;
  top_score?: number;
  questions?: QuestionDraft[];
}

interface QuestionBanksSummary {
  byYear: Record<number, { coding: number; mcq: number; both: number }>;
  pdfSources: Array<{ key: string; label: string; source_pdf: string; year: number; count: number; question_type: 'mcq' }>;
  pdfImports: Array<{ id: string; key: string; filename: string; year: number; count: number; status: string }>;
}

interface BankQuestionOption {
  id: string;
  title: string;
  description: string;
  question_type: 'coding' | 'mcq';
  difficulty: string;
  topic: string;
  marks: number;
  year: number;
  source_pdf?: string;
}

export default function AssessmentManagementPage() {
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [poolStats, setPoolStats] = useState<{ year1Count: number; year2Count: number; year3Count: number; year4Count: number }>({
    year1Count: 0,
    year2Count: 0,
    year3Count: 0,
    year4Count: 0,
  });
  const [banksSummary, setBanksSummary] = useState<QuestionBanksSummary>({
    byYear: {
      1: { coding: 0, mcq: 0, both: 0 },
      2: { coding: 0, mcq: 0, both: 0 },
      3: { coding: 0, mcq: 0, both: 0 },
      4: { coding: 0, mcq: 0, both: 0 },
    },
    pdfSources: [],
    pdfImports: [],
  });
  const [bankQuestions, setBankQuestions] = useState<BankQuestionOption[]>([]);
  const [loadingBankQuestions, setLoadingBankQuestions] = useState(false);

  const poolCountFor = (year: unknown, testType: AssessmentType = 'coding', bankKey: string = 'default') => {
    const yr = Number(year) || 2;
    if (bankKey.startsWith('pdf:')) {
      const pdfName = bankKey.slice('pdf:'.length);
      const found = banksSummary.pdfSources.find((p) => p.source_pdf === pdfName && p.year === yr);
      return found ? found.count : 0;
    }
    if (bankKey.startsWith('import:')) {
      const impId = bankKey.slice('import:'.length);
      const found = banksSummary.pdfImports.find((p) => p.id === impId);
      return found ? found.count : 0;
    }
    const yrStats = banksSummary.byYear[yr];
    if (yrStats) {
      const effectiveType =
        bankKey === 'coding_bank'
          ? 'coding'
          : bankKey === 'mcq_bank'
          ? 'mcq'
          : bankKey === 'both_bank'
          ? 'both'
          : testType;
      return yrStats[effectiveType] ?? 0;
    }
    return yr === 4
      ? poolStats.year4Count
      : yr === 3
        ? poolStats.year3Count
        : yr === 1
          ? poolStats.year1Count
          : poolStats.year2Count;
  };

  // Modals state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingAssessment, setEditingAssessment] = useState<AssessmentItem | null>(null);
  const [deletingAssessment, setDeletingAssessment] = useState<AssessmentItem | null>(null);
  const [unarchivingAssessment, setUnarchivingAssessment] = useState<AssessmentItem | null>(null);
  const [viewingAssessment, setViewingAssessment] = useState<AssessmentItem | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create / Edit Form State
  const [formTitle, setFormTitle] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formInstructions, setFormInstructions] = useState('Ensure full screen is maintained. Avoid switching tabs.');
  const [formDuration, setFormDuration] = useState(60);
  const [formTotalMarks, setFormTotalMarks] = useState(100);
  const [formPassingMarks, setFormPassingMarks] = useState(40);
  const [formStartTime, setFormStartTime] = useState('');
  const [formEndTime, setFormEndTime] = useState('');
  const [formYear, setFormYear] = useState<AcademicYear>(2);
  const [formDepartment, setFormDepartment] = useState<string>('ALL');
  const [formTestType, setFormTestType] = useState<AssessmentType>('coding');
  const [formQuestionBank, setFormQuestionBank] = useState<string>('default');
  const [formStatus, setFormStatus] = useState<'draft' | 'scheduled' | 'live' | 'closed'>('live');
  const [formQuestionCount, setFormQuestionCount] = useState<number>(0);
  const [formSelectedQuestionIds, setFormSelectedQuestionIds] = useState<string[]>([]);
  const [showQuestionPicker, setShowQuestionPicker] = useState(false);
  const [formQuestions, setFormQuestions] = useState<QuestionDraft[]>([]);

  // New question mini-form state
  const [newQTitle, setNewQTitle] = useState('');
  const [newQDesc, setNewQDesc] = useState('');
  const [newQDiff, setNewQDiff] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [newQMarks, setNewQMarks] = useState(25);
  const [newQInitialCode, setNewQInitialCode] = useState('');
  const [newQInput, setNewQInput] = useState('');
  const [newQOutput, setNewQOutput] = useState('');
  const [showAddQuestion, setShowAddQuestion] = useState(false);

  const fetchAssessments = async () => {
    try {
      setLoading(true);
      const [resAss, resStats] = await Promise.all([
        fetch('/api/admin/assessments?includeArchived=true'),
        fetch('/api/admin/questions?stats=true'),
      ]);
      const dataAss = await resAss.json();
      if (dataAss.success && Array.isArray(dataAss.assessments)) {
        setAssessments(dataAss.assessments);
      }
      const dataStats = await resStats.json();
      if (dataStats.success && dataStats.stats) {
        setPoolStats({
          year2Count: dataStats.stats.year2Count || 0,
          year3Count: dataStats.stats.year3Count || 0,
          year4Count: dataStats.stats.year4Count || 0,
          year1Count: dataStats.stats.year1Count || 0,
        });
      }
      if (dataStats.success && dataStats.banks) {
        setBanksSummary(dataStats.banks);
      }
    } catch (err) {
      console.error('Failed to load assessments:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssessments();
  }, []);

  const loadBankQuestions = async (year: number, testType: AssessmentType, bankKey: string) => {
    try {
      setLoadingBankQuestions(true);
      const params = new URLSearchParams({
        year: String(year),
        bankOnly: 'true',
      });
      const effectiveType =
        bankKey === 'coding_bank'
          ? 'coding'
          : bankKey === 'mcq_bank'
          ? 'mcq'
          : bankKey === 'both_bank'
          ? 'both'
          : testType;
      if (effectiveType !== 'both') {
        params.set('question_type', effectiveType);
      }
      if (bankKey.startsWith('pdf:')) {
        params.set('source_pdf', bankKey.slice('pdf:'.length));
      }
      const res = await fetch(`/api/admin/questions?${params.toString()}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.questions)) {
        setBankQuestions(data.questions);
      } else {
        setBankQuestions([]);
      }
    } catch {
      setBankQuestions([]);
    } finally {
      setLoadingBankQuestions(false);
    }
  };

  useEffect(() => {
    if (showCreateModal) {
      loadBankQuestions(formYear, formTestType, formQuestionBank);
    }
  }, [showCreateModal, formYear, formTestType, formQuestionBank]);

  const openCreateModal = () => {
    setEditingAssessment(null);
    setFormTitle('');
    setFormDepartment('ALL');
    setFormTestType('coding');
    setFormQuestionBank('default');
    setFormStatus('live');
    setFormYear(2);
    setFormCode(`JIT-Y2-ALL-PY-${Math.floor(1000 + Math.random() * 9000)}`);
    setFormDescription('');
    setFormInstructions('Ensure full screen is maintained. Avoid switching tabs or accessing unauthorized windows.');
    setFormDuration(60);
    setFormTotalMarks(100);
    setFormPassingMarks(40);
    setFormQuestionCount(banksSummary.byYear[2]?.coding || poolStats.year2Count || 2);
    setFormSelectedQuestionIds([]);
    setShowQuestionPicker(false);
    const now = new Date();
    setFormStartTime(now.toISOString().slice(0, 16));
    const nextWeek = new Date(Date.now() + 7 * 86400000);
    setFormEndTime(nextWeek.toISOString().slice(0, 16));
    setFormQuestions([]);
    setShowCreateModal(true);
  };

  const openEditModal = async (test: AssessmentItem) => {
    setEditingAssessment(test);
    setFormTitle(test.title);
    setFormCode(test.code || `TEST-${test.id.slice(-4)}`);
    setFormDescription(test.description || '');
    setFormInstructions(test.instructions || '');
    setFormDuration(test.duration || 60);
    setFormTotalMarks(test.total_marks || 100);
    setFormPassingMarks(test.passing_marks || 40);
    setFormStartTime(test.start_time ? test.start_time.slice(0, 16) : '');
    setFormEndTime(test.end_time ? test.end_time.slice(0, 16) : '');
    setFormYear(isAcademicYear(test.year) ? test.year : 2);
    setFormDepartment(normalizeDepartment(test.department || 'ALL'));
    setFormTestType(normalizeTestType(test.test_type));
    setFormQuestionBank(test.question_bank || 'default');
    setFormStatus(
      test.status === 'scheduled' || test.status === 'closed' || test.status === 'draft'
        ? test.status
        : 'live'
    );
    setFormQuestionCount(Number(test.question_count || 0));
    setFormSelectedQuestionIds(Array.isArray(test.question_ids) ? test.question_ids : []);
    setShowQuestionPicker(false);

    // Fetch full question list for this test
    try {
      const res = await fetch(`/api/admin/assessments/${test.id}`);
      const data = await res.json();
      if (data.success && data.assessment) {
        setFormQuestions(data.assessment.questions || []);
        if (Array.isArray(data.assessment.question_ids)) {
          setFormSelectedQuestionIds(data.assessment.question_ids);
        }
      } else {
        setFormQuestions([]);
      }
    } catch {
      setFormQuestions([]);
    }
    setShowCreateModal(true);
  };

  const handleAddQuestionToForm = () => {
    if (!newQTitle.trim()) return;
    const q: QuestionDraft = {
      title: newQTitle.trim(),
      description: newQDesc.trim(),
      difficulty: newQDiff,
      marks: Number(newQMarks) || 20,
      initial_code: newQInitialCode,
      test_cases: [
        {
          input: newQInput.trim() || '5',
          expected_output: newQOutput.trim() || '10',
          is_hidden: false,
        },
      ],
    };
    setFormQuestions((prev) => [...prev, q]);
    setNewQTitle('');
    setNewQDesc('');
    setNewQInput('');
    setNewQOutput('');
    setShowAddQuestion(false);
  };

  const handleSaveAssessment = async (overrideStatus?: 'draft' | 'live' | 'scheduled' | 'closed') => {
    const targetStatus = overrideStatus || formStatus;
    const trimmedTitle = formTitle.trim();
    if (!trimmedTitle) {
      alert('Assessment title is required.');
      return;
    }
    const trimmedCode = formCode.trim();
    if (!trimmedCode) {
      alert('Assessment code is required.');
      return;
    }
    if (Number(formDuration) <= 0) {
      alert('Duration must be greater than 0 minutes.');
      return;
    }
    if (Number(formTotalMarks) <= 0) {
      alert('Total marks must be greater than 0.');
      return;
    }
    if (Number(formPassingMarks) < 0) {
      alert('Passing marks cannot be negative.');
      return;
    }
    if (Number(formPassingMarks) > Number(formTotalMarks)) {
      alert('Passing marks cannot exceed total marks.');
      return;
    }
    if (formStartTime && formEndTime && new Date(formStartTime).getTime() >= new Date(formEndTime).getTime()) {
      alert('End time must be after start time.');
      return;
    }

    const currentPool = poolCountFor(formYear, formTestType, formQuestionBank);
    const effectiveQuestionCount =
      formSelectedQuestionIds.length > 0
        ? formSelectedQuestionIds.length
        : formQuestions.length > 0
        ? formQuestions.length
        : Number(formQuestionCount);

    if (formSelectedQuestionIds.length === 0 && formQuestions.length === 0 && Number(formQuestionCount) > currentPool) {
      alert(
        `Only ${currentPool} questions are available in the selected Year ${formYear} ${formatTestTypeLabel(formTestType)} question bank.`
      );
      return;
    }

    setActionLoading(true);

    try {
      const payload = {
        title: trimmedTitle,
        code: trimmedCode,
        description: formDescription.trim(),
        instructions: formInstructions.trim(),
        duration: Number(formDuration),
        total_marks: Number(formTotalMarks),
        passing_marks: Number(formPassingMarks),
        start_time: formStartTime || new Date().toISOString(),
        end_time: formEndTime || new Date(Date.now() + 86400000 * 7).toISOString(),
        status: targetStatus,
        year: Number(formYear),
        department: normalizeDepartment(formDepartment),
        test_type: formTestType,
        question_bank: formQuestionBank,
        question_count: effectiveQuestionCount,
        question_ids: formSelectedQuestionIds,
        questions: formQuestions,
      };

      if (editingAssessment) {
        const res = await fetch(`/api/admin/assessments/${editingAssessment.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.success) {
          setActionMessage({ type: 'success', text: 'Assessment updated successfully!' });
          setShowCreateModal(false);
          fetchAssessments();
        } else {
          alert(data.error || 'Failed to update assessment');
        }
      } else {
        const res = await fetch('/api/admin/assessments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.success) {
          setActionMessage({
            type: 'success',
            text:
              targetStatus === 'live'
                ? 'Assessment created & published LIVE!'
                : `Assessment saved (${targetStatus.toUpperCase()})!`,
          });
          setShowCreateModal(false);
          fetchAssessments();
        } else {
          alert(data.error || 'Failed to create assessment');
        }
      }
    } catch (err: any) {
      alert(err?.message || 'Error saving assessment');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDuplicate = async (test: AssessmentItem) => {
    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/assessments/${test.id}/duplicate`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        setActionMessage({ type: 'success', text: `Cloned "${test.title}" as Draft.` });
        fetchAssessments();
      } else {
        alert(data.error || 'Duplicate failed');
      }
    } catch (err: any) {
      alert(err?.message || 'Duplicate request failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleStatusToggle = async (test: AssessmentItem, newStatus: string) => {
    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/assessments/${test.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json();
      if (data.success) {
        setActionMessage({ type: 'success', text: `Assessment status changed to ${newStatus.toUpperCase()}` });
        fetchAssessments();
      } else {
        alert(data.error || 'Status update failed');
      }
    } catch (err: any) {
      alert(err?.message || 'Request failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingAssessment) return;
    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/assessments/${deletingAssessment.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.success) {
        setActionMessage({
          type: 'success',
          text: data.action === 'archived' ? 'Assessment safely archived (historical student attempts preserved).' : 'Assessment deleted permanently.',
        });
        setDeletingAssessment(null);
        fetchAssessments();
      } else {
        alert(data.error || 'Delete failed');
      }
    } catch (err: any) {
      alert(err?.message || 'Delete request failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmUnarchive = async (testToUnarchive?: AssessmentItem) => {
    const target = testToUnarchive || unarchivingAssessment;
    if (!target) return;
    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/assessments/${target.id}/unarchive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'draft' }),
      });
      const data = await res.json();
      if (data.success) {
        setActionMessage({
          type: 'success',
          text: `✓ Assessment "${target.title}" unarchived successfully! Restored to Drafts.`,
        });
        setUnarchivingAssessment(null);
        fetchAssessments();
      } else {
        alert(data.error || 'Failed to unarchive assessment');
      }
    } catch (err: any) {
      alert(err?.message || 'Unarchive request failed');
    } finally {
      setActionLoading(false);
    }
  };

  const filteredAssessments = useMemo(() => {
    return assessments.filter((t) => {
      const matchesSearch =
        t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (t.code && t.code.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesDepartment =
        departmentFilter === 'all' || normalizeDepartment(t.department) === departmentFilter;

      const matchesYear =
        yearFilter === 'all' || Number(t.year) === Number(yearFilter);

      if (!matchesSearch || !matchesDepartment || !matchesYear) return false;

      const isArchived = Boolean(t.is_archived || t.status === 'archived');
      if (statusFilter === 'all') return true;
      if (statusFilter === 'archived') return isArchived;
      if (isArchived && statusFilter !== 'archived') return false;
      return t.status.toLowerCase() === statusFilter.toLowerCase();
    });
  }, [assessments, searchQuery, statusFilter, departmentFilter, yearFilter]);

  const liveCalculatedMarks = formQuestions.reduce((acc, q) => acc + (Number(q.marks) || 0), 0);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Action banner feedback */}
      {actionMessage && (
        <div className={`p-4 rounded-2xl flex items-center justify-between text-xs font-semibold ${
          actionMessage.type === 'success'
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600" />
            <span>{actionMessage.text}</span>
          </div>
          <button onClick={() => setActionMessage(null)} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 bg-indigo-50 border border-indigo-200 rounded-lg text-indigo-600">
              <Layers className="w-4 h-4" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900">Assessment Management</h1>
          </div>
          <p className="text-xs text-slate-500">
            Create, schedule, edit, monitor, and safely archive institutional programming evaluations.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchAssessments}
            className="glass-button p-2.5 rounded-xl text-slate-600 hover:text-indigo-600 transition"
            title="Refresh list"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <Link
            href="/admin/mcq/import"
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-emerald-600/20 flex items-center gap-2 transition"
          >
            <FileCode className="w-4 h-4" />
            <span>Import MCQ PDF</span>
          </Link>
          <button
            onClick={openCreateModal}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-indigo-600/20 flex items-center gap-2 transition"
          >
            <Plus className="w-4 h-4" />
            <span>Create Assessment</span>
          </button>
        </div>
      </div>

      {/* FILTER CONTROLS */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by title or code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            aria-label="Filter by Department"
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Dept Filters</option>
            {TEST_DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {formatDepartmentLabel(d)}
              </option>
            ))}
          </select>

          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            aria-label="Filter by Academic Year"
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Academic Years</option>
            {ACADEMIC_YEARS.map((y) => (
              <option key={y} value={String(y)}>
                {ordinalYear(y)} Year
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 w-full lg:w-auto overflow-x-auto pb-1 lg:pb-0 text-xs">
          {[
            { id: 'all', label: 'All' },
            { id: 'live', label: 'Live' },
            { id: 'scheduled', label: 'Scheduled' },
            { id: 'draft', label: 'Drafts' },
            { id: 'closed', label: 'Closed' },
            { id: 'archived', label: 'Archived' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl font-medium transition ${
                statusFilter === tab.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ARCHIVED FILTER NOTICE BANNER */}
      {statusFilter === 'archived' && (
        <div className="p-4 bg-amber-50/80 border border-amber-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-amber-900">
            <ArchiveRestore className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <span className="font-bold block">Archived Assessments Archive</span>
              <span className="text-[11px] text-amber-800">
                These assessments are safely archived to protect candidate examination records. Click <strong>Unarchive</strong> on any assessment to restore it back to Draft status.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ASSESSMENTS TABLE */}
      {loading ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-slate-200">
          <RefreshCw className="w-6 h-6 text-indigo-600 animate-spin mx-auto mb-2" />
          <p className="text-xs text-slate-500">Loading institutional assessment database...</p>
        </div>
      ) : filteredAssessments.length === 0 ? (
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-xs">
          <EmptyState
            title="No Assessments Found"
            description={
              searchQuery
                ? `No assessments match "${searchQuery}". Clear your search or change the filter tab.`
                : 'No institutional assessments have been created yet. Create your first assessment to begin.'
            }
            action={{
              label: 'Create Assessment',
              onClick: openCreateModal,
            }}
          />
        </div>
      ) : (
        <div className="glass-card rounded-3xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">Assessment</th>
                  <th className="py-3 px-3 text-center">Questions</th>
                  <th className="py-3 px-3 text-center">Duration</th>
                  <th className="py-3 px-3 text-center">Participants / Avg</th>
                  <th className="py-3 px-3">Start Window</th>
                  <th className="py-3 px-3">End Window</th>
                  <th className="py-3 px-3 text-center">Status</th>
                  <th className="py-3 px-3">Updated</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAssessments.map((test) => {
                  const isLive = test.status === 'live';
                  const isScheduled = test.status === 'scheduled';
                  const isDraft = test.status === 'draft';
                  const isClosed = test.status === 'closed';
                  const isArchived = test.is_archived || test.status === 'archived';
                  const deptBadge = departmentBadgeClasses(test.department);

                  return (
                    <tr key={test.id} className="hover:bg-slate-50/70 transition">
                      {/* Title & Code */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 hover:text-indigo-600 cursor-pointer text-sm" onClick={() => openEditModal(test)}>
                              {test.title}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full font-bold text-[10px] border ${
                                yearBadgeClasses(test.year).badge
                              }`}
                            >
                              {ordinalYear(test.year)} Year
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full font-bold text-[10px] border ${deptBadge}`}
                            >
                              {formatDepartmentLabel(test.department)}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] border ${
                              test.test_type === 'mcq'
                                ? 'bg-purple-50 text-purple-700 border-purple-200'
                                : test.test_type === 'both'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-sky-50 text-sky-700 border-sky-200'
                            }`}>
                              {formatTestTypeLabel(test.test_type)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-1.5 py-0.5 bg-slate-100 text-slate-600 font-mono text-[10px] rounded border border-slate-200">
                              {test.code || test.id.slice(0, 8)}
                            </span>
                            <span className="text-[11px] text-slate-400">• {test.total_marks || 100} Marks</span>
                            {test.question_bank && test.question_bank !== 'default' && (
                              <span className="text-[10px] text-slate-500 font-mono bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                                Bank: {test.question_bank.replace(/^pdf:/, 'PDF: ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Questions count */}
                      <td className="py-3.5 px-3 text-center font-medium text-slate-700">
                        <span className="font-bold text-slate-900">{test.question_count}</span>
                        <span className="text-[10px] text-slate-400 block font-normal">to assign</span>
                      </td>

                      {/* Duration */}
                      <td className="py-3.5 px-3 text-center font-mono text-slate-600">
                        {test.duration}m
                      </td>

                      {/* Participants */}
                      <td className="py-3.5 px-3 text-center font-medium text-slate-700">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px]">
                            <Users className="w-3 h-3 text-slate-500" />
                            <span>{test.participant_count}</span>
                            {typeof test.submission_count === 'number' && (
                              <span className="text-slate-400">/ {test.submission_count} sub</span>
                            )}
                          </span>
                          {typeof test.average_score === 'number' && test.participant_count > 0 && (
                            <span className="text-[10px] text-slate-500 font-mono">
                              Avg {test.average_score}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Start Date */}
                      <td className="py-3.5 px-3 text-slate-500 font-mono text-[11px]">
                        {test.start_time ? new Date(test.start_time).toLocaleDateString() : 'Immediate'}
                      </td>

                      {/* End Date */}
                      <td className="py-3.5 px-3 text-slate-500 font-mono text-[11px]">
                        {test.end_time ? new Date(test.end_time).toLocaleDateString() : 'Continuous'}
                      </td>

                      {/* Dynamic Status Badge */}
                      <td className="py-3.5 px-3 text-center">
                        {isLive && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px] uppercase tracking-wide">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                            LIVE
                          </span>
                        )}
                        {isScheduled && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 font-bold text-[10px] uppercase">
                            SCHEDULED
                          </span>
                        )}
                        {isDraft && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 font-bold text-[10px] uppercase">
                            DRAFT
                          </span>
                        )}
                        {isClosed && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 font-bold text-[10px] uppercase">
                            CLOSED
                          </span>
                        )}
                        {isArchived && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[10px] uppercase">
                            ARCHIVED
                          </span>
                        )}
                      </td>

                      {/* Updated Date */}
                      <td className="py-3.5 px-3 text-slate-400 font-mono text-[11px]">
                        {test.updated_at ? new Date(test.updated_at).toLocaleDateString() : 'Recently'}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          {/* View Details */}
                          <button
                            onClick={() => setViewingAssessment(test)}
                            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition"
                            title="View Assessment Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {/* Independent Test Rankings */}
                          <Link
                            href={`/admin/rankings?testId=${test.id}`}
                            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition"
                            title="View Independent Test Rankings"
                          >
                            <Award className="w-3.5 h-3.5 text-amber-600" />
                          </Link>

                          {/* MCQ Analytics (if MCQ or Both test) */}
                          {(test.test_type === 'mcq' || test.test_type === 'both') && (
                            <Link
                              href={`/admin/mcq/analytics/${test.id}`}
                              className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition"
                              title="View MCQ Performance & Leaderboard"
                            >
                              <FileCode className="w-3.5 h-3.5 text-purple-600" />
                            </Link>
                          )}

                          {/* Status Action / Unarchive */}
                          {isArchived ? (
                            <button
                              onClick={() => setUnarchivingAssessment(test)}
                              className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[10px] font-bold transition flex items-center gap-1 shadow-xs hover:scale-105 active:scale-95"
                              title="Unarchive assessment and restore to Drafts"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              <span>Unarchive</span>
                            </button>
                          ) : isLive ? (
                            <button
                              onClick={() => handleStatusToggle(test, 'closed')}
                              className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded-lg text-[10px] font-semibold transition"
                              title="Close Assessment"
                            >
                              Close
                            </button>
                          ) : (
                            <button
                              onClick={() => handleStatusToggle(test, 'live')}
                              className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-semibold transition"
                              title="Publish Live"
                            >
                              Publish
                            </button>
                          )}

                          {/* Unarchive Icon Button */}
                          {isArchived && (
                            <button
                              onClick={() => setUnarchivingAssessment(test)}
                              className="p-1.5 text-amber-600 hover:text-amber-800 hover:bg-amber-50 rounded-lg transition"
                              title="Unarchive Assessment"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Edit */}
                          <button
                            onClick={() => openEditModal(test)}
                            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition"
                            title="Edit Assessment"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>

                          {/* Duplicate */}
                          <button
                            onClick={() => handleDuplicate(test)}
                            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition"
                            title="Duplicate as Draft"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>

                          {/* Safe Delete / Archive */}
                          <button
                            onClick={() => setDeletingAssessment(test)}
                            className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                            title="Delete or Archive Assessment"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ASSESSMENT DETAILS VIEW MODAL */}
      {viewingAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl border border-slate-200 space-y-6 my-8">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-indigo-600 font-bold">
                  Assessment Details Record
                </span>
                <h2 className="text-xl font-bold text-slate-900 mt-0.5">{viewingAssessment.title}</h2>
              </div>
              <button
                onClick={() => setViewingAssessment(null)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Archived Alert Banner */}
            {(viewingAssessment.is_archived || viewingAssessment.status === 'archived') && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>This assessment is currently <strong>archived</strong> and hidden from active views.</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingAssessment;
                    setViewingAssessment(null);
                    setUnarchivingAssessment(target);
                  }}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-xs"
                >
                  <ArchiveRestore className="w-3.5 h-3.5" />
                  <span>Unarchive Assessment</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Assessment Code</span>
                <span className="font-mono font-bold text-slate-900 text-sm">{viewingAssessment.code || viewingAssessment.id}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Academic Year</span>
                <span className="font-bold text-indigo-700">{ordinalYear(viewingAssessment.year)} Year Assessment</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Department Assignment</span>
                <span className="font-bold text-slate-900">{formatDepartmentLabel(viewingAssessment.department)}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Assessment Type</span>
                <span className="font-bold text-purple-700">{formatTestTypeLabel(viewingAssessment.test_type)}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Question Bank</span>
                <span className="font-mono font-bold text-slate-900">
                  {(viewingAssessment.question_bank || 'default').replace(/^pdf:/, 'PDF: ')}
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Status</span>
                <span className="font-bold uppercase text-emerald-700">{viewingAssessment.status}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Available in Question Bank</span>
                <span className="font-bold text-indigo-600">
                  {poolCountFor(
                    viewingAssessment.year,
                    normalizeTestType(viewingAssessment.test_type),
                    viewingAssessment.question_bank || 'default'
                  )}{' '}
                  questions
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Questions Assigned</span>
                <span className="font-mono font-bold text-slate-900">{viewingAssessment.question_count} questions</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Duration</span>
                <span className="font-mono font-bold text-slate-900">{viewingAssessment.duration} Minutes</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Total Marks Target</span>
                <span className="font-mono font-bold text-slate-900">{viewingAssessment.total_marks} Marks</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Passing Marks</span>
                <span className="font-mono font-bold text-emerald-700">{viewingAssessment.passing_marks} Marks</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Candidate Attempts</span>
                <span className="font-mono font-bold text-slate-900">{viewingAssessment.participant_count} candidates</span>
              </div>
              <div className="col-span-2 sm:col-span-3 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Assessment Window</span>
                <span className="font-mono text-slate-700">
                  {viewingAssessment.start_time ? new Date(viewingAssessment.start_time).toLocaleString() : 'Immediate'} —{' '}
                  {viewingAssessment.end_time ? new Date(viewingAssessment.end_time).toLocaleString() : 'Continuous'}
                </span>
              </div>
              {viewingAssessment.description && (
                <div className="col-span-2 sm:col-span-3 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                  <span className="text-slate-400 text-[10px] uppercase font-bold block mb-1">Description</span>
                  <p className="text-slate-700 text-xs leading-relaxed">{viewingAssessment.description}</p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setViewingAssessment(null)}
                className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl text-xs font-semibold"
              >
                Close
              </button>
              {(viewingAssessment.is_archived || viewingAssessment.status === 'archived') && (
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingAssessment;
                    setViewingAssessment(null);
                    setUnarchivingAssessment(target);
                  }}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
                >
                  <ArchiveRestore className="w-3.5 h-3.5" />
                  <span>Unarchive</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const target = viewingAssessment;
                  setViewingAssessment(null);
                  openEditModal(target);
                }}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5"
              >
                <Edit className="w-3.5 h-3.5" />
                <span>Edit Assessment</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 sm:p-8 shadow-2xl border border-slate-200 space-y-6 my-8 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {editingAssessment ? 'Edit Assessment' : 'Create New Assessment'}
                </h2>
                <p className="text-xs text-slate-500">
                  {editingAssessment
                    ? `Configuring ${editingAssessment.title} • ID: ${editingAssessment.id}`
                    : 'Configure evaluation parameters, instructions, and questions.'}
                </p>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Live Warning if editing a Live test or test with attempts */}
            {editingAssessment && (editingAssessment.status === 'live' || editingAssessment.participant_count > 0) && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-xs text-amber-900">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-bold text-amber-950">Active Assessment Safeguard Warning</h4>
                  <p className="mt-0.5 text-amber-800">
                    This assessment is currently <strong>{editingAssessment.status.toUpperCase()}</strong> with{' '}
                    <strong>{editingAssessment.participant_count} student participant attempts</strong>. Changes made to
                    marks, duration, or test questions will affect live candidates. Exercise extreme caution.
                  </p>
                </div>
              </div>
            )}

            {/* LIVE SUMMARY PREVIEW BAR */}
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-semibold text-indigo-900">
                <Info className="w-4 h-4 text-indigo-600" />
                <span>Summary Preview:</span>
              </div>
              <div className="flex items-center gap-3 font-mono font-bold text-indigo-950 text-xs">
                <span>{formQuestions.length} Questions</span>
                <span>•</span>
                <span>{formDuration} Minutes</span>
                <span>•</span>
                <span>{liveCalculatedMarks} Total Marks</span>
              </div>
            </div>

            {/* FORM FIELDS */}
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 font-semibold mb-1">Assessment Title *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Python Data Structures Midterm 2026"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    className="w-full glass-input rounded-xl p-2.5 text-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Assessment Code</label>
                  <input
                    type="text"
                    placeholder="e.g. PY-2026-01"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    className="w-full glass-input rounded-xl p-2.5 font-mono uppercase text-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Description</label>
                <textarea
                  rows={2}
                  placeholder="Overview of topics tested, concepts covered..."
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 text-slate-900 focus:outline-none"
                />
              </div>

              <div className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-2xl">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-800 font-bold mb-1">
                      Academic Year <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={formYear}
                      onChange={(e) => {
                        const nextYear = Number(e.target.value) as AcademicYear;
                        setFormYear(nextYear);
                        setFormSelectedQuestionIds([]);
                      }}
                      className="w-full bg-white border border-indigo-200 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
                    >
                      {ACADEMIC_YEARS.map((y) => (
                        <option key={y} value={y}>
                          {ordinalYear(y)} Year (Year {y})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-800 font-bold mb-1">
                      Department <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={formDepartment}
                      onChange={(e) => setFormDepartment(normalizeDepartment(e.target.value))}
                      className="w-full bg-white border border-indigo-200 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
                    >
                      {TEST_DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {formatDepartmentLabel(dept)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-800 font-bold mb-1">
                      Assessment Type <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={formTestType}
                      onChange={(e) => {
                        const nextType = normalizeTestType(e.target.value);
                        setFormTestType(nextType);
                        setFormSelectedQuestionIds([]);
                        if (nextType === 'coding' && formQuestionBank === 'mcq_bank') setFormQuestionBank('coding_bank');
                        if (nextType === 'mcq' && formQuestionBank === 'coding_bank') setFormQuestionBank('mcq_bank');
                      }}
                      className="w-full bg-white border border-indigo-200 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
                    >
                      {ASSESSMENT_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-800 font-bold mb-1">
                      Test Status <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={formStatus}
                      onChange={(e) =>
                        setFormStatus(e.target.value as 'draft' | 'scheduled' | 'live' | 'closed')
                      }
                      className="w-full bg-white border border-slate-200 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="live">Live (Active)</option>
                      <option value="scheduled">Scheduled (Upcoming)</option>
                      <option value="draft">Draft (Hidden)</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-slate-800 font-bold mb-1">
                      Question Bank <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={formQuestionBank}
                      onChange={(e) => {
                        setFormQuestionBank(e.target.value);
                        setFormSelectedQuestionIds([]);
                      }}
                      className="w-full bg-white border border-slate-200 rounded-xl p-2.5 font-semibold text-slate-900 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="default">
                        Default {formatTestTypeLabel(formTestType)} Bank ({poolCountFor(formYear, formTestType, 'default')} available)
                      </option>
                      <option value="coding_bank">
                        Python Coding Bank ({banksSummary?.byYear[formYear]?.coding ?? poolCountFor(formYear, 'coding', 'default')} available)
                      </option>
                      <option value="mcq_bank">
                        MCQ Question Bank ({banksSummary?.byYear[formYear]?.mcq ?? 0} available)
                      </option>
                      <option value="both_bank">
                        Combined Python + MCQ Bank ({banksSummary?.byYear[formYear]?.both ?? poolCountFor(formYear, 'both', 'default')} available)
                      </option>
                      {(banksSummary?.pdfSources || [])
                        .filter((p) => p.year === formYear)
                        .map((p) => (
                          <option key={p.source_pdf} value={p.key || `pdf:${p.source_pdf}`}>
                            Imported PDF: {p.source_pdf} ({p.count} Qs)
                          </option>
                        ))}
                      <option value="custom">Custom / Manual Questions Only</option>
                    </select>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Available in selected Year {formYear} pool:{' '}
                      <strong className="text-indigo-600 font-bold">
                        {poolCountFor(formYear, formTestType, formQuestionBank)} questions
                      </strong>
                      . Question banks are isolated per test and never overwritten.
                    </p>
                  </div>

                  <div>
                    <label className="block text-slate-800 font-bold mb-1">
                      Questions to Assign {formSelectedQuestionIds.length > 0 ? '(Manual Selection Active)' : '(Server-side Isolated Selection)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, poolCountFor(formYear, formTestType, formQuestionBank))}
                      placeholder="Enter question count"
                      disabled={formSelectedQuestionIds.length > 0}
                      value={formSelectedQuestionIds.length > 0 ? formSelectedQuestionIds.length : formQuestionCount}
                      onChange={(e) => setFormQuestionCount(Number(e.target.value))}
                      className={`w-full bg-white border rounded-xl p-2.5 font-mono text-slate-900 focus:outline-none ${
                        formSelectedQuestionIds.length === 0 &&
                        formQuestions.length === 0 &&
                        formQuestionCount > poolCountFor(formYear, formTestType, formQuestionBank)
                          ? 'border-rose-400 bg-rose-50/40 text-rose-900'
                          : 'border-slate-200 focus:border-indigo-500'
                      }`}
                    />
                    {formSelectedQuestionIds.length > 0 ? (
                      <p className="text-[11px] text-indigo-700 font-semibold mt-1">
                        {formSelectedQuestionIds.length} specific question(s) selected below for this test.
                      </p>
                    ) : formQuestions.length === 0 && formQuestionCount > poolCountFor(formYear, formTestType, formQuestionBank) ? (
                      <p className="text-[11px] text-rose-600 font-semibold mt-1">
                        Only {poolCountFor(formYear, formTestType, formQuestionBank)} questions are available in the selected pool.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 mt-1">
                        Assigns {formQuestionCount} isolated question(s) for {formatDepartmentLabel(formDepartment)} (frozen when student starts).
                      </p>
                    )}
                  </div>
                </div>

                {/* Optional Manual Question Bank Picker */}
                <div className="pt-1">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setShowQuestionPicker((v) => !v)}
                      className="text-xs font-bold text-indigo-700 hover:text-indigo-900 underline underline-offset-2"
                    >
                      {showQuestionPicker
                        ? 'Hide Specific Question Bank Picker'
                        : `Select Specific Questions from Bank (${bankQuestions.length} loaded, ${formSelectedQuestionIds.length} selected)`}
                    </button>
                    {formSelectedQuestionIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFormSelectedQuestionIds([])}
                        className="text-[11px] font-semibold text-rose-600 hover:underline"
                      >
                        Clear Selection ({formSelectedQuestionIds.length})
                      </button>
                    )}
                  </div>

                  {showQuestionPicker && (
                    <div className="mt-2 max-h-48 overflow-y-auto bg-white border border-slate-200 rounded-xl p-2 space-y-1">
                      {loadingBankQuestions ? (
                        <p className="text-[11px] text-slate-500 p-2">Loading bank questions...</p>
                      ) : bankQuestions.length === 0 ? (
                        <p className="text-[11px] text-slate-500 p-2">No bank questions match Year {formYear} and selected pool.</p>
                      ) : (
                        bankQuestions.map((bq) => {
                          const checked = formSelectedQuestionIds.includes(bq.id);
                          return (
                            <label
                              key={bq.id}
                              className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer transition ${
                                checked ? 'bg-indigo-50 border-indigo-300' : 'border-transparent hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setFormSelectedQuestionIds((prev) =>
                                      prev.includes(bq.id)
                                        ? prev.filter((id) => id !== bq.id)
                                        : [...prev, bq.id]
                                    )
                                  }
                                  className="rounded border-slate-300 text-indigo-600"
                                />
                                <span className="truncate font-medium text-slate-800">{bq.title}</span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] uppercase font-mono">
                                  {bq.question_type || 'coding'}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono">
                                  {bq.marks}m
                                </span>
                              </div>
                            </label>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Duration (Minutes)</label>
                  <input
                    type="number"
                    min={5}
                    max={360}
                    value={formDuration}
                    onChange={(e) => setFormDuration(Number(e.target.value))}
                    className="w-full glass-input rounded-xl p-2.5 font-mono text-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Total Marks Target</label>
                  <input
                    type="number"
                    min={10}
                    value={formTotalMarks}
                    onChange={(e) => setFormTotalMarks(Number(e.target.value))}
                    className="w-full glass-input rounded-xl p-2.5 font-mono text-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Passing Marks</label>
                  <input
                    type="number"
                    min={0}
                    value={formPassingMarks}
                    onChange={(e) => setFormPassingMarks(Number(e.target.value))}
                    className="w-full glass-input rounded-xl p-2.5 font-mono text-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Start Window</label>
                  <input
                    type="datetime-local"
                    value={formStartTime}
                    onChange={(e) => setFormStartTime(e.target.value)}
                    className="w-full glass-input rounded-xl p-2.5 text-slate-900 font-mono text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">End Window</label>
                  <input
                    type="datetime-local"
                    value={formEndTime}
                    onChange={(e) => setFormEndTime(e.target.value)}
                    className="w-full glass-input rounded-xl p-2.5 text-slate-900 font-mono text-xs focus:outline-none"
                  />
                </div>
              </div>

              {/* QUESTIONS BUILDER SECTION */}
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900 text-xs uppercase tracking-wider">
                    Questions ({formQuestions.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAddQuestion(!showAddQuestion)}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs flex items-center gap-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showAddQuestion ? 'Cancel' : 'Add Question'}</span>
                  </button>
                </div>

                {/* Sub-form to add question */}
                {showAddQuestion && (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                    <h4 className="font-bold text-slate-800 text-xs">New Coding Question</h4>
                    <div>
                      <input
                        type="text"
                        placeholder="Question Title (e.g. Reverse Linked List)"
                        value={newQTitle}
                        onChange={(e) => setNewQTitle(e.target.value)}
                        className="w-full glass-input rounded-xl p-2 text-xs"
                      />
                    </div>
                    <div>
                      <textarea
                        rows={2}
                        placeholder="Problem description and specifications..."
                        value={newQDesc}
                        onChange={(e) => setNewQDesc(e.target.value)}
                        className="w-full glass-input rounded-xl p-2 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-600 text-[11px] mb-1">Difficulty</label>
                        <select
                          value={newQDiff}
                          onChange={(e: any) => setNewQDiff(e.target.value)}
                          className="w-full glass-input rounded-xl p-2 text-xs"
                        >
                          <option value="easy">Easy</option>
                          <option value="medium">Medium</option>
                          <option value="hard">Hard</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-600 text-[11px] mb-1">Marks</label>
                        <input
                          type="number"
                          value={newQMarks}
                          onChange={(e) => setNewQMarks(Number(e.target.value))}
                          className="w-full glass-input rounded-xl p-2 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-600 text-[11px] mb-1">Sample Input</label>
                        <input
                          type="text"
                          placeholder="e.g. [1, 2, 3]"
                          value={newQInput}
                          onChange={(e) => setNewQInput(e.target.value)}
                          className="w-full glass-input rounded-xl p-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 text-[11px] mb-1">Expected Output</label>
                        <input
                          type="text"
                          placeholder="e.g. [3, 2, 1]"
                          value={newQOutput}
                          onChange={(e) => setNewQOutput(e.target.value)}
                          className="w-full glass-input rounded-xl p-2 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddQuestionToForm}
                      className="px-4 py-2 bg-indigo-600 text-white font-bold rounded-xl text-xs"
                    >
                      Save Question
                    </button>
                  </div>
                )}

                {/* List of current questions in draft */}
                <div className="space-y-2">
                  {formQuestions.map((q, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-white border border-slate-200 rounded-xl flex items-center justify-between"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">
                            Q{idx + 1}. {q.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] uppercase">
                            {q.difficulty}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 line-clamp-1">{q.description}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-slate-700">{q.marks} pts</span>
                        <button
                          type="button"
                          onClick={() => setFormQuestions((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* MODAL FOOTER BUTTONS */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2.5 text-slate-600 hover:bg-slate-100 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={actionLoading}
                onClick={() => handleSaveAssessment('draft')}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition"
              >
                {actionLoading ? 'Saving...' : 'Save as Draft'}
              </button>

              {formStatus !== 'live' && formStatus !== 'draft' && (
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => handleSaveAssessment(formStatus)}
                  className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition"
                >
                  {actionLoading ? 'Saving...' : `Save as ${formStatus.toUpperCase()}`}
                </button>
              )}

              <button
                type="button"
                disabled={actionLoading}
                onClick={() => handleSaveAssessment('live')}
                className="px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/25 transition"
              >
                {actionLoading ? 'Publishing...' : 'Publish Assessment LIVE'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SAFE DELETE / ARCHIVE CONFIRMATION MODAL */}
      {deletingAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                {deletingAssessment.participant_count > 0 ? 'Safely Archive Assessment?' : 'Delete Assessment?'}
              </h3>
              <p className="text-xs text-slate-500">
                {deletingAssessment.participant_count > 0
                  ? `Assessment "${deletingAssessment.title}" has ${deletingAssessment.participant_count} student participant attempts. To protect academic records, it will be safely archived rather than permanently destroyed.`
                  : `Are you sure you want to permanently delete "${deletingAssessment.title}"? There are no candidate submissions associated with it.`}
              </p>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl text-[11px] text-slate-600 space-y-1">
              <div className="flex justify-between">
                <span>Total Questions:</span>
                <span className="font-bold">{deletingAssessment.question_count}</span>
              </div>
              <div className="flex justify-between">
                <span>Participants:</span>
                <span className="font-bold">{deletingAssessment.participant_count}</span>
              </div>
              <div className="flex justify-between">
                <span>Status:</span>
                <span className="font-bold uppercase">{deletingAssessment.status}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeletingAssessment(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs"
              >
                {actionLoading
                  ? 'Processing...'
                  : deletingAssessment.participant_count > 0
                  ? 'Safely Archive'
                  : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* UNARCHIVE CONFIRMATION MODAL */}
      {unarchivingAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-5 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center">
                  <ArchiveRestore className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Unarchive Assessment</h3>
                  <span className="text-[11px] text-slate-400 font-medium">Restore to active repository</span>
                </div>
              </div>
              <button
                onClick={() => setUnarchivingAssessment(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-slate-700 leading-relaxed font-medium">
                Are you sure you want to unarchive this assessment?
              </p>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900 text-xs">{unarchivingAssessment.title}</div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500 font-mono">
                  <span>Code: {unarchivingAssessment.code || unarchivingAssessment.id.slice(0, 8)}</span>
                  <span>•</span>
                  <span>Year {unarchivingAssessment.year}</span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                This will restore the assessment to <strong>Draft</strong> status. It will reappear in standard assessment lists and become available to edit, reschedule, or publish.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setUnarchivingAssessment(null)}
                disabled={actionLoading}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-800 rounded-xl font-medium transition hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleConfirmUnarchive()}
                disabled={actionLoading}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5"
              >
                <ArchiveRestore className={`w-3.5 h-3.5 ${actionLoading ? 'animate-spin' : ''}`} />
                <span>{actionLoading ? 'Unarchiving...' : 'Unarchive Assessment'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
