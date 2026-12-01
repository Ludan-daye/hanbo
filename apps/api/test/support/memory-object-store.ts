import type { ObjectStore } from "../../src/infrastructure/wxcloud/object-store.js";

/** In-memory stand-in for the cloud bucket; records every read it was asked for and how much of the object. */
export const createMemoryObjectStore = (): ObjectStore & {
  readonly objects: Map<string, Buffer>;
  readonly reads: string[];
  readonly readLimits: (number | undefined)[];
} => {
  const objects = new Map<string, Buffer>();
  const reads: string[] = [];
  const readLimits: (number | undefined)[] = [];
  return {
    objects,
    reads,
    readLimits,
    size: async (key) => objects.get(key)?.length ?? null,
    // Like the bucket: asked for at most maxBytes, it returns one byte more when there is more.
    get: async (key, maxBytes) => {
      reads.push(key);
      readLimits.push(maxBytes);
      const data = objects.get(key) ?? null;
      return data === null || maxBytes === undefined ? data : data.subarray(0, maxBytes + 1);
    },
    put: async (key, data) => {
      objects.set(key, data);
    },
    remove: async (key) => {
      objects.delete(key);
    },
  };
};
