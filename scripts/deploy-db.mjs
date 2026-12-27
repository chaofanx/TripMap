import { spawnSync } from 'node:child_process';

if (process.argv.includes('--production-only') && process.env.VERCEL_ENV !== 'production') {
  process.exit(0);
}

function migrate(...args) {
  const result = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', ...args], {
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

function requireSuccess(result, action) {
  if (result.status === 0) return;
  const code = result.stderr.match(/\bP\d{4}\b/)?.[0] ?? result.status;
  // Prisma diagnostics can contain connection details. Keep build logs secret-free.
  throw new Error('Database ' + action + ' failed (' + code + '). Check prisma migrate status. No reset attempted.');
}

const deployment = migrate('deploy');
if (deployment.status !== 0 && /\bP3005\b/.test(deployment.stderr + deployment.stdout)) {
  // Adopt a db-push installation only on an exact match to the frozen, pre-migration schema.
  const baseline = '0000_baseline';
  const diff = migrate('diff', '--from-config-datasource', '--to-schema',
    'prisma/migrations/' + baseline + '/schema.prisma', '--exit-code');
  requireSuccess(diff, 'baseline comparison');
  requireSuccess(migrate('resolve', '--applied', baseline), 'baseline registration');
  requireSuccess(migrate('deploy'), 'migration');
} else {
  requireSuccess(deployment, 'migration');
}
console.log('Database migrations complete.');
