import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/session';
import { ParsedStudentRowInput } from '@/lib/students/bulkImport';
import { bulkImportStudentsInDb } from '@/lib/turso';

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

    const body = (await req.json()) as {
      confirm?: boolean;
      duplicateMode?: 'skip' | 'update';
      rows?: ParsedStudentRowInput[];
    };

    if (body.confirm !== true) {
      return NextResponse.json(
        { success: false, error: 'Explicit confirmation is required before importing student records.' },
        { status: 400 }
      );
    }

    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No student rows supplied for import.' },
        { status: 400 }
      );
    }

    const duplicateMode = body.duplicateMode === 'update' ? 'update' : 'skip';
    const adminName = (session as { username?: string }).username || session.id || 'Administrator';

    const result = await bulkImportStudentsInDb(body.rows, {
      duplicateMode,
      adminInfo: { name: adminName, role: 'admin' },
    });

    if (result.importedCount === 0 && result.updatedCount === 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            result.skippedCount > 0 || result.invalidCount > 0
              ? `No records imported (${result.skippedCount} duplicate(s) skipped, ${result.invalidCount} invalid row(s)).`
              : 'No valid student rows available to import.',
          result,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Imported ${result.importedCount} student(s)${
        result.updatedCount > 0 ? `, updated ${result.updatedCount}` : ''
      }${result.skippedCount > 0 ? `, skipped ${result.skippedCount} duplicate(s)` : ''}.`,
      result,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to confirm bulk student import.';
    console.error('Bulk student import confirm error:', error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
