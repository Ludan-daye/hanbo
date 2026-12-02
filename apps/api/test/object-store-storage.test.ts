import { describe, expect, test } from "vitest";

import { ObjectStoreStorage } from "../src/infrastructure/storage/object-store-storage.js";
import { createCosObjectStore, type CosClient } from "../src/infrastructure/wxcloud/cos-object-store.js";
import { createCredentialSource, fetchWxCloudCredentials } from "../src/infrastructure/wxcloud/wxcloud-credentials.js";

import { createMemoryObjectStore } from "./support/memory-object-store.js";

describe("ObjectStoreStorage", (): void => {
  test("keeps the server's own files under private/ and reads them back", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    const storage = new ObjectStoreStorage(store);

    await storage.put("uploads/2026-12-01/a.jpg", Buffer.from("site-photo"), "image/jpeg");

    expect([...store.objects.keys()]).toEqual(["private/uploads/2026-12-01/a.jpg"]);
    expect((await storage.get("uploads/2026-12-01/a.jpg")).toString()).toBe("site-photo");
  });

  test("reports a missing object the way the disk storage does", async (): Promise<void> => {
    const storage = new ObjectStoreStorage(createMemoryObjectStore());

    await expect(storage.get("reports/gone.xlsx")).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("createCosObjectStore", (): void => {
  const notFound = Object.assign(new Error("NoSuchKey"), { statusCode: 404 });
  const client = (overrides: Partial<CosClient>): CosClient => ({
    deleteObject: async () => ({}),
    getObject: async () => ({ Body: Buffer.from("") }),
    headObject: async () => ({ headers: {} }),
    putObject: async () => ({}),
    ...overrides,
  });

  test("reads size and bytes from the configured bucket", async (): Promise<void> => {
    const calls: unknown[] = [];
    const store = createCosObjectStore(
      client({
        getObject: async (params) => {
          calls.push(params);
          return { Body: Buffer.from("video-bytes") };
        },
        headObject: async (params) => {
          calls.push(params);
          return { headers: { "content-length": "11" } };
        },
      }),
      "bucket-1300000000",
      "ap-shanghai",
    );

    expect(await store.size("inbox/a.mp4")).toBe(11);
    expect((await store.get("inbox/a.mp4"))?.toString()).toBe("video-bytes");
    expect(calls).toEqual([
      { Bucket: "bucket-1300000000", Key: "inbox/a.mp4", Region: "ap-shanghai" },
      { Bucket: "bucket-1300000000", Key: "inbox/a.mp4", Region: "ap-shanghai" },
    ]);
  });

  test("asks the bucket for no more than it was told to read, plus one byte to notice an oversized object", async (): Promise<void> => {
    const calls: unknown[] = [];
    const store = createCosObjectStore(
      client({
        getObject: async (params) => {
          calls.push(params);
          return { Body: Buffer.from("x") };
        },
      }),
      "bucket",
      "ap-shanghai",
    );

    await store.get("inbox/a.mp4", 2048);

    expect(calls).toEqual([{ Bucket: "bucket", Key: "inbox/a.mp4", Range: "bytes=0-2048", Region: "ap-shanghai" }]);
  });

  test("treats a 404 as a missing object, not a failure", async (): Promise<void> => {
    const store = createCosObjectStore(
      client({
        getObject: async () => Promise.reject(notFound),
        headObject: async () => Promise.reject(notFound),
      }),
      "bucket",
      "ap-shanghai",
    );

    expect(await store.size("inbox/missing.jpg")).toBeNull();
    expect(await store.get("inbox/missing.jpg")).toBeNull();
  });

  test("lets other bucket errors surface", async (): Promise<void> => {
    const denied = Object.assign(new Error("AccessDenied"), { statusCode: 403 });
    const store = createCosObjectStore(client({ headObject: async () => Promise.reject(denied) }), "bucket", "ap-shanghai");

    await expect(store.size("inbox/a.jpg")).rejects.toBe(denied);
  });

  test("writes without access metadata, so the mini program cannot read the object", async (): Promise<void> => {
    const calls: unknown[] = [];
    const store = createCosObjectStore(
      client({
        putObject: async (params) => {
          calls.push(params);
          return {};
        },
      }),
      "bucket",
      "ap-shanghai",
    );

    await store.put("private/a.jpg", Buffer.from("x"), "image/jpeg");

    expect(calls).toEqual([
      { Body: Buffer.from("x"), Bucket: "bucket", ContentType: "image/jpeg", Key: "private/a.jpg", Region: "ap-shanghai" },
    ]);
  });
});

describe("createCredentialSource", (): void => {
  const issue = (expiresAt: number) => ({ ExpiredTime: expiresAt, SecurityToken: `token-${expiresAt}`, TmpSecretId: "id", TmpSecretKey: "key" });

  test("fetches once and reuses the credentials while they are good", async (): Promise<void> => {
    let fetched = 0;
    const source = createCredentialSource(async () => {
      fetched += 1;
      return issue(10_000);
    }, () => 1_000);

    expect((await source()).SecurityToken).toBe("token-10000");
    await source();
    expect(fetched).toBe(1);
  });

  test("fetches again two minutes before they run out", async (): Promise<void> => {
    let now = 1_000;
    const expiries = [2_000, 9_000];
    const source = createCredentialSource(async () => issue(expiries.shift()!), () => now);

    await source();
    now = 1_879;
    expect((await source()).ExpiredTime).toBe(2_000);
    now = 1_880;
    expect((await source()).ExpiredTime).toBe(9_000);
  });

  test("does not keep a failure: the next call tries again", async (): Promise<void> => {
    let attempts = 0;
    const source = createCredentialSource(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("WX_CLOUD_CREDENTIALS_UNAVAILABLE");
      return issue(10_000);
    }, () => 1_000);

    await expect(source()).rejects.toThrow("WX_CLOUD_CREDENTIALS_UNAVAILABLE");
    expect((await source()).ExpiredTime).toBe(10_000);
  });
});

describe("fetchWxCloudCredentials", (): void => {
  test("asks the in-container open API service for temporary bucket credentials", async (): Promise<void> => {
    const urls: string[] = [];
    const credentials = await fetchWxCloudCredentials(async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ ExpiredTime: 1764600000, TmpSecretId: "id", TmpSecretKey: "key", Token: "token" }));
    });

    expect(urls).toEqual(["http://api.weixin.qq.com/_/cos/getauth"]);
    expect(credentials).toEqual({ ExpiredTime: 1764600000, SecurityToken: "token", TmpSecretId: "id", TmpSecretKey: "key" });
  });

  test("fails loudly when the open API service is switched off", async (): Promise<void> => {
    await expect(
      fetchWxCloudCredentials(async () => new Response(JSON.stringify({ errcode: -1, errmsg: "system error" }))),
    ).rejects.toThrow("WX_CLOUD_CREDENTIALS_UNAVAILABLE");
  });
});
