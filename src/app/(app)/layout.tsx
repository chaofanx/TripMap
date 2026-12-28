import type { ReactNode } from 'react';
import { requireServerSession } from '@server/nextAuth.ts';

export const dynamic = 'force-dynamic';

export default async function AppLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireServerSession();
  return <>{children}</>;
}
