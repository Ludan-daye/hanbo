import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { API_ENV } from "../config/env.module.js";
import type { ApiEnv } from "../config/env.js";
import { LocalDiskStorage } from "../infrastructure/storage/local-disk-storage.js";
import { ObjectStoreStorage } from "../infrastructure/storage/object-store-storage.js";
import { STORAGE_PORT, type StoragePort } from "../infrastructure/storage/storage.types.js";
import { createCosObjectStore, createWxCloudCosClient } from "../infrastructure/wxcloud/cos-object-store.js";
import { OBJECT_STORE, type ObjectStore } from "../infrastructure/wxcloud/object-store.js";

import { CloudInbox } from "./cloud-inbox.js";
import { UploadsController } from "./uploads.controller.js";
import { UploadsService } from "./uploads.service.js";

@Module({
  imports: [AuthModule],
  controllers: [UploadsController],
  exports: [UploadsService, STORAGE_PORT, CloudInbox],
  providers: [
    UploadsService,
    {
      // The cloud bucket exists only on WeChat cloud hosting; everywhere else files stay on disk.
      provide: OBJECT_STORE,
      useFactory: (env: ApiEnv): ObjectStore | null =>
        env.WX_CLOUD_RUN
          ? createCosObjectStore(createWxCloudCosClient(fetch), env.WX_CLOUD_BUCKET, env.WX_CLOUD_REGION)
          : null,
      inject: [API_ENV]
    },
    {
      provide: CloudInbox,
      useFactory: (store: ObjectStore | null, env: ApiEnv): CloudInbox => new CloudInbox(store, env.WX_CLOUD_BUCKET),
      inject: [OBJECT_STORE, API_ENV]
    },
    {
      provide: STORAGE_PORT,
      useFactory: (env: ApiEnv, store: ObjectStore | null): StoragePort =>
        store === null ? new LocalDiskStorage(env.UPLOADS_DIR) : new ObjectStoreStorage(store),
      inject: [API_ENV, OBJECT_STORE]
    }
  ]
})
export class UploadsModule {}
