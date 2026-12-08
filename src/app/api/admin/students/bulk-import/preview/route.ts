import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/session';
import {
  ParsedStudentRowInput,
  parseCsvStudentRows,
  parseExcelStudentRows,
  parsePdfStudentRows,
  validateAndAnnotateStudentRows,
} from '@/lib/students/bulkImport';
import { getExistingStudentsRollMapFromDb } from '@/lib/turso';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const adminCookie = req.cookies.get('jit_admin_session')?.value;
    if (!adminCookie) {
      return NextResponse.json({ success: false, error: 'Admin authentication required.' }, { status: 401 });
    }
    const session = await verifySessionToken(adminCookie);
    if (!session || session.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'Unauthorized: Admin access required.' }, { status: 403 });
    }

    const contentType = req.headers.get('content-type') || '';
    const existingMap = await getExistingStudentsRollMapFromDb();

    // JSON mode: re-validate edited preview rows cleanly before confirmation
    if (contentType.includes('application/json')) {
      const body = (await req.json()) as { rows?: ParsedStudentRowInput[] };
      if (!Array.isArray(body.rows)) {
        return NextResponse.json(
          { success: false, error: 'Rows array is required for preview validation.' },
          { status: 400 }
        );
      }
      const validated = validateAndAnnotateStudentRows(body.rows, existingMap);
      return NextResponse.json({
        success: true,
        fileType: 'edited',
        ...validated,
      });
    }

    // Multipart upload mode (.xlsx, .csv, .pdf)
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json(
        { success: false, error: 'Please upload an Excel (.xlsx), CSV (.csv), or structured PDF (.pdf) file.' },
        { status: 400 }
      );
    }

    if (file.size > 15 * 1024 * 1024) {
      return NextResponse.json(
        { success: false, error: 'Uploaded file exceeds the 15MB size limit.' },
        { status: 400 }
      );
    }

    const filename = file.name.toLowerCase();
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let parsedRows: ParsedStudentRowInput[] = [];
    let fileType: 'xlsx' | 'csv' | 'pdf' = 'csv';

    if (filename.endsWith('.xlsx')) {
      fileType = 'xlsx';
      parsedRows = await parseExcelStudentRows(buffer);
    } else if (filename.endsWith('.csv') || file.type === 'text/csv') {
      fileType = 'csv';
      parsedRows = parseCsvStudentRows(buffer.toString('utf-8'));
    } else if (filename.endsWith('.pdf') || file.type === 'application/pdf') {
      fileType = 'pdf';
      const pdfParsed = await parsePdfStudentRows(buffer);
      if (pdfParsed.isScannedPdf) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Uploaded PDF appears to be a scanned image without selectable text. Please upload a structured text PDF, Excel (.xlsx), or CSV file.',
          },
          { status: 400 }
        );
      }
      parsedRows = pdfParsed.rows;
    } else if (filename.endsWith('.xls')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Legacy binary .xls is not supported. Please save as .xlsx, .csv, or structured .pdf.',
        },
        { status: 400 }
      );
    } else {
      return NextResponse.json(
        { success: false, error: 'Unsupported file type. Allowed formats: .xlsx, .csv, .pdf.' },
        { status: 400 }
      );
    }

    if (parsedRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            'No student rows could be extracted from the uploaded file. Check column headers (Student Name, Roll Number, Department, Year) or download a sample template.',
        },
        { status: 400 }
      );
    }

    const validated = validateAndAnnotateStudentRows(parsedRows, existingMap);

    return NextResponse.json({
      success: true,
      filename: file.name,
      fileType,
      ...validated,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to parse uploaded student roster.';
    console.error('Bulk student preview error:', error);
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
