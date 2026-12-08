import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { extractText } from 'unpdf';

export const VALID_STUDENT_DEPARTMENTS = ['CSE', 'AI&DS', 'CSBS', 'ECE', 'MECH', 'CIVIL'] as const;
export const SAMPLE_STUDENT_TEMPLATE_ROWS: Array<{
  full_name: string;
  register_number: string;
  department: string;
  year: number;
  section: string;
  email: string;
  phone: string;
}> = [
  {
    full_name: 'Aravindh Kumar S',
    register_number: '24CS901',
    department: 'CSE',
    year: 2,
    section: 'A',
    email: '24cs901@student.jit.edu',
    phone: '9876543210',
  },
  {
    full_name: 'Divya Bharathi R',
    register_number: '24CS902',
    department: 'CSE',
    year: 2,
    section: 'B',
    email: '24cs902@student.jit.edu',
    phone: '9876543211',
  },
  {
    full_name: 'Harishankar M',
    register_number: '24AD901',
    department: 'AI&DS',
    year: 2,
    section: 'A',
    email: '24ad901@student.jit.edu',
    phone: '9876543212',
  },
  {
    full_name: 'Keerthana V',
    register_number: '24CB901',
    department: 'CSBS',
    year: 2,
    section: 'A',
    email: '24cb901@student.jit.edu',
    phone: '9876543213',
  },
  {
    full_name: 'Nithish Kumar P',
    register_number: '23CS901',
    department: 'CSE',
    year: 3,
    section: 'A',
    email: '23cs901@student.jit.edu',
    phone: '9876543214',
  },
  {
    full_name: 'Priyadharshini K',
    register_number: '23AD901',
    department: 'AI&DS',
    year: 3,
    section: 'A',
    email: '23ad901@student.jit.edu',
    phone: '9876543215',
  },
];

export interface ParsedStudentRowInput {
  row_number: number;
  full_name: string;
  register_number: string;
  department: string;
  year: number | string | null;
  section?: string;
  email?: string;
  phone?: string;
  password?: string;
}

export interface ExistingStudentRecordSummary {
  id: string;
  register_number: string;
  full_name: string;
  department: string;
  year: number;
  status: string;
}

export interface ValidatedStudentImportRow {
  row_number: number;
  full_name: string;
  register_number: string;
  department: string;
  year: number | null;
  section: string;
  email: string;
  phone: string;
  password?: string;
  status: 'valid' | 'invalid' | 'duplicate';
  errors: string[];
  warnings: string[];
  duplicate_in_file: boolean;
  duplicate_of_row?: number;
  exists_in_db: boolean;
  existing_student?: ExistingStudentRecordSummary;
}

export interface BulkImportPreviewSummary {
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  duplicatesInFile: number;
  duplicatesInDb: number;
  readyToInsert: number;
}

type CanonicalColumnKey =
  | 'sno'
  | 'full_name'
  | 'register_number'
  | 'department'
  | 'year'
  | 'section'
  | 'email'
  | 'phone'
  | 'password';

/**
 * Normalizes student department names without collapsing empty or unknown values to 'ALL'.
 */
export function normalizeStudentDepartment(rawDept: unknown): string {
  const cleaned = String(rawDept ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');

  if (!cleaned) return '';

  if (
    cleaned === 'AI&DS' ||
    cleaned === 'AIDS' ||
    cleaned === 'AI & DS' ||
    cleaned === 'AI-DS' ||
    cleaned === 'ARTIFICIAL INTELLIGENCE AND DATA SCIENCE' ||
    cleaned === 'AI AND DS'
  ) {
    return 'AI&DS';
  }
  if (
    cleaned === 'CSE' ||
    cleaned === 'COMPUTER SCIENCE' ||
    cleaned === 'COMPUTER SCIENCE AND ENGINEERING'
  ) {
    return 'CSE';
  }
  if (
    cleaned === 'CSBS' ||
    cleaned === 'COMPUTER SCIENCE AND BUSINESS SYSTEMS'
  ) {
    return 'CSBS';
  }
  if (cleaned === 'ECE' || cleaned === 'ELECTRONICS AND COMMUNICATION ENGINEERING') {
    return 'ECE';
  }
  if (cleaned === 'MECH' || cleaned === 'MECHANICAL' || cleaned === 'MECHANICAL ENGINEERING') {
    return 'MECH';
  }
  if (cleaned === 'CIVIL' || cleaned === 'CIVIL ENGINEERING') {
    return 'CIVIL';
  }

  return cleaned;
}

/**
 * Parses common year representations ('2', 'Year 2', '2nd Year', 'II', 'III', etc.) into 1..4.
 */
export function parseAcademicYearValue(rawYear: unknown): number | null {
  if (typeof rawYear === 'number') {
    return Number.isInteger(rawYear) && rawYear >= 1 && rawYear <= 4 ? rawYear : null;
  }

  const text = String(rawYear ?? '').trim().toUpperCase();
  if (!text) return null;

  if (/^(I|1|1ST|FIRST)(\s+YEAR)?$/.test(text)) return 1;
  if (/^(II|2|2ND|SECOND)(\s+YEAR)?$/.test(text)) return 2;
  if (/^(III|3|3RD|THIRD)(\s+YEAR)?$/.test(text)) return 3;
  if (/^(IV|4|4TH|FOURTH)(\s+YEAR)?$/.test(text)) return 4;

  const yearPrefix = text.match(/^(?:YEAR|YR)\s*[-:]?\s*([1-4])$/);
  if (yearPrefix) return Number(yearPrefix[1]);

  const anyDigit = text.match(/\b([1-4])(?:ST|ND|RD|TH)?\s*(?:YR|YEAR)\b/);
  if (anyDigit) return Number(anyDigit[1]);

  return null;
}

function mapHeaderToColumnKey(header: string): CanonicalColumnKey | null {
  const norm = header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (!norm) return null;
  if (norm === 's no' || norm === 'sno' || norm === 'sl no' || norm === 'serial' || norm === 'no' || norm === '#') {
    return 'sno';
  }
  if (
    norm === 'student name' ||
    norm === 'name' ||
    norm === 'full name' ||
    norm === 'candidate name' ||
    norm === 'fullname'
  ) {
    return 'full_name';
  }
  if (
    norm === 'roll number' ||
    norm === 'roll no' ||
    norm === 'rollno' ||
    norm === 'register number' ||
    norm === 'reg no' ||
    norm === 'regno' ||
    norm === 'register no' ||
    norm === 'reg number'
  ) {
    return 'register_number';
  }
  if (norm === 'department' || norm === 'dept' || norm === 'branch' || norm === 'programme' || norm === 'program') {
    return 'department';
  }
  if (norm === 'year' || norm === 'academic year' || norm === 'yr' || norm === 'study year') {
    return 'year';
  }
  if (norm === 'section' || norm === 'sec') {
    return 'section';
  }
  if (norm === 'email' || norm === 'email id' || norm === 'mail' || norm === 'gmail') {
    return 'email';
  }
  if (norm === 'phone' || norm === 'mobile' || norm === 'phone number' || norm === 'contact') {
    return 'phone';
  }
  if (norm === 'password' || norm === 'initial password') {
    return 'password';
  }
  return null;
}

function convertMatrixRowsToParsedInputs(matrix: string[][]): ParsedStudentRowInput[] {
  const nonEmptyRows = matrix
    .map((cells, idx) => ({
      cells: cells.map((c) => c.trim()),
      originalRow: idx + 1,
    }))
    .filter((r) => r.cells.some((c) => c.length > 0));

  if (nonEmptyRows.length === 0) return [];

  // Search top 5 rows for a header row containing at least 2 recognized student columns
  let headerIdx = -1;
  let columnMap = new Map<number, CanonicalColumnKey>();

  for (let i = 0; i < Math.min(5, nonEmptyRows.length); i++) {
    const candidateMap = new Map<number, CanonicalColumnKey>();
    nonEmptyRows[i].cells.forEach((cell, colIdx) => {
      const key = mapHeaderToColumnKey(cell);
      if (key && !Array.from(candidateMap.values()).includes(key)) {
        candidateMap.set(colIdx, key);
      }
    });
    const recognizedCore = ['full_name', 'register_number', 'department', 'year'].filter((k) =>
      Array.from(candidateMap.values()).includes(k as CanonicalColumnKey)
    );
    if (recognizedCore.length >= 2) {
      headerIdx = i;
      columnMap = candidateMap;
      break;
    }
  }

  // Fallback headerless mapping: (Student Name, Roll Number, Department, Year, [Section, Email, Phone])
  const startDataIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
  if (headerIdx < 0) {
    columnMap = new Map<number, CanonicalColumnKey>([
      [0, 'full_name'],
      [1, 'register_number'],
      [2, 'department'],
      [3, 'year'],
      [4, 'section'],
      [5, 'email'],
      [6, 'phone'],
    ]);
  }

  const parsed: ParsedStudentRowInput[] = [];
  for (let i = startDataIdx; i < nonEmptyRows.length; i++) {
    const row = nonEmptyRows[i];
    const record: Record<string, string> = {};
    columnMap.forEach((key, colIdx) => {
      if (key !== 'sno') {
        record[key] = (row.cells[colIdx] || '').trim();
      }
    });

    const hasContent =
      Boolean(record.full_name) ||
      Boolean(record.register_number) ||
      Boolean(record.department) ||
      Boolean(record.year);

    if (!hasContent) continue;

    parsed.push({
      row_number: row.originalRow,
      full_name: record.full_name || '',
      register_number: record.register_number || '',
      department: record.department || '',
      year: record.year || '',
      section: record.section || '',
      email: record.email || '',
      phone: record.phone || '',
      password: record.password || undefined,
    });
  }

  return parsed;
}

/**
 * RFC-4180 compliant CSV parser that handles BOM, CRLF/LF, and quoted fields.
 */
export function parseCsvStudentRows(csvText: string): ParsedStudentRowInput[] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField);
      matrix.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField);
      matrix.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    matrix.push(currentRow);
  }

  return convertMatrixRowsToParsedInputs(matrix);
}

/**
 * Parses an uploaded Excel (.xlsx) workbook using ExcelJS.
 */
export async function parseExcelStudentRows(buffer: Uint8Array | Buffer): Promise<ParsedStudentRowInput[]> {
  const workbook = new ExcelJS.Workbook();
  const nodeBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  // ExcelJS runtime accepts standard Node Buffer cleanly across types
  await workbook.xlsx.load(nodeBuffer as unknown as ArrayBuffer);

  // Pick the first worksheet containing rows (skipping instructions sheets if another sheet has student headers)
  const worksheet =
    workbook.worksheets.find(
      (ws) => ws.rowCount > 0 && !ws.name.toLowerCase().includes('instruction')
    ) || workbook.worksheets[0];

  if (!worksheet) return [];

  const matrix: string[][] = [];
  const maxCols = Math.max(worksheet.columnCount || 7, 7);

  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let col = 1; col <= maxCols; col++) {
      const cell = row.getCell(col);
      let text = '';
      try {
        text = cell.text ?? '';
      } catch {
        text = cell.value !== null && cell.value !== undefined ? String(cell.value) : '';
      }
      cells.push(String(text).trim());
    }
    matrix.push(cells);
  });

  return convertMatrixRowsToParsedInputs(matrix);
}

const PDF_LINE_HEADER_IGNORE =
  /^(?:jit\b|jansons\b|student\s*name|roll\s*no|roll\s*number|register\s*number|page\s+\d+|department|bulk\s+student|sample\s+)/i;

function extractStructuredStudentLine(line: string, rowNum: number): ParsedStudentRowInput | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length < 6) return null;
  if (PDF_LINE_HEADER_IGNORE.test(trimmed)) return null;

  // 1. Delimited columns: pipe '|', tab '\t', comma ',', or >=2 spaces
  let parts = trimmed.includes('|')
    ? trimmed.split('|').map((p) => p.trim()).filter(Boolean)
    : trimmed.includes('\t')
    ? trimmed.split('\t').map((p) => p.trim()).filter(Boolean)
    : trimmed.split(/\s{2,}/).map((p) => p.trim()).filter(Boolean);

  // Strip leading serial number if present (e.g., "1", "1.", "01")
  if (parts.length >= 5 && /^\d{1,4}\.?$/.test(parts[0])) {
    parts = parts.slice(1);
  }

  if (parts.length >= 4) {
    // Support both [Name, Roll, Dept, Year, ...] and [Roll, Name, Dept, Year, ...]
    const p0 = parts[0];
    const p1 = parts[1];
    const rollRegex = /^[A-Z0-9_-]{4,20}$/i;
    const p0HasDigit = /\d/.test(p0) && rollRegex.test(p0) && !/\s/.test(p0);
    const p1HasDigit = /\d/.test(p1) && rollRegex.test(p1) && !/\s/.test(p1);

    if (p1HasDigit && !p0HasDigit) {
      return {
        row_number: rowNum,
        full_name: p0,
        register_number: p1.toUpperCase(),
        department: parts[2] || '',
        year: parts[3] || '',
        section: parts[4] || '',
        email: parts[5] || '',
        phone: parts[6] || '',
      };
    }

    if (p0HasDigit) {
      return {
        row_number: rowNum,
        register_number: p0.toUpperCase(),
        full_name: p1,
        department: parts[2] || '',
        year: parts[3] || '',
        section: parts[4] || '',
        email: parts[5] || '',
        phone: parts[6] || '',
      };
    }
  }

  // 2. Single-space separated structured table line (e.g., extracted by unpdf when column gaps collapse)
  // Matches: "[Optional SNo] <Name tokens> <RollNumber> <Department> <Year> [Section] [Email] [Phone]"
  const linePattern =
    /^(?:\d{1,4}\.?\s+)?(.+?)\s+([0-9]{2}[A-Z]{2,5}[0-9]{2,4}|[A-Z0-9_-]*\d[A-Z0-9_-]{3,16})\s+(AI\s*&\s*DS|AI&DS|AIDS|CSE|CSBS|ECE|MECH|CIVIL)\s+(?:YEAR\s*)?([1-4]|I{1,3}|IV)(?:ST|ND|RD|TH)?(?:\s+([A-D]))?(?:\s+([^\s@]+@[^\s@]+\.[^\s@]+))?(?:\s+(\d{7,15}))?$/i;

  const m = trimmed.match(linePattern);
  if (m) {
    return {
      row_number: rowNum,
      full_name: m[1].trim(),
      register_number: m[2].trim().toUpperCase(),
      department: m[3].trim(),
      year: m[4].trim(),
      section: (m[5] || '').trim(),
      email: (m[6] || '').trim(),
      phone: (m[7] || '').trim(),
    };
  }

  // Also check [RollNumber] [Name] [Department] [Year] ordering
  const rollFirstPattern =
    /^(?:\d{1,4}\.?\s+)?([0-9]{2}[A-Z]{2,5}[0-9]{2,4}|[A-Z0-9_-]*\d[A-Z0-9_-]{3,16})\s+(.+?)\s+(AI\s*&\s*DS|AI&DS|AIDS|CSE|CSBS|ECE|MECH|CIVIL)\s+(?:YEAR\s*)?([1-4]|I{1,3}|IV)(?:ST|ND|RD|TH)?(?:\s+([A-D]))?(?:\s+([^\s@]+@[^\s@]+\.[^\s@]+))?(?:\s+(\d{7,15}))?$/i;
  const mRollFirst = trimmed.match(rollFirstPattern);
  if (mRollFirst) {
    return {
      row_number: rowNum,
      register_number: mRollFirst[1].trim().toUpperCase(),
      full_name: mRollFirst[2].trim(),
      department: mRollFirst[3].trim(),
      year: mRollFirst[4].trim(),
      section: (mRollFirst[5] || '').trim(),
      email: (mRollFirst[6] || '').trim(),
      phone: (mRollFirst[7] || '').trim(),
    };
  }

  return null;
}

/**
 * Parses a structured PDF student roster via `unpdf`.
 */
export async function parsePdfStudentRows(buffer: Uint8Array | Buffer): Promise<{
  rows: ParsedStudentRowInput[];
  totalPages: number;
  isScannedPdf: boolean;
}> {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded PDF file is empty.');
  }
  const header = Buffer.from(buffer.slice(0, 5)).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('Invalid file format. Uploaded file does not start with %PDF-.');
  }

  const uint8 =
    buffer instanceof Uint8Array
      ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new Uint8Array(buffer);

  const extracted = await extractText(uint8, { mergePages: false });
  const pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text || '')];
  const fullText = pages.join('\n');
  const isScannedPdf = fullText.replace(/\s+/g, '').length < 30;

  if (isScannedPdf) {
    return { rows: [], totalPages: extracted.totalPages || pages.length, isScannedPdf: true };
  }

  const lines = fullText.split(/\r?\n/);
  const rows: ParsedStudentRowInput[] = [];
  let rowIndex = 1;

  for (const line of lines) {
    const parsed = extractStructuredStudentLine(line, rowIndex);
    if (parsed) {
      rows.push(parsed);
      rowIndex++;
    }
  }

  // Fallback for CSV-like comma lines inside PDF
  if (rows.length === 0 && lines.some((l) => l.includes(','))) {
    const csvRows = parseCsvStudentRows(fullText);
    return {
      rows: csvRows,
      totalPages: extracted.totalPages || pages.length,
      isScannedPdf: false,
    };
  }

  return {
    rows,
    totalPages: extracted.totalPages || pages.length,
    isScannedPdf: false,
  };
}

/**
 * Validates parsed/edited rows and flags in-file and database duplicates.
 */
export function validateAndAnnotateStudentRows(
  rawRows: ParsedStudentRowInput[],
  existingByRegNo: Map<string, ExistingStudentRecordSummary>
): {
  rows: ValidatedStudentImportRow[];
  summary: BulkImportPreviewSummary;
} {
  const seenRolls = new Map<string, number>();
  const rows: ValidatedStudentImportRow[] = [];

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i];
    const rowNum = Number(raw.row_number || i + 1);
    const fullName = String(raw.full_name || '').trim();
    const regNo = String(raw.register_number || '').trim().toUpperCase();
    const dept = normalizeStudentDepartment(raw.department);
    const parsedYear = parseAcademicYearValue(raw.year);
    const section = String(raw.section || 'A').trim().toUpperCase().slice(0, 4) || 'A';
    const rawEmail = String(raw.email || '').trim().toLowerCase();
    const email = rawEmail || (regNo ? `${regNo.toLowerCase()}@student.jit.edu` : '');
    const phone = String(raw.phone || '').trim();

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!fullName || fullName.length < 2) {
      errors.push('Student Name is required (at least 2 characters).');
    }
    if (!regNo) {
      errors.push('Roll Number is required.');
    } else if (!/^[A-Z0-9_-]{3,24}$/.test(regNo)) {
      errors.push('Roll Number must be 3–24 alphanumeric characters (no spaces).');
    }
    if (!dept) {
      errors.push('Department is required (CSE, AI&DS, CSBS, ECE, MECH, CIVIL).');
    } else if (!(VALID_STUDENT_DEPARTMENTS as readonly string[]).includes(dept)) {
      errors.push(`Unsupported department "${raw.department}". Use CSE, AI&DS, CSBS, ECE, MECH, or CIVIL.`);
    }
    if (!parsedYear) {
      errors.push('Year is required (1, 2, 3, or 4).');
    }
    if (rawEmail && (!rawEmail.includes('@') || !rawEmail.includes('.'))) {
      errors.push(`Invalid email format "${rawEmail}".`);
    }

    let duplicateInFile = false;
    let duplicateOfRow: number | undefined;
    if (regNo) {
      const earlierRow = seenRolls.get(regNo);
      if (earlierRow !== undefined) {
        duplicateInFile = true;
        duplicateOfRow = earlierRow;
        errors.push(`Duplicate Roll Number in uploaded file (first appeared at row #${earlierRow}).`);
      } else {
        seenRolls.set(regNo, rowNum);
      }
    }

    const dbMatch = regNo ? existingByRegNo.get(regNo) : undefined;
    const existsInDb = Boolean(dbMatch);
    if (existsInDb && dbMatch) {
      warnings.push(
        `Already exists in database (${dbMatch.full_name} • ${dbMatch.department} Year ${dbMatch.year} • ${dbMatch.status.toUpperCase()}).`
      );
    }

    let status: 'valid' | 'invalid' | 'duplicate' = 'valid';
    if (errors.length > 0 && !duplicateInFile) {
      status = 'invalid';
    } else if (duplicateInFile || existsInDb) {
      status = 'duplicate';
    }

    rows.push({
      row_number: rowNum,
      full_name: fullName,
      register_number: regNo,
      department: dept || String(raw.department || '').trim(),
      year: parsedYear,
      section,
      email,
      phone,
      password: raw.password ? String(raw.password) : undefined,
      status,
      errors,
      warnings,
      duplicate_in_file: duplicateInFile,
      duplicate_of_row: duplicateOfRow,
      exists_in_db: existsInDb,
      existing_student: dbMatch,
    });
  }

  const valid = rows.filter((r) => r.status === 'valid').length;
  const invalid = rows.filter((r) => r.status === 'invalid').length;
  const duplicates = rows.filter((r) => r.status === 'duplicate').length;
  const duplicatesInFile = rows.filter((r) => r.duplicate_in_file).length;
  const duplicatesInDb = rows.filter((r) => r.exists_in_db).length;

  return {
    rows,
    summary: {
      total: rows.length,
      valid,
      invalid,
      duplicates,
      duplicatesInFile,
      duplicatesInDb,
      readyToInsert: valid,
    },
  };
}

/**
 * Generates a downloadable CSV template with Student Name, Roll Number, Department, Year, Section, Email, Phone.
 */
export function generateSampleStudentsCsv(): string {
  const header = ['Student Name', 'Roll Number', 'Department', 'Year', 'Section', 'Email', 'Phone'];
  const lines = [header.join(',')];
  for (const row of SAMPLE_STUDENT_TEMPLATE_ROWS) {
    const vals = [
      row.full_name,
      row.register_number,
      row.department,
      String(row.year),
      row.section,
      row.email,
      row.phone,
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
    lines.push(vals.join(','));
  }
  return lines.join('\r\n');
}

/**
 * Generates a styled Excel (.xlsx) template workbook using ExcelJS.
 */
export async function generateSampleStudentsExcelBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'JIT CodeArena Examination Cell';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Students');
  sheet.columns = [
    { header: 'Student Name', key: 'full_name', width: 26 },
    { header: 'Roll Number', key: 'register_number', width: 16 },
    { header: 'Department', key: 'department', width: 14 },
    { header: 'Year', key: 'year', width: 10 },
    { header: 'Section', key: 'section', width: 10 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Phone', key: 'phone', width: 15 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF4338CA' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 24;

  for (const row of SAMPLE_STUDENT_TEMPLATE_ROWS) {
    sheet.addRow(row);
  }

  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const notesSheet = workbook.addWorksheet('Instructions');
  notesSheet.columns = [
    { header: 'Field', key: 'field', width: 20 },
    { header: 'Requirement', key: 'req', width: 65 },
  ];
  notesSheet.getRow(1).font = { bold: true };
  notesSheet.addRows([
    { field: 'Student Name', req: 'Required. Full name of the candidate.' },
    { field: 'Roll Number', req: 'Required & unique. Used for login and initial default password.' },
    { field: 'Department', req: 'Required. Supported: CSE, AI&DS, CSBS (plus ECE, MECH, CIVIL).' },
    { field: 'Year', req: 'Required. Academic year 1, 2, 3, or 4.' },
    { field: 'Section', req: 'Optional. Defaults to A.' },
    { field: 'Email', req: 'Optional. Defaults to <rollno>@student.jit.edu.' },
    { field: 'Phone', req: 'Optional. Candidate mobile number.' },
  ]);

  const raw = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
}

/**
 * Generates a structured PDF roster template readable both visually and by parsePdfStudentRows.
 */
export async function generateSampleStudentsPdfBuffer(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([612, 792]);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontSans = await pdfDoc.embedFont(StandardFonts.Helvetica);

  page.drawText('JIT CodeArena - Sample Student Bulk Import Roster', {
    x: 42,
    y: 742,
    size: 14,
    font: fontBold,
    color: rgb(0.18, 0.16, 0.45),
  });

  page.drawText(
    'Columns: Student Name | Roll Number | Department (CSE / AI&DS / CSBS) | Year (1-4) | Section',
    {
      x: 42,
      y: 722,
      size: 9.5,
      font: fontSans,
      color: rgb(0.35, 0.4, 0.48),
    }
  );

  // Header line
  page.drawLine({
    start: { x: 42, y: 706 },
    end: { x: 570, y: 706 },
    thickness: 1,
    color: rgb(0.75, 0.78, 0.85),
  });

  page.drawText('Student Name               | Roll Number | Department | Year | Section', {
    x: 42,
    y: 688,
    size: 10,
    font: fontBold,
    color: rgb(0.1, 0.14, 0.22),
  });

  page.drawLine({
    start: { x: 42, y: 680 },
    end: { x: 570, y: 680 },
    thickness: 0.75,
    color: rgb(0.82, 0.85, 0.9),
  });

  let y = 660;
  for (const row of SAMPLE_STUDENT_TEMPLATE_ROWS) {
    const line = [
      row.full_name.padEnd(26, ' '),
      row.register_number.padEnd(11, ' '),
      row.department.padEnd(10, ' '),
      String(row.year).padEnd(4, ' '),
      row.section,
    ].join(' | ');

    page.drawText(line, {
      x: 42,
      y,
      size: 10,
      font: fontMono,
      color: rgb(0.15, 0.18, 0.25),
    });
    y -= 22;
  }

  page.drawText('Note: Initial login password defaults to the Roll Number (hashed securely in database).', {
    x: 42,
    y: y - 20,
    size: 9,
    font: fontSans,
    color: rgb(0.4, 0.45, 0.52),
  });

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}
