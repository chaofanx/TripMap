import { getValidInviteByCode } from '@server/auth.ts';
import { getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { InviteAcceptForm, type ServerInviteView } from '@/components/auth/InviteAcceptForm';

export const dynamic = 'force-dynamic';

export default async function InvitePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const decodedCode = decodeURIComponent(code);
  const [invite, session] = await Promise.all([
    getValidInviteByCode(decodedCode),
    getServerSession(),
  ]);

  let view: ServerInviteView = { valid: false, message: '邀请链接无效、已使用或已过期' };
  if (invite) {
    const prisma = getPrisma();
    let targetDisplayName: string | undefined;
    let targetUsername: string | undefined;
    if (invite.kind === 'recovery' && invite.targetUserId) {
      const target = await prisma.user.findUnique({
        where: { id: invite.targetUserId },
        select: { displayName: true, username: true },
      });
      targetDisplayName = target?.displayName;
      targetUsername = target?.username;
    }

    let alreadyMember = false;
    if (session && invite.tripId) {
      if (invite.trip?.workspaceId === session.user.id) {
        alreadyMember = true;
      } else {
        const membership = await prisma.tripMember.findUnique({
          where: { tripId_userId: { tripId: invite.tripId, userId: session.user.id } },
          select: { id: true },
        });
        alreadyMember = Boolean(membership);
      }
    }

    let travelerName: string | undefined;
    if (invite.travelerId && invite.trip?.data && typeof invite.trip.data === 'object') {
      const travelers = (invite.trip.data as { travelers?: Array<{ id?: string; name?: string }> }).travelers;
      travelerName = travelers?.find((t) => t.id === invite.travelerId)?.name;
    }

    view = {
      valid: true,
      kind: (invite.kind as 'invite' | 'recovery' | 'trip') || 'invite',
      label: invite.label,
      role: invite.role === 'admin' ? 'admin' : 'member',
      inviterName: invite.createdBy.displayName || invite.createdBy.username,
      targetDisplayName,
      targetUsername,
      tripId: invite.tripId,
      tripName: invite.trip?.name,
      travelerName,
      allowSignup: invite.allowSignup,
      alreadyMember,
    };
  }

  return (
    <main className="min-h-dvh w-full flex items-center justify-center tripmap-ambient-bg p-4">
      <InviteAcceptForm
        code={decodedCode}
        invite={view}
        currentUserName={session?.user.displayName ?? null}
      />
    </main>
  );
}
