import COS from "cos-nodejs-sdk-v5";

import type { ObjectStore } from "./object-store.js";
import { createCredentialSource, fetchWxCloudCredentials, type WxCloudCredentials, type WxCloudFetch } from "./wxcloud-credentials.js";

type CosObjectParams = { readonly Bucket: string; readonly Key: string; readonly Region: string };

/** The four bucket calls the API makes; the real SDK and the test double both fit. */
export type CosClient = {
  deleteObject(params: CosObjectParams): Promise<unknown>;
  getObject(params: CosObjectParams & { readonly Range?: string }): Promise<{ readonly Body: Buffer }>;
  headObject(params: CosObjectParams): Promise<{ readonly headers?: Record<string, unknown> }>;
  putObject(params: CosObjectParams & { readonly Body: Buffer; readonly ContentType: string }): Promise<unknown>;
};

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 404;

export const createCosObjectStore = (client: CosClient, bucket: string, region: string): ObjectStore => {
  const at = (key: string): CosObjectParams => ({ Bucket: bucket, Key: key, Region: region });

  return {
    async size(key: string): Promise<number | null> {
      try {
        const length = Number((await client.headObject(at(key))).headers?.["content-length"]);
        if (!Number.isInteger(length) || length < 0) {
          throw new Error(JSON.stringify({ key, message: "WX_CLOUD_OBJECT_SIZE_UNKNOWN" }));
        }
        return length;
      } catch (error: unknown) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
    async get(key: string, maxBytes?: number): Promise<Buffer | null> {
      try {
        // The range is inclusive, so this asks for maxBytes + 1 bytes.
        return (await client.getObject(maxBytes === undefined ? at(key) : { ...at(key), Range: `bytes=0-${maxBytes}` })).Body;
      } catch (error: unknown) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
    // No x-cos-meta-fileid: an object without it cannot be read from the mini program side.
    async put(key: string, data: Buffer, contentType: string): Promise<void> {
      await client.putObject({ ...at(key), Body: data, ContentType: contentType });
    },
    async remove(key: string): Promise<void> {
      await client.deleteObject(at(key));
    },
  };
};

/** The real bucket client, signing with credentials the container fetches for itself. */
export const createWxCloudCosClient = (fetchImplementation: WxCloudFetch): CosClient => {
  let credentials: WxCloudCredentials | null = null;
  const source = createCredentialSource(() => fetchWxCloudCredentials(fetchImplementation));
  // Fetched before each call rather than inside the SDK's callback, so a failure rejects the call instead of hanging it.
  const ready = async (): Promise<void> => {
    credentials = await source();
  };
  const cos = new COS({
    getAuthorization: (_options, callback): void => {
      if (credentials === null) throw new Error("WX_CLOUD_CREDENTIALS_NOT_READY");
      callback({ ...credentials, StartTime: Math.floor(Date.now() / 1000) });
    },
  });

  return {
    deleteObject: async (params) => {
      await ready();
      return cos.deleteObject(params);
    },
    getObject: async (params) => {
      await ready();
      return cos.getObject(params);
    },
    headObject: async (params) => {
      await ready();
      return cos.headObject(params);
    },
    putObject: async (params) => {
      await ready();
      return cos.putObject(params);
    },
  };
};
