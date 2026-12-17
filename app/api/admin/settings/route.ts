import { NextResponse } from 'next/server';
import { getAuthErrorStatus, requireAdminRequest } from '../../../../src/lib/admin-server-auth';

function removedResponse() {
  return NextResponse.json(
    { success: false, error: 'Legacy plaintext password settings are disabled.' },
    { status: 410 },
  );
}

export async function GET(request: Request) {
  try {
    await requireAdminRequest(request);
    return removedResponse();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unauthorized' },
      { status: getAuthErrorStatus(error) },
    );
  }
}

export async function POST(request: Request) {
  try {
    await requireAdminRequest(request);
    return removedResponse();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unauthorized' },
      { status: getAuthErrorStatus(error) },
    );
  }
}
