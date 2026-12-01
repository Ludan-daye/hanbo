export const OBJECT_STORE = Symbol("OBJECT_STORE");

/** The WeChat cloud hosting bucket, reduced to what the API needs. A missing object is null, not an error. */
export type ObjectStore = {
  size(key: string): Promise<number | null>;
  /** With maxBytes, at most one byte more than that is read, enough to tell that the object is too big. */
  get(key: string, maxBytes?: number): Promise<Buffer | null>;
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
};
