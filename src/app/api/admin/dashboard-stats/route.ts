import { NextRequest, NextResponse } from 'next/server';
import { getDashboardStatsFromDb } from '@/lib/turso';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const assessmentId = req.nextUrl.searchParams.get('assessmentId') || 'global';
    const department = req.nextUrl.searchParams.get('department') || undefined;
    const yearStr = req.nextUrl.searchParams.get('year');
    const year = yearStr && yearStr !== 'all' && !isNaN(Number(yearStr)) ? Number(yearStr) : undefined;

    const stats = await getDashboardStatsFromDb(assessmentId, { department, year });
    return NextResponse.json({
      success: true,
      stats,
    });
  } catch (error: any) {
    console.error('Fetch dashboard stats error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to fetch dashboard stats' },
      { status: 500 }
    );
  }
}
