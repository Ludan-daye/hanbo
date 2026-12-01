import { BadRequestException, PayloadTooLargeException } from "@nestjs/common";

import type { ObjectStore } from "../infrastructure/wxcloud/object-store.js";

import { imageContentType } from "./image-content-type.js";
import type { UploadedMultipartFile } from "./uploads.types.js";

// A photo can come back to the mini program as base64 inside one callContainer response, which
// WeChat caps at 1 MB. 512 KB of image is about 683 KB of base64, leaving room for the rest.
export const CLOUD_IMAGE_MAX_BYTES = 512 * 1024;

const contentTypes: Readonly<Record<string, string>> = {
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  mp4: "video/mp4",
  png: "image/png",
};

// cloud://<environment>.<bucket>/inbox/<random name>.<type>: only what the mini program just uploaded.
const fileIdPattern = /^cloud:\/\/[A-Za-z0-9-]+\.([A-Za-z0-9-]+)\/(inbox\/([A-Za-z0-9_-]{16,64}\.(jpg|jpeg|png|mp4)))$/;

/**
 * Files the mini program put in the cloud bucket because a callContainer request cannot carry them.
 * Taking one reads it, checks its size and removes it, so the inbox never becomes a second store.
 */
export class CloudInbox {
  private readonly store: ObjectStore | null;
  private readonly bucket: string;

  constructor(store: ObjectStore | null, bucket: string) {
    this.store = store;
    this.bucket = bucket;
  }

  async take(fileId: string, maxBytes: number): Promise<UploadedMultipartFile> {
    if (this.store === null) throw new BadRequestException({ message: "CLOUD_UPLOAD_NOT_ENABLED" });
    const match = fileIdPattern.exec(fileId);
    const [, bucket, key, name, extension] = match ?? [];
    const declared = extension === undefined ? undefined : contentTypes[extension];
    if (bucket !== this.bucket || key === undefined || name === undefined || declared === undefined) {
      // A well-formed id for another bucket usually means WX_CLOUD_BUCKET is set wrong; say so where the operator looks.
      if (bucket !== undefined && bucket !== this.bucket) {
        console.warn(JSON.stringify({ configuredBucket: this.bucket, message: "CLOUD_FILE_BUCKET_MISMATCH", receivedBucket: bucket }));
      }
      throw new BadRequestException({ message: "CLOUD_FILE_ID_INVALID" });
    }
    const image = declared.startsWith("image/");
    const limit = image ? Math.min(maxBytes, CLOUD_IMAGE_MAX_BYTES) : maxBytes;

    const size = await this.store.size(key);
    if (size === null || size === 0) throw new BadRequestException({ message: "CLOUD_FILE_NOT_FOUND" });
    if (size > limit) {
      await this.discard(key);
      throw new PayloadTooLargeException({ maxBytes: limit, message: "UPLOAD_FILE_TOO_LARGE" });
    }
    const buffer = await this.store.get(key, limit);
    await this.discard(key);
    if (buffer === null) throw new BadRequestException({ message: "CLOUD_FILE_NOT_FOUND" });
    // The object can be replaced between the size check and the read.
    if (buffer.length > limit) throw new PayloadTooLargeException({ maxBytes: limit, message: "UPLOAD_FILE_TOO_LARGE" });

    // A photo is what its bytes say it is: shrinking one on the phone can change its format but not its name.
    const mimetype = image ? (imageContentType(buffer) ?? declared) : declared;
    return { buffer, mimetype, originalname: name, size: buffer.length };
  }

  private async discard(key: string): Promise<void> {
    try {
      await this.store?.remove(key);
    } catch (error: unknown) {
      console.warn(JSON.stringify({ error: error instanceof Error ? error.message : String(error), key, message: "CLOUD_INBOX_CLEANUP_FAILED" }));
    }
  }
}
