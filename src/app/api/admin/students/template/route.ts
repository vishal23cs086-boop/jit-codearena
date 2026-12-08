import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/session';
import {
  generateSampleStudentsCsv,
  generateSampleStudentsExcelBuffer,
  generateSampleStudentsPdfBuffer,
} from '@/lib/students/bulkImport';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const adminCookie = req.cookies.get('jit_admin_session')?.value;
    if (!adminCookie) {
      return NextResponse.json({ success: false, error: 'Admin authentication required.' }, { status: 401 });
    }
    const session = await verifySessionToken(adminCookie);
    if (!session || session.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'Unauthorized: Admin access required.' }, { status: 403 });
    }

    const format = (req.nextUrl.searchParams.get('format') || 'xlsx').toLowerCase();

    if (format === 'csv') {
      const csv = generateSampleStudentsCsv();
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="JIT_CodeArena_Students_Template.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'pdf') {
      const pdfBuffer = await generateSampleStudentsPdfBuffer();
      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="JIT_CodeArena_Students_Template.pdf"',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'xlsx' || format === 'excel') {
      const excelBuffer = await generateSampleStudentsExcelBuffer();
      return new NextResponse(new Uint8Array(excelBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="JIT_CodeArena_Students_Template.xlsx"',
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json(
      { success: false, error: 'Unsupported template format. Use xlsx, csv, or pdf.' },
      { status: 400 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to generate template.';
    console.error('Student template download error:', error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
