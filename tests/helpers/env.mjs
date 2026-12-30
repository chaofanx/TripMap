// Exercise the local HTTP harness even when the deployment gate runs on Vercel.
process.env.NODE_ENV = 'test';
for (const key of Object.keys(process.env)) {
  if (/^(VERCEL|DATABASE_URL|PRISMA_DATABASE_URL|POSTGRES_URL|DIRECT_URL|GITHUB_CLIENT_|GOOGLE_CLIENT_|BETTER_AUTH_|APP_ORIGIN|WEBAUTHN_|APP_ACCESS_CODE|ALLOW_UNAUTHENTICATED|USEFUL_TRAVELOGUE_)/.test(key)) {
    delete process.env[key];
  }
}
