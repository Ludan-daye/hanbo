import type { ObjectStore } from "../wxcloud/object-store.js";

import type { ReadableStoragePort } from "./storage.types.js";

/** The API's own files in the cloud bucket, kept apart from what the mini program uploads. */
export class ObjectStoreStorage implements ReadableStoragePort {
  private readonly store: ObjectStore;
  private readonly prefix: string;

  constructor(store: ObjectStore, prefix: string = "private/") {
    this.store = store;
    this.prefix = prefix;
  }

  async put(objectKey: string, data: Buffer, contentType: string): Promise<void> {
    await this.store.put(this.resolveKey(objectKey), data, contentType);
  }

  async get(objectKey: string): Promise<Buffer> {
    const data = await this.store.get(this.resolveKey(objectKey));
    // Callers tell a lost file from other failures by this code, as they do for the disk storage.
    if (data === null) throw Object.assign(new Error("STORAGE_OBJECT_NOT_FOUND"), { code: "ENOENT" });
    return data;
  }

  private resolveKey(objectKey: string): string {
    if (objectKey.startsWith("/") || objectKey.split("/").some((part) => part === "" || part === "." || part === "..")) {
      throw new Error("STORAGE_OBJECT_KEY_OUTSIDE_ROOT");
    }
    return `${this.prefix}${objectKey}`;
  }
}
