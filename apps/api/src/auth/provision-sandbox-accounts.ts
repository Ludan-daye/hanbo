import { randomBytes } from "node:crypto";

import { SANDBOX_ACCOUNTS, syntheticIdNumber } from "@construction/domain";
import type { PrismaClient } from "@prisma/client";

import { workerIdNumberHash } from "../account/worker-registration.service.js";
import { encryptPersonnelName, personnelNameSearchHashes } from "../management/personnel-name.js";
import { sandboxAccountOpenid } from "./test-accounts.js";

// The dev seed's first project and team (seed.dev.ts), where the staff start as plain workers.
const DEMO_PROJECT_ID = "dev-project";
const DEMO_TEAM_ID = "dev-team";
const WORK_TYPE = "普工";

/**
 * Create the free test accounts that do not exist yet and return how many were created.
 * Existing ones are left exactly as they are, so appointments made in the app survive a rerun.
 */
export const provisionSandboxAccounts = async (database: PrismaClient, encryptionKey: string): Promise<number> =>
  database.$transaction(async (transaction): Promise<number> => {
    const project = await transaction.project.findUnique({ where: { id: DEMO_PROJECT_ID } });
    const team = await transaction.team.findUnique({ where: { id: DEMO_TEAM_ID } });
    if (project === null || team === null || team.projectId !== project.id)
      throw new Error(`Free test accounts need the dev seed's project ${DEMO_PROJECT_ID} with team ${DEMO_TEAM_ID}; run seed.dev.ts first.`);
    const worker = await transaction.role.findUniqueOrThrow({ where: { code: "WORKER" } });
    const encrypt = (plain: string): string => encryptPersonnelName(plain, encryptionKey, randomBytes(12));
    const now = new Date();
    let created = 0;
    for (const [index, account] of SANDBOX_ACCOUNTS.entries()) {
      const openid = sandboxAccountOpenid(account.code);
      if ((await transaction.user.findUnique({ where: { openid } })) !== null) continue;
      const user = await transaction.user.create({ data: {
        encryptedRealName: encrypt(account.name), isBound: account.joined, nickname: account.name,
        openid, phone: account.phone, status: "ACTIVE",
      } });
      if (account.joined) {
        const idNumber: string = syntheticIdNumber(index + 1);
        const profile = await transaction.workerProfile.create({ data: {
          emergencyContactName: "示例联系人",
          emergencyContactPhone: "13900000999",
          employmentStatus: "ACTIVE",
          encryptedIdNumber: encrypt(idNumber),
          encryptedName: encrypt(account.name),
          encryptedPayrollBankCard: encrypt(`62220200000000000${String(index + 1).padStart(2, "0")}`),
          encryptedResidentialAddress: encrypt("示例市示例区示例路 1 号（虚构）"),
          faceProfileStatus: "PENDING",
          hasLongTermMedication: false,
          hasPersonalInsurance: false,
          idNumberHash: workerIdNumberHash(idNumber, encryptionKey),
          nameSearchHashes: [...personnelNameSearchHashes(account.name, encryptionKey)],
          phone: account.phone,
          realNameStatus: "PENDING",
          registrationCompletedAt: now,
          userId: user.id,
          workType: WORK_TYPE,
        } });
        await transaction.projectWorkerMember.create({ data: {
          enteredAt: now, projectId: project.id, projectRoleLabel: WORK_TYPE, requiresAttendance: true,
          status: "ACTIVE", teamId: team.id, workerId: profile.id,
        } });
        await transaction.userRole.create({ data: { roleId: worker.id, scopeId: project.id, scopeType: "PROJECT", userId: user.id } });
      }
      await transaction.auditLog.create({ data: {
        action: "TEST_ACCOUNT_PROVISIONED", entityType: "User", entityId: user.id, metadata: { account: account.code },
      } });
      created += 1;
    }
    return created;
  // About a hundred statements in a row, possibly from a laptop to the database over the internet.
  }, { timeout: 60_000 });
