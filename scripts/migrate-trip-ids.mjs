import { existsSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { getPrisma } from '../server/prismaClient.ts';
import { migrateLegacyTripIds } from '../server/migrateTripIds.ts';

const cwd = process.cwd();
for (const filename of ['.env.local', '.env']) {
  const fullPath = path.join(cwd, filename);
  if (existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const apply = process.argv.includes('--apply');
const prisma = getPrisma();

try {
  const result = await migrateLegacyTripIds(prisma, { dryRun: !apply });
  const modeLabel = result.dryRun ? 'DRY RUN（预览，未写入）' : 'APPLIED（已写入数据库）';

  console.log(`[migrate-trip-ids] ${modeLabel}`);
  console.log(
    `总行程: ${result.totalTrips}，待迁移/已迁移: ${result.migrated.length}，跳过(已是短 ID): ${result.skipped}`
  );
  console.log(
    `关联更新 -> TripMember: ${result.updatedMembers}，InviteToken: ${result.updatedInvites}，WorkspaceState: ${result.updatedWorkspaces}`
  );

  if (result.migrated.length > 0) {
    console.log('\nID 映射：');
    for (const item of result.migrated) {
      console.log(`  ${item.oldId} -> ${item.newId}  (${item.name})`);
    }
  }

  if (result.dryRun && result.migrated.length > 0) {
    console.log('\n确认无误后执行：node scripts/migrate-trip-ids.mjs --apply');
  }
} finally {
  await prisma.$disconnect();
}
