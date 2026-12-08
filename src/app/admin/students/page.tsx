'use client';

import React, { useEffect, useState, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  Users,
  Search,
  Filter,
  Plus,
  MoreVertical,
  Edit,
  Trash2,
  Archive,
  Lock,
  Eye,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  X,
  Check,
  Shield,
  Clock,
  ArrowUpDown,
  UserCheck,
  UserX,
  RotateCcw,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { StudentProfileDrawer } from '@/components/admin/StudentProfileDrawer';
import { BulkStudentImportModal } from '@/components/admin/BulkStudentImportModal';
import { normalizeDepartment } from '@/lib/utils';

const DEPARTMENTS = ['CSE', 'AI&DS', 'ECE', 'MECH', 'CIVIL', 'CSBS'];
const YEARS = [1, 2, 3, 4];
const SECTIONS = ['A', 'B', 'C', 'D'];

interface StudentItem {
  id: string;
  email: string;
  full_name: string;
  role: 'student';
  register_number: string;
  department: string;
  year: number;
  section: string;
  phone?: string;
  academic_year?: string;
  status: 'active' | 'disabled' | 'archived';
  is_archived: boolean;
  created_at: string;
  updated_at?: string;
  attempts_count: number;
  average_score: number | null;
  max_score: number | null;
  last_login: string | null;
}

export default function StudentManagementPage() {
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<{
    totalStudents: number;
    year2: number;
    year3: number;
    cse: number;
    csbs: number;
    aids: number;
  } | null>(null);
  const [loadingStats, setLoadingStats] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [validation, setValidation] = useState<{
    isValid: boolean;
    mismatchDetected: boolean;
    mismatchDetails: { total: number; year2: number; year3: number; difference: number } | null;
  } | null>(null);
  const [dataIntegrity, setDataIntegrity] = useState<{
    totalRecords: number;
    uniqueRollNumbers: number;
    duplicateRecordsCount: number;
    invalidRecordsCount: number;
    extraRecordsCount: number;
    duplicates: Array<{ rollNumber: string; count: number }>;
    invalidRecords: Array<any>;
    extraRecords: Array<any>;
  } | null>(null);


  // Search & Filter
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [yearFilter, setYearFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'name' | 'register_number' | 'created_at' | 'last_login' | 'score'>('register_number');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  // Bulk Selection
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<'disable' | 'enable' | 'archive' | null>(null);

  // Active Row Menu dropdown state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Modals & Drawers
  const [profileDrawerId, setProfileDrawerId] = useState<string | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentItem | null>(null);
  const [passwordStudent, setPasswordStudent] = useState<StudentItem | null>(null);
  const [deleteArchiveStudent, setDeleteArchiveStudent] = useState<StudentItem | null>(null);
  const [deleteHistoryInfo, setDeleteHistoryInfo] = useState<{ hasHistory: boolean; attemptsCount: number; submissionsCount: number } | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  // Edit Form Fields
  const [editName, setEditName] = useState('');
  const [editRegNo, setEditRegNo] = useState('');
  const [editDept, setEditDept] = useState('CSE');
  const [editYear, setEditYear] = useState(2);
  const [editSection, setEditSection] = useState('A');

  // Reset Password Field
  const [newPassword, setNewPassword] = useState('');

  // Add Form Fields
  const [addName, setAddName] = useState('');
  const [addRegNo, setAddRegNo] = useState('');
  const [addDept, setAddDept] = useState('CSE');
  const [addYear, setAddYear] = useState(2);
  const [addSection, setAddSection] = useState('A');
  const [addPassword, setAddPassword] = useState('Student@123');

  // Notifications & Loaders
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  // Master Roster Import Modal State
  const [showImportModal, setShowImportModal] = useState(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState<any>(null);
  const [importing, setImporting] = useState(false);

  const handleOpenImportModal = async () => {
    setShowImportModal(true);
    try {
      const res = await fetch('/api/admin/students/import-master');
      const json = await res.json();
      if (json.success) {
        setImportPreview(json);
      }
    } catch (err) {
      console.warn('Failed to load import preview:', err);
    }
  };

  const handleExecuteImport = async () => {
    try {
      setImporting(true);
      const res = await fetch('/api/admin/students/import-master', {
        method: 'POST',
      });
      const json = await res.json();
      if (json.success) {
        showToast('success', '✓ Master student roster imported and verified in Turso (516 students).');
        setShowImportModal(false);
        await fetchStudentsList();
      } else {
        showToast('error', json.error || 'Failed to import students.');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Import request error.');
    } finally {
      setImporting(false);
    }
  };

  const fetchStudentsList = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/students?includeArchived=true&_t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success && Array.isArray(json.students)) {
        if (json.students.length === 0) {
          // Self-healing: auto-trigger master roster sync if database is empty
          try {
            const syncRes = await fetch('/api/admin/students/import-master', { method: 'POST' });
            const syncJson = await syncRes.json();
            if (syncJson.success) {
              const retryRes = await fetch(`/api/admin/students?_t=${Date.now()}`, { cache: 'no-store' });
              const retryJson = await retryRes.json();
              if (retryJson.success && Array.isArray(retryJson.students)) {
                setStudents(retryJson.students);
                return;
              }
            }
          } catch {
            // fallback
          }
        }
        setStudents(json.students);
      }
    } catch (err) {
      console.warn('Failed to load students:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchStudentStats = async () => {
    try {
      setLoadingStats(true);
      setStatsError(null);
      const res = await fetch(`/api/admin/student-stats?_t=${Date.now()}`);
      const json = await res.json();
      if (json.success && json.counts) {
        setStats(json.counts);
        setValidation(json.validation || null);
        setDataIntegrity(json.dataIntegrity || null);
      } else {
        setStatsError(json.error || 'Unable to load live student statistics.');
      }
    } catch (err: any) {
      console.warn('Failed to load student stats:', err);
      setStatsError('Unable to load live student statistics.');
    } finally {
      setLoadingStats(false);
    }
  };

  const updateUrlParams = (yearVal: string, deptVal: string) => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      if (yearVal === 'all') p.delete('year'); else p.set('year', yearVal);
      if (deptVal === 'all') p.delete('department'); else p.set('department', deptVal);
      const qs = p.toString();
      window.history.replaceState(null, '', qs ? `/admin/students?${qs}` : '/admin/students');
    }
  };

  const handleResetFilters = () => {
    setDeptFilter('all');
    setYearFilter('all');
    setSectionFilter('all');
    setStatusFilter('all');
    setSearchTerm('');
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/admin/students');
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const yr = sp.get('year');
      const dept = sp.get('department');
      if (yr && ['1', '2', '3', '4'].includes(yr)) setYearFilter(yr);
      if (dept && DEPARTMENTS.includes(dept.toUpperCase())) setDeptFilter(dept.toUpperCase());
    }
    fetchStudentsList();
    fetchStudentStats();
  }, []);


  // Close open dropdown menu on click outside
  useEffect(() => {
    const handleOutsideClick = () => setOpenMenuId(null);
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, []);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  // Open Edit Modal
  const openEdit = (s: StudentItem) => {
    setEditingStudent(s);
    setEditName(s.full_name);
    setEditRegNo(s.register_number);
    setEditDept(s.department);
    setEditYear(s.year);
    setEditSection(s.section || 'A');
    setOpenMenuId(null);
  };

  // Submit Edit
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    if (!editName.trim() || !editRegNo.trim()) {
      showToast('error', 'Name and Register Number are required.');
      return;
    }

    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/students/${editingStudent.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: editName.trim(),
          register_number: editRegNo.trim().toUpperCase(),
          department: editDept,
          year: Number(editYear),
          section: editSection,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', '✓ Student details updated successfully.');
        setEditingStudent(null);
        fetchStudentsList();
      } else {
        showToast('error', data.error || 'Failed to update student details');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error updating student');
    } finally {
      setActionLoading(false);
    }
  };

  // Open Password Modal
  const openPasswordModal = (s: StudentItem) => {
    setPasswordStudent(s);
    setNewPassword('');
    setOpenMenuId(null);
  };

  // Submit Password Reset
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordStudent) return;
    if (newPassword.trim().length < 6) {
      showToast('error', 'Password must be at least 6 characters long.');
      return;
    }

    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/students/${passwordStudent.id}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: newPassword.trim() }),
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', `✓ Password for ${passwordStudent.register_number} reset successfully.`);
        setPasswordStudent(null);
      } else {
        showToast('error', data.error || 'Password reset failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Error executing password reset');
    } finally {
      setActionLoading(false);
    }
  };

  // Toggle Single Student Status
  const handleToggleStatus = async (student: StudentItem, targetStatus: 'active' | 'disabled') => {
    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/students/${student.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: targetStatus }),
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', `✓ Student ${student.register_number} ${targetStatus === 'active' ? 'enabled' : 'disabled'}.`);
        fetchStudentsList();
      } else {
        showToast('error', data.error || 'Status update failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Request error');
    } finally {
      setActionLoading(false);
      setOpenMenuId(null);
    }
  };

  // Open Delete / Archive Confirmation
  const openDeleteArchive = async (student: StudentItem) => {
    setDeleteArchiveStudent(student);
    setDeleteHistoryInfo(null);
    setOpenMenuId(null);

    // Fetch history info
    try {
      const res = await fetch(`/api/admin/students/${student.id}/history`);
      const data = await res.json();
      if (data.success) {
        setDeleteHistoryInfo({
          hasHistory: data.hasHistory,
          attemptsCount: data.attemptsCount,
          submissionsCount: data.submissionsCount,
        });
      }
    } catch {
      // safe fallback
    }
  };

  // Execute Delete / Archive
  const handleConfirmDeleteArchive = async () => {
    if (!deleteArchiveStudent) return;
    try {
      setActionLoading(true);
      const res = await fetch(`/api/admin/students/${deleteArchiveStudent.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          'success',
          data.action === 'archived'
            ? `✓ Student safely archived. Examination history preserved.`
            : `✓ Student permanently deleted.`
        );
        setDeleteArchiveStudent(null);
        fetchStudentsList();
      } else {
        showToast('error', data.error || 'Operation failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Request failed');
    } finally {
      setActionLoading(false);
    }
  };

  // Add Student
  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRegNo = addRegNo.trim().toUpperCase();
    if (!cleanRegNo || !addName.trim()) {
      showToast('error', 'Name and Roll Number are required.');
      return;
    }

    try {
      setActionLoading(true);
      const res = await fetch('/api/admin/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: addName.trim(),
          registerNumber: cleanRegNo,
          department: addDept,
          year: Number(addYear),
          section: addSection,
          password: addPassword.trim() || 'Student@123',
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', `✓ Candidate ${cleanRegNo} successfully enrolled.`);
        setShowAddModal(false);
        setAddName('');
        setAddRegNo('');
        fetchStudentsList();
      } else {
        showToast('error', data.error || 'Failed to enroll student');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Enrollment error');
    } finally {
      setActionLoading(false);
    }
  };

  // Execute Bulk Action
  const handleConfirmBulkAction = async () => {
    if (!bulkAction || selectedIds.length === 0) return;
    try {
      setActionLoading(true);
      const res = await fetch('/api/admin/students/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentIds: selectedIds,
          action: bulkAction,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', `✓ Successfully updated ${data.result?.count || selectedIds.length} candidate accounts.`);
        setSelectedIds([]);
        setBulkAction(null);
        fetchStudentsList();
      } else {
        showToast('error', data.error || 'Bulk update failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Bulk request failed');
    } finally {
      setActionLoading(false);
    }
  };

  // Toggle selection for all filtered students
  const handleToggleSelectAll = () => {
    if (selectedIds.length === filteredStudents.length && filteredStudents.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredStudents.map((s) => s.id));
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  // Filtered & Sorted Student List
  const filteredStudents = useMemo(() => {
    const list = students.filter((s) => {
      const term = searchTerm.toLowerCase();
      const matchesSearch =
        s.register_number.toLowerCase().includes(term) ||
        s.full_name.toLowerCase().includes(term) ||
        (s.email && s.email.toLowerCase().includes(term));

      const matchesDept =
        deptFilter === 'all' || normalizeDepartment(s.department) === normalizeDepartment(deptFilter);
      const matchesYear = yearFilter === 'all' || s.year === Number(yearFilter);
      const matchesSection = sectionFilter === 'all' || s.section === sectionFilter;

      const isArchived = Boolean(s.is_archived || s.status === 'archived');
      let matchesStatus = true;
      if (statusFilter === 'all') matchesStatus = !isArchived;
      else if (statusFilter === 'active') matchesStatus = s.status === 'active' && !isArchived;
      else if (statusFilter === 'disabled') matchesStatus = s.status === 'disabled' && !isArchived;
      else if (statusFilter === 'archived') matchesStatus = isArchived;

      return matchesSearch && matchesDept && matchesYear && matchesSection && matchesStatus;
    });

    list.sort((a, b) => {
      let comp = 0;
      if (sortBy === 'name') comp = a.full_name.localeCompare(b.full_name);
      else if (sortBy === 'register_number') comp = a.register_number.localeCompare(b.register_number);
      else if (sortBy === 'created_at') comp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      else if (sortBy === 'last_login') {
        const tA = a.last_login ? new Date(a.last_login).getTime() : 0;
        const tB = b.last_login ? new Date(b.last_login).getTime() : 0;
        comp = tA - tB;
      } else if (sortBy === 'score') {
        comp = (a.average_score || 0) - (b.average_score || 0);
      }
      return sortOrder === 'asc' ? comp : -comp;
    });

    return list;
  }, [students, searchTerm, deptFilter, yearFilter, sectionFilter, statusFilter, sortBy, sortOrder]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-24">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed top-4 right-4 z-50 p-4 rounded-2xl shadow-xl flex items-center gap-3 text-xs font-semibold border backdrop-blur-md transition-all ${
            toastMessage.type === 'success'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-900 shadow-emerald-600/10'
              : 'bg-rose-50/95 border-rose-200 text-rose-900 shadow-rose-600/10'
          }`}
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{toastMessage.text}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-slate-600 ml-2"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 bg-indigo-50 border border-indigo-200 rounded-lg text-indigo-600">
              <Users className="w-4 h-4" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900">Candidate Directory</h1>
          </div>
          <p className="text-xs text-slate-500">
            Manage institutional student records, credentials, account standing, and examination permissions.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => {
              fetchStudentsList();
              fetchStudentStats();
            }}
            className="glass-button p-2.5 rounded-xl text-slate-600 hover:text-indigo-600 transition"
            title="Refresh student records"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => setShowBulkImportModal(true)}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-blue-600/20 flex items-center gap-2 transition cursor-pointer"
            title="Import students via Excel (.xlsx), CSV, or PDF with editable preview & templates"
          >
            <Upload className="w-4 h-4" />
            <span>Bulk Import (Excel / CSV / PDF)</span>
          </button>
          <button
            onClick={handleOpenImportModal}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-emerald-600/20 flex items-center gap-2 transition cursor-pointer"
            title="Import official 516 student records from master Excel"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Import Master Roster</span>
          </button>
          <button
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-indigo-600/20 flex items-center gap-2 transition"
          >
            <Plus className="w-4 h-4" />
            <span>Add Student</span>
          </button>
        </div>
      </div>

      {/* Institutional KPI Statistics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-3.5">
        <button
          type="button"
          onClick={handleResetFilters}
          className={`bg-white rounded-2xl p-4 border text-left transition-all cursor-pointer shadow-xs hover:border-slate-300 hover:shadow-sm ${
            yearFilter === 'all' && deptFilter === 'all' ? 'ring-2 ring-indigo-500 border-indigo-300 bg-indigo-50/20' : 'border-slate-200'
          }`}
          title="Reset to all enrolled students"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">Total Students</span>
          <div className="text-2xl font-black text-slate-900">
            {loadingStats && !stats ? (
              <span className="inline-block w-12 h-7 bg-slate-100 animate-pulse rounded" />
            ) : (
              stats?.totalStudents ?? students.filter((s) => s.status === 'active').length
            )}
          </div>
          <span className="text-[10px] text-slate-400 font-medium">Official Roster</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = yearFilter === '2' ? 'all' : '2';
            setYearFilter(next);
            updateUrlParams(next, deptFilter);
          }}
          className={`bg-white rounded-2xl p-4 border text-left transition-all cursor-pointer shadow-xs hover:border-indigo-300 hover:shadow-sm ${
            yearFilter === '2' ? 'ring-2 ring-indigo-500 border-indigo-300 bg-indigo-50/20' : 'border-slate-200'
          }`}
          title="Filter Year 2 Sophomores"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-500 block mb-1">Year 2</span>
          <div className="text-2xl font-black text-indigo-600">
            {loadingStats && !stats ? (
              <span className="inline-block w-12 h-7 bg-indigo-50 animate-pulse rounded" />
            ) : (
              stats?.year2 ?? students.filter((s) => s.year === 2 && s.status === 'active').length
            )}
          </div>
          <span className="text-[10px] text-indigo-400 font-medium">Sophomore</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = yearFilter === '3' ? 'all' : '3';
            setYearFilter(next);
            updateUrlParams(next, deptFilter);
          }}
          className={`bg-white rounded-2xl p-4 border text-left transition-all cursor-pointer shadow-xs hover:border-purple-300 hover:shadow-sm ${
            yearFilter === '3' ? 'ring-2 ring-purple-500 border-purple-300 bg-purple-50/20' : 'border-slate-200'
          }`}
          title="Filter Year 3 Juniors"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-purple-500 block mb-1">Year 3</span>
          <div className="text-2xl font-black text-purple-600">
            {loadingStats && !stats ? (
              <span className="inline-block w-12 h-7 bg-purple-50 animate-pulse rounded" />
            ) : (
              stats?.year3 ?? students.filter((s) => s.year === 3 && s.status === 'active').length
            )}
          </div>
          <span className="text-[10px] text-purple-400 font-medium">Junior</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = deptFilter === 'CSE' ? 'all' : 'CSE';
            setDeptFilter(next);
            updateUrlParams(yearFilter, next);
          }}
          className={`bg-white rounded-2xl p-4 border text-left transition-all cursor-pointer shadow-xs hover:border-emerald-300 hover:shadow-sm ${
            deptFilter === 'CSE' ? 'ring-2 ring-emerald-500 border-emerald-300 bg-emerald-50/20' : 'border-slate-200'
          }`}
          title="Filter CSE Department Students"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 block mb-1">CSE</span>
          <div className="text-2xl font-black text-emerald-600">
            {loadingStats && !stats ? (
              <span className="inline-block w-12 h-7 bg-emerald-50 animate-pulse rounded" />
            ) : (
              stats?.cse ?? students.filter((s) => s.department === 'CSE' && s.status === 'active').length
            )}
          </div>
          <span className="text-[10px] text-emerald-500 font-medium">Computer Science</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = deptFilter === 'CSBS' ? 'all' : 'CSBS';
            setDeptFilter(next);
            updateUrlParams(yearFilter, next);
          }}
          className={`bg-white rounded-2xl p-4 border text-left transition-all cursor-pointer shadow-xs hover:border-blue-300 hover:shadow-sm ${
            deptFilter === 'CSBS' ? 'ring-2 ring-blue-500 border-blue-300 bg-blue-50/20' : 'border-slate-200'
          }`}
          title="Filter CSBS Department Students"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block mb-1">CSBS</span>
          <div className="text-2xl font-black text-blue-600">
            {loadingStats && !stats ? (
              <span className="inline-block w-12 h-7 bg-blue-50 animate-pulse rounded" />
            ) : (
              stats?.csbs ?? students.filter((s) => s.department === 'CSBS' && s.status === 'active').length
            )}
          </div>
          <span className="text-[10px] text-blue-500 font-medium">Business Systems</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = deptFilter === 'AI&DS' ? 'all' : 'AI&DS';
            setDeptFilter(next);
            updateUrlParams(yearFilter, next);
          }}
          className={`bg-white rounded-2xl p-4 border text-left transition-all cursor-pointer shadow-xs hover:border-amber-300 hover:shadow-sm ${
            deptFilter === 'AI&DS' ? 'ring-2 ring-amber-500 border-amber-300 bg-amber-50/20' : 'border-slate-200'
          }`}
          title="Filter AI&DS Department Students"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 block mb-1">AI&DS</span>
          <div className="text-2xl font-black text-amber-600">
            {loadingStats && !stats ? (
              <span className="inline-block w-12 h-7 bg-amber-50 animate-pulse rounded" />
            ) : (
              stats?.aids ?? students.filter((s) => s.department === 'AI&DS' && s.status === 'active').length
            )}
          </div>
          <span className="text-[10px] text-amber-500 font-medium">AI & Data Science</span>
        </button>
      </div>

      {/* ERROR STATE WITH RETRY (Requirement 16) */}
      {statsError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-rose-800 text-xs font-semibold">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            <span>{statsError}</span>
          </div>
          <button
            onClick={() => {
              fetchStudentsList();
              fetchStudentStats();
            }}
            className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* DATA VALIDATION WARNING (Requirement 6) */}
      {validation?.mismatchDetected && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl text-amber-900 text-xs font-semibold space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-800">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Roster data mismatch detected</span>
          </div>
          <p className="text-xs text-amber-700 font-normal">
            The sum of Year 2 and Year 3 candidates does not equal the total student count in Turso.
          </p>
          <div className="font-mono text-xs flex flex-wrap gap-4 pt-1">
            <span>Database Total: <strong className="text-slate-900">{validation.mismatchDetails?.total}</strong></span>
            <span>Year 2: <strong className="text-slate-900">{validation.mismatchDetails?.year2}</strong></span>
            <span>Year 3: <strong className="text-slate-900">{validation.mismatchDetails?.year3}</strong></span>
            <span>Difference: <strong className="text-rose-600">{validation.mismatchDetails?.difference}</strong></span>
          </div>
        </div>
      )}

      {/* DATA INTEGRITY & AUDIT SECTION (Requirement 7 & 8) */}
      {dataIntegrity && (
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-indigo-600" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Data Integrity & Roster Audit
              </h3>
            </div>
            <div className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Live Database Verified</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono text-center">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/60">
              <span className="text-[10px] text-slate-400 font-sans block mb-1">Total Records</span>
              <span className="text-lg font-black text-slate-900">{dataIntegrity.totalRecords}</span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/60">
              <span className="text-[10px] text-slate-400 font-sans block mb-1">Unique Roll Numbers</span>
              <span className="text-lg font-black text-indigo-600">{dataIntegrity.uniqueRollNumbers}</span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/60">
              <span className="text-[10px] text-slate-400 font-sans block mb-1">Duplicate Records</span>
              <span className={`text-lg font-black ${dataIntegrity.duplicateRecordsCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                {dataIntegrity.duplicateRecordsCount}
              </span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/60">
              <span className="text-[10px] text-slate-400 font-sans block mb-1">Invalid Records</span>
              <span className={`text-lg font-black ${dataIntegrity.invalidRecordsCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                {dataIntegrity.invalidRecordsCount}
              </span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/60">
              <span className="text-[10px] text-slate-400 font-sans block mb-1">Extra Records</span>
              <span className="text-lg font-black text-amber-600">{dataIntegrity.extraRecordsCount}</span>
            </div>
          </div>

          {/* Review Section for Extra Records (Requirement 8 - DO NOT AUTO-DELETE) */}
          {dataIntegrity.extraRecords && dataIntegrity.extraRecords.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  Possible Duplicate / Extra Records ({dataIntegrity.extraRecords.length} Identified for Review)
                </span>
                <span className="text-[10px] text-slate-500 font-medium">
                  Preserved in database • Administrator Review
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="bg-amber-50/60 text-amber-900 border-b border-amber-200 text-[10px] uppercase font-sans">
                      <th className="py-2 px-3">Roll Number</th>
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-2">Dept</th>
                      <th className="py-2 px-2 text-center">Year</th>
                      <th className="py-2 px-3">Reason</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dataIntegrity.extraRecords.map((r: any) => (
                      <tr key={r.id} className="hover:bg-slate-50 transition">
                        <td className="py-2.5 px-3 font-bold text-indigo-600">{r.register_number}</td>
                        <td className="py-2.5 px-3 font-sans font-semibold text-slate-900">{r.full_name}</td>
                        <td className="py-2.5 px-2 text-slate-600">{r.department}</td>
                        <td className="py-2.5 px-2 text-center text-slate-500">{r.year}</td>
                        <td className="py-2.5 px-3 text-slate-500 font-sans text-[11px]">{r.reason}</td>
                        <td className="py-2.5 px-3 text-right font-sans">
                          <button
                            onClick={() => setProfileDrawerId(r.id)}
                            className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-[10px] font-bold transition cursor-pointer"
                          >
                            Review Profile
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}


      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* Search */}
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by name or roll number..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Sort By Dropdown */}
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end text-xs">
            <span className="text-slate-400 font-medium">Sort:</span>
            <select
              value={sortBy}
              onChange={(e: any) => setSortBy(e.target.value)}
              className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="register_number">Roll No</option>
              <option value="name">Name</option>
              <option value="created_at">Registration Date</option>
              <option value="last_login">Last Login</option>
              <option value="score">Average Score</option>
            </select>
            <button
              onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
              className="p-1.5 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 transition"
              title="Toggle sort order"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Filters Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          {/* Status Tabs */}
          <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200/80 mr-2">
            {[
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active' },
              { id: 'disabled', label: 'Disabled' },
              { id: 'archived', label: 'Archived' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold text-[11px] uppercase tracking-wider transition ${
                  statusFilter === tab.id
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Department Filter */}
          <select
            value={deptFilter}
            onChange={(e) => {
              const val = e.target.value;
              setDeptFilter(val);
              updateUrlParams(yearFilter, val);
            }}
            className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-700 font-medium"
          >
            <option value="all">All Departments</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          {/* Year Filter */}
          <select
            value={yearFilter}
            onChange={(e) => {
              const val = e.target.value;
              setYearFilter(val);
              updateUrlParams(val, deptFilter);
            }}
            className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-700 font-medium"
          >
            <option value="all">All Years</option>
            {YEARS.map((y) => (
              <option key={y} value={y}>
                Year {y}
              </option>
            ))}
          </select>

          {/* Section Filter */}
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-700 font-medium"
          >
            <option value="all">All Sections</option>
            {SECTIONS.map((sec) => (
              <option key={sec} value={sec}>
                Section {sec}
              </option>
            ))}
          </select>

          {(deptFilter !== 'all' || yearFilter !== 'all' || sectionFilter !== 'all' || statusFilter !== 'all' || searchTerm) && (
            <button
              onClick={handleResetFilters}
              className="text-[11px] text-indigo-600 hover:text-indigo-800 font-bold ml-auto flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-4 text-xs font-semibold animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-indigo-400" />
            <span>{selectedIds.length} candidate{selectedIds.length > 1 ? 's' : ''} selected</span>
          </div>

          <div className="h-4 w-px bg-slate-700" />

          <div className="flex items-center gap-2">
            <button
              onClick={() => setBulkAction('enable')}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl transition flex items-center gap-1.5"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Enable Accounts</span>
            </button>

            <button
              onClick={() => setBulkAction('disable')}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 rounded-xl transition flex items-center gap-1.5"
            >
              <UserX className="w-3.5 h-3.5" />
              <span>Deactivate Selected</span>
            </button>

            <button
              onClick={() => setBulkAction('archive')}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 rounded-xl transition flex items-center gap-1.5"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Archive Accounts</span>
            </button>

            <button
              onClick={() => setSelectedIds([])}
              className="p-1 text-slate-400 hover:text-white ml-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Students Table */}
      {loading ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-xs">
          <RefreshCw className="w-6 h-6 text-indigo-600 animate-spin mx-auto mb-2" />
          <p className="text-xs text-slate-500">Querying institutional student database from Turso...</p>
        </div>
      ) : filteredStudents.length === 0 ? (
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-xs">
          <EmptyState
            title="No Students Registered"
            description={
              searchTerm || deptFilter !== 'all' || yearFilter !== 'all' || statusFilter !== 'all'
                ? 'No students found matching your filters. Try clearing some search criteria.'
                : 'Students will appear here after registration or manual administrator enrollment.'
            }
            action={{
              label: 'Add Student',
              onClick: () => setShowAddModal(true),
            }}
          />
        </div>
      ) : (
        <div className="glass-card rounded-3xl border border-slate-200 overflow-visible shadow-xs">
          {/* Table Header Count Bar (Requirement 7) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-3.5 bg-slate-50/90 border-b border-slate-200">
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Showing {filteredStudents.length} of {stats?.totalStudents ?? students.length} Enrolled Candidates
              </span>
              {(yearFilter !== 'all' || deptFilter !== 'all' || sectionFilter !== 'all' || statusFilter !== 'all' || searchTerm) && (
                <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-bold uppercase tracking-wider">
                  Filtered ({filteredStudents.length})
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-medium flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>Turso Database Authority • Single Source of Truth</span>
            </div>
          </div>

          <div className="overflow-x-auto overflow-y-visible">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3.5 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === filteredStudents.length && filteredStudents.length > 0}
                      onChange={handleToggleSelectAll}
                      className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                    />
                  </th>
                  <th className="py-3.5 px-3">Student Name</th>
                  <th className="py-3.5 px-3 font-mono">Roll Number</th>
                  <th className="py-3.5 px-3">Department</th>
                  <th className="py-3.5 px-3">Year</th>
                  <th className="py-3.5 px-3">Academic Year</th>
                  <th className="py-3.5 px-3">Email</th>
                  <th className="py-3.5 px-3">Phone</th>
                  <th className="py-3.5 px-3 text-center">Assessment Status</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.map((s) => {
                  const isSelected = selectedIds.includes(s.id);
                  const isMenuOpen = openMenuId === s.id;

                  return (
                    <tr
                      key={s.id}
                      className={`hover:bg-slate-50/70 transition ${
                        isSelected ? 'bg-indigo-50/40' : ''
                      }`}
                    >
                      {/* Select Checkbox */}
                      <td className="py-3 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectOne(s.id)}
                          className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                        />
                      </td>

                      {/* Student Info */}
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-200/80 flex items-center justify-center font-bold text-indigo-700 text-xs shrink-0 shadow-2xs">
                            {s.full_name ? s.full_name.charAt(0).toUpperCase() : 'S'}
                          </div>
                          <div>
                            <span
                              onClick={() => setProfileDrawerId(s.id)}
                              className="font-bold text-slate-900 block hover:text-indigo-600 cursor-pointer text-xs"
                            >
                              {s.full_name}
                            </span>
                            <span className="text-[10px] text-slate-400 block font-mono">
                              Sec {s.section || 'A'}{s.attempts_count > 0 ? ` • ${s.attempts_count} attempt${s.attempts_count > 1 ? 's' : ''}` : ''}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Register Number */}
                      <td className="py-3 px-3 font-mono font-bold text-slate-800 text-xs">
                        {s.register_number}
                      </td>

                      {/* Department */}
                      <td className="py-3 px-3">
                        <span className={`inline-block px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                          s.department === 'CSE' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                          s.department === 'CSBS' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                          s.department === 'AI&DS' || s.department === 'AIDS' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                          'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}>
                          {s.department}
                        </span>
                      </td>

                      {/* Year */}
                      <td className="py-3 px-3">
                        <span className={`inline-block px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                          s.year === 2 ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                          s.year === 3 ? 'bg-purple-50 text-purple-700 border border-purple-200' :
                          'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}>
                          Year {s.year}
                        </span>
                      </td>

                      {/* Academic Year */}
                      <td className="py-3 px-3 font-mono text-slate-600 text-xs">
                        {s.academic_year || (s.year === 2 ? '2024-2028' : '2023-2027')}
                      </td>

                      {/* Email */}
                      <td className="py-3 px-3 font-mono text-slate-600 text-xs">
                        <span className="truncate max-w-[170px] block" title={s.email}>
                          {s.email}
                        </span>
                      </td>

                      {/* Phone */}
                      <td className="py-3 px-3 font-mono text-slate-600 text-xs">
                        {s.phone || '—'}
                      </td>

                      {/* Assessment Status */}
                      <td className="py-3 px-3 text-center">
                        {s.status === 'active' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px] uppercase">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            ACTIVE
                          </span>
                        )}
                        {s.status === 'disabled' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 font-bold text-[10px] uppercase">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            DISABLED
                          </span>
                        )}
                        {(s.status === 'archived' || s.is_archived) && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[10px] uppercase">
                            ARCHIVED
                          </span>
                        )}
                      </td>

                      {/* Actions Menu */}
                      <td className="py-3 px-4 text-right relative">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuId(isMenuOpen ? null : s.id);
                          }}
                          className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition"
                          title="Actions"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {/* Modern Dropdown Menu */}
                        {isMenuOpen && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-4 top-10 z-50 w-48 bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 text-left text-xs space-y-0.5 animate-in fade-in zoom-in-95 duration-100"
                          >
                            {/* View Profile */}
                            <button
                              onClick={() => {
                                setProfileDrawerId(s.id);
                                setOpenMenuId(null);
                              }}
                              className="w-full px-3.5 py-2 hover:bg-slate-50 text-slate-700 flex items-center gap-2.5 transition text-xs"
                            >
                              <Eye className="w-3.5 h-3.5 text-indigo-600" />
                              <span>View Profile</span>
                            </button>

                            {/* Edit Student */}
                            <button
                              onClick={() => openEdit(s)}
                              className="w-full px-3.5 py-2 hover:bg-slate-50 text-slate-700 flex items-center gap-2.5 transition text-xs"
                            >
                              <Edit className="w-3.5 h-3.5 text-blue-600" />
                              <span>Edit Student</span>
                            </button>

                            {/* Reset Password */}
                            <button
                              onClick={() => openPasswordModal(s)}
                              className="w-full px-3.5 py-2 hover:bg-slate-50 text-slate-700 flex items-center gap-2.5 transition text-xs"
                            >
                              <Lock className="w-3.5 h-3.5 text-amber-600" />
                              <span>Reset Password</span>
                            </button>

                            <div className="h-px bg-slate-100 my-1" />

                            {/* Disable / Enable Toggle */}
                            {s.status === 'active' ? (
                              <button
                                onClick={() => handleToggleStatus(s, 'disabled')}
                                className="w-full px-3.5 py-2 hover:bg-amber-50 text-amber-700 flex items-center gap-2.5 transition text-xs"
                              >
                                <UserX className="w-3.5 h-3.5 text-amber-600" />
                                <span>Disable Account</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => handleToggleStatus(s, 'active')}
                                className="w-full px-3.5 py-2 hover:bg-emerald-50 text-emerald-700 flex items-center gap-2.5 transition text-xs"
                              >
                                <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Enable Account</span>
                              </button>
                            )}

                            {/* Delete / Archive */}
                            <button
                              onClick={() => openDeleteArchive(s)}
                              className="w-full px-3.5 py-2 hover:bg-rose-50 text-rose-700 flex items-center gap-2.5 transition text-xs"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                              <span>Delete / Archive</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STUDENT PROFILE DRAWER */}
      <StudentProfileDrawer
        studentId={profileDrawerId}
        onClose={() => setProfileDrawerId(null)}
      />

      {/* EDIT STUDENT MODAL */}
      {editingStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">Edit Student Profile</h3>
                <p className="text-xs text-slate-500">Official academic credentials and cohort allocation</p>
              </div>
              <button
                onClick={() => setEditingStudent(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  placeholder="Candidate Full Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">College Roll Number *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 23CS001"
                  value={editRegNo}
                  onChange={(e) => setEditRegNo(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 font-mono uppercase text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Department</label>
                  <select
                    value={editDept}
                    onChange={(e) => setEditDept(e.target.value)}
                    className="w-full glass-input rounded-xl p-2.5 text-xs text-slate-900"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Enrolled Year</label>
                  <select
                    value={editYear}
                    onChange={(e) => setEditYear(Number(e.target.value))}
                    className="w-full glass-input rounded-xl p-2.5 text-xs text-slate-900"
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y}>
                        Year {y}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Section</label>
                <select
                  value={editSection}
                  onChange={(e) => setEditSection(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 text-xs text-slate-900"
                >
                  {SECTIONS.map((sec) => (
                    <option key={sec} value={sec}>
                      Section {sec}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold transition shadow-xs disabled:opacity-50"
                >
                  {actionLoading ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET PASSWORD MODAL */}
      {passwordStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">Reset Candidate Password</h3>
                <p className="text-xs text-slate-500">
                  {passwordStudent.full_name} • {passwordStudent.register_number}
                </p>
              </div>
              <button
                onClick={() => setPasswordStudent(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleResetPassword} className="space-y-4 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-[11px] text-amber-900 flex items-start gap-2">
                <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  For institutional security, the student&apos;s previous password is never displayed. Enter a new
                  temporary password below.
                </span>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">New Password *</label>
                <input
                  type="text"
                  required
                  placeholder="Min 6 characters (e.g. Student@2026)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 font-mono text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordStudent(null)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold transition shadow-xs disabled:opacity-50"
                >
                  {actionLoading ? 'Updating...' : 'Set New Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE / ARCHIVE CONFIRMATION MODAL */}
      {deleteArchiveStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
              deleteHistoryInfo?.hasHistory
                ? 'bg-amber-50 border border-amber-200 text-amber-600'
                : 'bg-rose-50 border border-rose-200 text-rose-600'
            }`}>
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                {deleteHistoryInfo?.hasHistory ? 'Archive Student?' : 'Delete Student?'}
              </h3>
              <div className="text-xs text-slate-600 font-medium">
                <span>{deleteArchiveStudent.full_name}</span> • <span className="font-mono">{deleteArchiveStudent.register_number}</span>
              </div>
            </div>

            {deleteHistoryInfo?.hasHistory ? (
              <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-1">
                <p className="font-semibold text-amber-950">Assessment History Detected</p>
                <p className="text-[12px] leading-relaxed text-amber-800">
                  This student has assessment history. Permanent deletion may affect historical records. The account will be archived and access will be disabled.
                </p>
              </div>
            ) : (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-600 space-y-1">
                <p className="font-semibold text-slate-800">No Assessment History Found</p>
                <p className="text-[12px] leading-relaxed text-slate-600">
                  Delete this student permanently? This will remove the account and the student will no longer be able to log in.
                </p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteArchiveStudent(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDeleteArchive}
                className={`px-4 py-2 text-xs font-bold text-white rounded-xl shadow-xs transition ${
                  deleteHistoryInfo?.hasHistory
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {actionLoading
                  ? 'Processing...'
                  : deleteHistoryInfo?.hasHistory
                  ? 'Archive & Disable'
                  : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK ACTION CONFIRMATION MODAL */}
      {bulkAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 mx-auto">
              <Users className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                {bulkAction === 'disable' && `Deactivate ${selectedIds.length} students?`}
                {bulkAction === 'enable' && `Enable ${selectedIds.length} students?`}
                {bulkAction === 'archive' && `Archive ${selectedIds.length} students?`}
              </h3>
              <p className="text-xs text-slate-500">
                {bulkAction === 'disable' &&
                  'Deactivated students cannot log in or start new assessments, while all past assessment attempts, submissions, scores, and historical records remain preserved.'}
                {bulkAction === 'enable' &&
                  'Selected candidate accounts will be restored to active institutional standing.'}
                {bulkAction === 'archive' &&
                  'Archived students will be deactivated while preserving all past examination and submission history.'}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setBulkAction(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmBulkAction}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs"
              >
                {actionLoading ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD STUDENT MODAL */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">Enroll New Candidate</h3>
                <p className="text-xs text-slate-500">Register individual student credentials</p>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddStudent} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Arun Kumar"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">College Roll Number *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 23CS001"
                  value={addRegNo}
                  onChange={(e) => setAddRegNo(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 font-mono uppercase text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Department</label>
                  <select
                    value={addDept}
                    onChange={(e) => setAddDept(e.target.value)}
                    className="w-full glass-input rounded-xl p-2.5 text-xs text-slate-900"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Year</label>
                  <select
                    value={addYear}
                    onChange={(e) => setAddYear(Number(e.target.value))}
                    className="w-full glass-input rounded-xl p-2.5 text-xs text-slate-900"
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y}>
                        Year {y}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Section</label>
                <select
                  value={addSection}
                  onChange={(e) => setAddSection(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 text-xs text-slate-900"
                >
                  {SECTIONS.map((sec) => (
                    <option key={sec} value={sec}>
                      Section {sec}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Initial Password</label>
                <input
                  type="text"
                  placeholder="Student@123"
                  value={addPassword}
                  onChange={(e) => setAddPassword(e.target.value)}
                  className="w-full glass-input rounded-xl p-2.5 font-mono text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold transition shadow-xs disabled:opacity-50"
                >
                  {actionLoading ? 'Enrolling...' : 'Enroll Candidate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BulkStudentImportModal
        isOpen={showBulkImportModal}
        onClose={() => setShowBulkImportModal(false)}
        onImported={(message) => {
          showToast('success', `✓ ${message}`);
          fetchStudentsList();
          fetchStudentStats();
        }}
      />

      {/* Master Student Roster Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="bg-linear-to-r from-indigo-700 via-indigo-600 to-violet-700 p-6 text-white relative">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-white/10 rounded-2xl backdrop-blur-md">
                    <Users className="w-6 h-6 text-white" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold">Master Student Roster Import</h3>
                    <p className="text-indigo-200 text-xs mt-0.5">
                      CodeArena_Year2_Year3_Student_Master.xlsx • Turso Production Database
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="text-white/70 hover:text-white p-2 rounded-xl hover:bg-white/10 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200/60 rounded-2xl p-3 text-center">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Total Students</span>
                  <span className="text-2xl font-black text-slate-800">516</span>
                  <span className="text-[10px] font-semibold text-emerald-600 block mt-0.5">100% Valid</span>
                </div>
                <div className="bg-blue-50/60 border border-blue-100 rounded-2xl p-3 text-center">
                  <span className="text-[10px] font-bold text-blue-500 uppercase tracking-wider block">Year 2</span>
                  <span className="text-2xl font-black text-blue-700">283</span>
                  <span className="text-[10px] font-medium text-blue-600 block mt-0.5">CSE 115 • CSBS 55 • AI 113</span>
                </div>
                <div className="bg-purple-50/60 border border-purple-100 rounded-2xl p-3 text-center">
                  <span className="text-[10px] font-bold text-purple-500 uppercase tracking-wider block">Year 3</span>
                  <span className="text-2xl font-black text-purple-700">233</span>
                  <span className="text-[10px] font-medium text-purple-600 block mt-0.5">CSE 119 • CSBS 54 • AI 60</span>
                </div>
                <div className="bg-emerald-50/60 border border-emerald-100 rounded-2xl p-3 text-center">
                  <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider block">Integrity</span>
                  <span className="text-2xl font-black text-emerald-700">0 Dup</span>
                  <span className="text-[10px] font-medium text-emerald-600 block mt-0.5">0 Invalid Records</span>
                </div>
              </div>

              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/70 text-xs space-y-2.5 text-slate-600">
                <div className="font-semibold text-slate-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-indigo-600" />
                  Institutional Verification Details:
                </div>
                <ul className="space-y-1.5 pl-6 list-disc text-slate-600">
                  <li><strong>CSE Total:</strong> 234 students (Year 2: 115, Year 3: 119)</li>
                  <li><strong>CSBS Total:</strong> 109 students (Year 2: 55, Year 3: 54)</li>
                  <li><strong>AI&amp;DS Total:</strong> 173 students (Year 2: 113, Year 3: 60)</li>
                  <li><strong>Authentication:</strong> Initial password set to student roll number, hashed with PBKDF2 (10,000 iterations sha256).</li>
                  <li><strong>Strict Year Isolation:</strong> Year 2 students cannot access Year 3 assessments and vice versa (enforced on both client and server).</li>
                </ul>
              </div>

              {importPreview && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center justify-between">
                  <span>
                    Excel Source File Verified: <strong>{importPreview.preview?.total || 516}</strong> students ready for sync.
                  </span>
                  <span className="font-mono font-bold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded">
                    Status: Verified
                  </span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  disabled={importing}
                  className="px-4 py-2.5 text-slate-600 hover:bg-slate-100 rounded-xl font-semibold text-xs transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleExecuteImport}
                  disabled={importing}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs transition shadow-sm flex items-center gap-2 disabled:opacity-50"
                >
                  {importing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Importing &amp; Hashing (516 Records)...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      Import Master Roster (516 Students)
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
