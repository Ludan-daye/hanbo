import { randomBytes } from "node:crypto";

import { getHighestRoleCode } from "@construction/domain/roles.js";
import type { PrismaClient } from "@prisma/client";

import type { StoragePort } from "../infrastructure/storage/storage.types.js";
import { encryptPersonnelName, personnelNameSearchHashes } from "../management/personnel-name.js";
import { fitsTestAccount, testAccountOpenid, TEST_ACCOUNTS, TEST_ACCOUNT_CODES } from "./test-accounts.js";

const avatar: Buffer = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQ0AAAAASUVORK5CYII=",
  "base64",
);

/**
 * Prepare the synthetic test identities; preserve roles, memberships and face records.
 * The five role accounts must already exist; the projectless worker (dev-worker-2) is
 * created on first run. Without file storage the identities keep whatever avatar they have.
 */
export const provisionTestAccounts = async (
  database: PrismaClient,
  encryptionKey: string,
  storage: StoragePort | null,
): Promise<void> => {
  const objectKey: string = "test-accounts/avatar.png";
  if (storage !== null) await storage.put(objectKey, avatar, "image/png");
  const avatarData = storage === null ? {} : { avatarContentType: "image/png", avatarObjectKey: objectKey };
  await database.$transaction(async (transaction): Promise<void> => {
    for (const code of TEST_ACCOUNT_CODES) {
      const account = TEST_ACCOUNTS[code];
      const openid = testAccountOpenid(code);
      // The projectless worker has no fixture to start from: create it unbound, in no project.
      if (account.projectless === true && (await transaction.user.findUnique({ where: { openid } })) === null)
        await transaction.user.create({ data: { openid, isBound: false, status: "ACTIVE" } });
      const user = await transaction.user.findUnique({
        where: { openid },
        include: { workerProfile: true, managerProfile: true, roles: { include: { role: true } } },
      });
      if (user === null ||
          !fitsTestAccount(code, user, getHighestRoleCode(user.roles.map((assignment) => ({ roleCode: assignment.role.code })))) ||
          (account.projectless !== true && user.workerProfile === null && user.managerProfile === null)) {
        throw new Error(`Test fixture ${code} is missing or has unexpected roles/binding; initialize and inspect its fixtures first.`);
      }
      const encryptedName: string = encryptPersonnelName(account.name, encryptionKey, randomBytes(12));
      await transaction.user.update({ where: { id: user.id }, data: {
        nickname: account.name, phone: account.phone, encryptedRealName: encryptedName, ...avatarData,
      } });
      if (user.workerProfile !== null) {
        await transaction.workerProfile.update({ where: { id: user.workerProfile.id }, data: {
          encryptedName, phone: account.phone, nameSearchHashes: [...personnelNameSearchHashes(account.name, encryptionKey)],
        } });
      }
      if (user.managerProfile !== null) {
        await transaction.managerProfile.update({ where: { id: user.managerProfile.id }, data: {
          name: account.name, phone: account.phone,
        } });
      }
      await transaction.auditLog.create({ data: {
        action: "TEST_ACCOUNT_PROVISIONED", entityType: "User", entityId: user.id, metadata: { account: code },
      } });
    }
  });
};
