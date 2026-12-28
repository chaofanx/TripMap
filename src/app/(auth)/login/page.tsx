import { redirect } from 'next/navigation';
import { getAuthBootstrapState } from '@server/auth.ts';
import { getConfiguredOAuthProviders } from '@server/betterAuth.ts';
import { getServerSession } from '@server/nextAuth.ts';
import { safeNextPath } from '@server/routeUtils.ts';
import { LoginForm } from '@/components/auth/LoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; authError?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next, '/');
  const session = await getServerSession();
  if (session) {
    redirect(nextPath);
  }

  const bootstrap = await getAuthBootstrapState();
  const oauthProviders = bootstrap.needsSetup ? [] : getConfiguredOAuthProviders();
  const initialError = params.authError
    ? '第三方认证失败，请先用密码登录并在账号设置中绑定第三方账号'
    : '';

  return (
    <main className="min-h-dvh w-full flex items-center justify-center tripmap-ambient-bg p-4">
      <LoginForm
        misconfigured={bootstrap.misconfigured}
        needsSetup={bootstrap.needsSetup}
        setupRequiresAccessCode={bootstrap.needsSetup ? bootstrap.setupRequiresAccessCode : undefined}
        legacyTripCount={bootstrap.needsSetup ? bootstrap.legacyTripCount : undefined}
        oauthProviders={oauthProviders}
        nextPath={nextPath}
        initialError={initialError}
      />
    </main>
  );
}
