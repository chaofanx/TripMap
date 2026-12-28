import { getWebAuthnRpId, loadUserDtoById } from '@server/auth.ts';
import { listUserPasskeys } from '@server/passkey.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { jsonResponse, parseOrError, readRequestJson, withAuthRoute } from '@server/routeUtils.ts';
import { passkeyRenameSchema } from '@server/schemas.ts';

async function renamePasskey(req: Request, context: { params: Promise<{ id: string }> }) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    const { id } = await context.params;
    const credId = decodeURIComponent(id);
    const parsed = parseOrError(passkeyRenameSchema, await readRequestJson(request, 16 * 1024));
    if (!parsed.ok) return parsed.response;

    const prisma = getPrisma();
    const existing = await prisma.passkey.findUnique({ where: { credentialID: credId } });
    if (!existing || existing.userId !== currentUser.id) {
      return jsonResponse(404, { ok: false, message: '未找到该通行密钥' });
    }
    await prisma.passkey.update({
      where: { credentialID: credId },
      data: { name: parsed.data.name },
    });
    const credentials = await listUserPasskeys(currentUser.id);
    return jsonResponse(200, {
      ok: true,
      credentials,
      rpId: getWebAuthnRpId(request.headers),
      userId: currentUser.passkeyUserId,
    });
  });
}

export const PUT = renamePasskey;
export const PATCH = renamePasskey;

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    const { id } = await context.params;
    const credId = decodeURIComponent(id);
    const prisma = getPrisma();
    const existing = await prisma.passkey.findUnique({ where: { credentialID: credId } });
    if (!existing || existing.userId !== currentUser.id) {
      return jsonResponse(404, { ok: false, message: '未找到该通行密钥' });
    }
    const totalMethods =
      (currentUser.hasPassword ? 1 : 0) +
      currentUser.passkeyCount +
      currentUser.oauthAccounts.length;
    if (totalMethods <= 1) {
      return jsonResponse(400, {
        ok: false,
        message: '至少需保留一种登录方式，请先设置密码或绑定其他方式后再删除此通行密钥',
      });
    }
    await prisma.passkey.delete({ where: { credentialID: credId } });
    const [credentials, updatedUser] = await Promise.all([
      listUserPasskeys(currentUser.id),
      loadUserDtoById(currentUser.id),
    ]);
    return jsonResponse(200, {
      ok: true,
      credentials,
      user: updatedUser,
      rpId: getWebAuthnRpId(request.headers),
      userId: currentUser.passkeyUserId,
    });
  });
}
