export const OBJECT_STORE = Symbol("OBJECT_STORE");

/** The WeChat cloud hosting bucket, reduced to what the API needs. A missing object is null, not an error. */
export type ObjectStore = {
  size(key: string): Promise<number | null>;
  get(key: string): Promise<Buffer | null>;
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
};
