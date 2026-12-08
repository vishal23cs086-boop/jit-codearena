import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/session';
import { bulkUpdateStudentsInDb } from '@/lib/turso';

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

    const body = await req.json();
    const { studentIds, action } = body;

    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No students selected for bulk operation.' },
        { status: 400 }
      );
    }

    if (!['disable', 'deactivate', 'enable', 'archive'].includes(action)) {
      return NextResponse.json(
        { success: false, error: 'Invalid bulk action. Allowed: disable, deactivate, enable, archive' },
        { status: 400 }
      );
    }

    const adminName = (session as { username?: string }).username || session.id || 'Admin Controller';
    const result = await bulkUpdateStudentsInDb(studentIds, action, {
      name: adminName,
      role: 'admin',
    });

    return NextResponse.json({
      success: true,
      message: `Successfully processed ${result.count} students. Assessment attempts, submissions, and scores remain preserved.`,
      result,
    });
  } catch (error: any) {
    console.error('Bulk student operation error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to execute bulk operation' },
      { status: 500 }
    );
  }
}
