import { NextRequest, NextResponse } from 'next/server';
import { getDashboardDrilldownFromDb } from '@/lib/turso';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const category = searchParams.get('category') || 'students';
    const department = searchParams.get('department') || undefined;
    const yearStr = searchParams.get('year');
    const year = yearStr && yearStr !== 'all' && !isNaN(Number(yearStr)) ? Number(yearStr) : undefined;

    const records = await getDashboardDrilldownFromDb(category, { department, year });

    return NextResponse.json({
      success: true,
      category,
      count: records.length,
      records,
    });
  } catch (error: any) {
    console.error('Fetch dashboard drill-down error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to fetch drill-down records' },
      { status: 500 }
    );
  }
}
