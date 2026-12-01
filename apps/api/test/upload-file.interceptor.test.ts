import type { CallHandler, ExecutionContext } from "@nestjs/common";
import { of } from "rxjs";
import { describe, expect, test } from "vitest";

import { CloudInbox } from "../src/uploads/cloud-inbox.js";
import { UploadFileInterceptor } from "../src/uploads/upload-file.interceptor.js";

import { createMemoryObjectStore } from "./support/memory-object-store.js";

const BUCKET = "7072-prod-1300000000";
const contextFor = (request: object): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
const next: CallHandler = { handle: () => of("handled") };

describe("UploadFileInterceptor", (): void => {
  test("gives the handler the cloud file and only the fields it asked for", async (): Promise<void> => {
    const store = createMemoryObjectStore();
    store.objects.set("inbox/fedcba9876543210fedc.mp4", Buffer.from("video"));
    const Interceptor = UploadFileInterceptor(5 * 1024 * 1024);
    const request = {
      body: { fileId: `cloud://prod-2g8k.${BUCKET}/inbox/fedcba9876543210fedc.mp4`, pointCode: "MORNING_IN" },
      file: undefined as unknown,
      is: (): boolean => false,
    };

    await new Interceptor(new CloudInbox(store, BUCKET)).intercept(contextFor(request), next);

    expect(request.file).toMatchObject({ mimetype: "video/mp4", size: 5 });
    expect(request.body).toEqual({ pointCode: "MORNING_IN" });
  });
});
