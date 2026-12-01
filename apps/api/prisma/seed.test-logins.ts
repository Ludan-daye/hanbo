import { PrismaClient } from "@prisma/client";

import { provisionTestAccounts } from "../src/auth/provision-test-accounts.js";
import { TEST_ACCOUNT_CODES } from "../src/auth/test-accounts.js";
import { loadEnv } from "../src/config/env.js";
import { LocalDiskStorage } from "../src/infrastructure/storage/local-disk-storage.js";

const env = loadEnv(process.env);
if (env.DEPLOYMENT_ENV !== "test" || !env.TEST_LOGIN_ENABLED) {
  throw new Error("Test account provisioning requires DEPLOYMENT_ENV=test and TEST_LOGIN_ENABLED=true.");
}
const database: PrismaClient = new PrismaClient();
try {
  // On WeChat cloud hosting files live in the environment's bucket, which only the running service can reach,
  // so the test identities go without an avatar there.
  await provisionTestAccounts(database, env.PERSONNEL_ENCRYPTION_KEY, env.WX_CLOUD_RUN ? null : new LocalDiskStorage(env.UPLOADS_DIR));
  console.info(JSON.stringify({ event: "test_accounts_provisioned", count: TEST_ACCOUNT_CODES.length }));
} finally {
  await database.$disconnect();
}
