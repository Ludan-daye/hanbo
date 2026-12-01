import type { ObjectStore } from "../../src/infrastructure/wxcloud/object-store.js";

/** In-memory stand-in for the cloud bucket; records every key it was asked to read. */
export const createMemoryObjectStore = (): ObjectStore & {
  readonly objects: Map<string, Buffer>;
  readonly reads: string[];
} => {
  const objects = new Map<string, Buffer>();
  const reads: string[] = [];
  return {
    objects,
    reads,
    size: async (key) => objects.get(key)?.length ?? null,
    get: async (key) => {
      reads.push(key);
      return objects.get(key) ?? null;
    },
    put: async (key, data) => {
      objects.set(key, data);
    },
    remove: async (key) => {
      objects.delete(key);
    },
  };
};
