import { describe, expect, test } from "vitest";

import { CLOUD_IMAGE_MAX_BYTES, CloudInbox } from "../src/uploads/cloud-inbox.js";

import { createMemoryObjectStore } from "./support/memory-object-store.js";

const BUCKET = "7072-prod-1300000000";
const fileId = (path: string, bucket: string = BUCKET): string => `cloud://prod-2g8k.${bucket}/${path}`;
const JPEG = "inbox/0123456789abcdef0123.jpg";
const VIDEO = "inbox/fedcba9876543210fedc.mp4";

describe("CloudInbox", (): void => {
  test("hands over an uploaded photo as if it had arrived as a multipart file, then clears it from the inbox", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set(JPEG, Buffer.from("jpeg-bytes"));

    const file = await new CloudInbox(store, BUCKET).take(fileId(JPEG), 5 * 1024 * 1024);

    expect(file).toEqual({ buffer: Buffer.from("jpeg-bytes"), mimetype: "image/jpeg", originalname: "0123456789abcdef0123.jpg", size: 10 });
    expect(store.objects.has(JPEG)).toBe(false);
  });

  test("names the content type from the extension the client chose", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set("inbox/0123456789abcdef0123.png", Buffer.from("p"));
    store.objects.set(VIDEO, Buffer.from("v"));
    const inbox = new CloudInbox(store, BUCKET);

    expect((await inbox.take(fileId("inbox/0123456789abcdef0123.png"), 1024)).mimetype).toBe("image/png");
    expect((await inbox.take(fileId(VIDEO), 1024)).mimetype).toBe("video/mp4");
  });

  test.each([
    ["the API's own files", fileId("private/face-profiles/someone.jpg")],
    ["a path that climbs out of the inbox", fileId("inbox/../private/0123456789abcdef.jpg")],
    ["another bucket", fileId(JPEG, "7072-other-1300000000")],
    ["an unexpected file type", fileId("inbox/0123456789abcdef0123.exe")],
    ["something that is not a cloud file", "https://example.com/inbox/0123456789abcdef0123.jpg"],
  ])("refuses %s without touching the bucket", async (_label: string, id: string): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set("private/face-profiles/someone.jpg", Buffer.from("baseline"));

    await expect(new CloudInbox(store, BUCKET).take(id, 1024)).rejects.toMatchObject({
      response: { message: "CLOUD_FILE_ID_INVALID" },
      status: 400,
    });
    expect(store.reads).toEqual([]);
  });

  test("reports a file that was never uploaded", async (): Promise<void> => {
    await expect(new CloudInbox(createMemoryObjectStore(), BUCKET).take(fileId(JPEG), 1024)).rejects.toMatchObject({
      response: { message: "CLOUD_FILE_NOT_FOUND" },
      status: 400,
    });
  });

  test("turns an oversized video away before downloading it", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set(VIDEO, Buffer.alloc(2049));

    await expect(new CloudInbox(store, BUCKET).take(fileId(VIDEO), 2048)).rejects.toMatchObject({
      response: { message: "UPLOAD_FILE_TOO_LARGE" },
      status: 413,
    });
    expect(store.reads).toEqual([]);
    expect(store.objects.has(VIDEO)).toBe(false);
  });

  test("holds photos to the size that still fits in one cloud response", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set(JPEG, Buffer.alloc(CLOUD_IMAGE_MAX_BYTES + 1));
    const inbox = new CloudInbox(store, BUCKET);

    await expect(inbox.take(fileId(JPEG), 5 * 1024 * 1024)).rejects.toMatchObject({ status: 413 });

    store.objects.set(JPEG, Buffer.alloc(CLOUD_IMAGE_MAX_BYTES));
    expect((await inbox.take(fileId(JPEG), 5 * 1024 * 1024)).size).toBe(512 * 1024);
  });

  test("never reads more of an object than the limit, even if it grew after its size was checked", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set(VIDEO, Buffer.alloc(50_000));
    // A tampered client swaps the object between the size check and the read.
    const inbox = new CloudInbox({ ...store, size: async () => 100 }, BUCKET);

    await expect(inbox.take(fileId(VIDEO), 2048)).rejects.toMatchObject({ status: 413 });
    expect(store.readLimits).toEqual([2048]);
  });

  test("goes by what a photo is, not by what it was named", async (): Promise<void> => {
    // WeChat may hand back a JPEG when asked to shrink a PNG; the upload keeps the name it was given first.
    const store = createMemoryObjectStore();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    store.objects.set("inbox/0123456789abcdef0123.png", jpeg);

    const file = await new CloudInbox(store, BUCKET).take(fileId("inbox/0123456789abcdef0123.png"), 1024);

    expect(file.mimetype).toBe("image/jpeg");
  });

  test("lets a video use the endpoint's full limit", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set(VIDEO, Buffer.alloc(CLOUD_IMAGE_MAX_BYTES + 1));

    expect((await new CloudInbox(store, BUCKET).take(fileId(VIDEO), 5 * 1024 * 1024)).size).toBe(CLOUD_IMAGE_MAX_BYTES + 1);
  });

  test("still accepts the upload when the inbox copy cannot be cleared", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set(JPEG, Buffer.from("jpeg-bytes"));
    const inbox = new CloudInbox({ ...store, remove: async () => Promise.reject(new Error("bucket busy")) }, BUCKET);

    expect((await inbox.take(fileId(JPEG), 1024)).size).toBe(10);
  });

  test("says so when cloud uploads are not available on this server", async (): Promise<void> => {
    await expect(new CloudInbox(null, "").take(fileId(JPEG), 1024)).rejects.toMatchObject({
      response: { message: "CLOUD_UPLOAD_NOT_ENABLED" },
      status: 400,
    });
  });
});
