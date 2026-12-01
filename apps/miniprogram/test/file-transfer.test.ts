import { afterEach, beforeEach, describe, expect, test } from "vitest";

import Taro, { __setCloud } from "./taro-mock";
import { ApiError } from "../src/services/apiClient";
import {
  CLOUD_IMAGE_MAX_BYTES,
  createCloudFileSender,
  createHttpFileSender,
  saveChunks,
} from "../src/services/file-transfer";
import type { TransportRequest } from "../src/services/transport";

type Device = {
  sizes: Record<string, number>;
  compressed: { src: string; quality: number; compressedWidth: number }[];
  cloudUploads: { cloudPath: string; filePath: string; config: { env: string } }[];
  httpUploads: Record<string, unknown>[];
  written: [call: string, filePath: string, data: string, encoding: string][];
};
let device: Device;
const taro = Taro as unknown as Record<string, unknown>;

beforeEach(() => {
  device = { sizes: {}, compressed: [], cloudUploads: [], httpUploads: [], written: [] };
  Taro.setStorageSync("accessToken", "tok-1");
  taro.env = { USER_DATA_PATH: "wxfile://usr" };
  taro.getFileInfo = async ({ filePath }: { filePath: string }) => ({ size: device.sizes[filePath] ?? 0 });
  taro.compressImage = async (options: { src: string; quality: number; compressedWidth: number }) => {
    device.compressed.push(options);
    return { tempFilePath: `${options.src}.q${options.quality}.jpg` };
  };
  taro.uploadFile = async (options: Record<string, unknown>) => {
    device.httpUploads.push(options);
    return { statusCode: 201, data: '{"objectKey":"k"}' };
  };
  taro.getFileSystemManager = () => ({
    writeFile: (o: { filePath: string; data: string; encoding: string; success: () => void }) => {
      device.written.push(["writeFile", o.filePath, o.data, o.encoding]);
      o.success();
    },
    appendFile: (o: { filePath: string; data: string; encoding: string; success: () => void }) => {
      device.written.push(["appendFile", o.filePath, o.data, o.encoding]);
      o.success();
    },
  });
  __setCloud({
    uploadFile: async (options: never) => {
      const upload = options as Device["cloudUploads"][number];
      device.cloudUploads.push(upload);
      return { fileID: `cloud://prod-2g8k.bucket-1300000000/${upload.cloudPath}` };
    },
  });
});

afterEach(() => {
  Taro.removeStorageSync("accessToken");
  __setCloud({});
});

const recordingTransport = (response: { statusCode: number; data: unknown }) => {
  const requests: TransportRequest[] = [];
  return {
    requests,
    transport: async (request: TransportRequest) => {
      requests.push(request);
      return response;
    },
  };
};

describe("sending a file on WeChat cloud hosting", () => {
  test("leaves the photo in the cloud inbox and gives the API its file id", async () => {
    device.sizes["wxfile://tmp/site.jpg"] = 200 * 1024;
    const { requests, transport } = recordingTransport({ statusCode: 201, data: { objectKey: "k", hash: "h" } });

    const result = await createCloudFileSender("prod-2g8k", transport)({
      path: "/uploads",
      filePath: "wxfile://tmp/site.jpg",
      kind: "image",
    });

    expect(device.cloudUploads).toHaveLength(1);
    expect(device.cloudUploads[0]).toMatchObject({ filePath: "wxfile://tmp/site.jpg", config: { env: "prod-2g8k" } });
    expect(device.cloudUploads[0]!.cloudPath).toMatch(/^inbox\/[0-9a-f]{32}\.jpg$/);
    expect(requests).toEqual([
      {
        path: "/uploads",
        method: "POST",
        data: { fileId: `cloud://prod-2g8k.bucket-1300000000/${device.cloudUploads[0]!.cloudPath}` },
        header: { Authorization: "Bearer tok-1" },
      },
    ]);
    // Same shape as Taro.uploadFile, so callers read the answer the way they always have.
    expect(result).toEqual({ statusCode: 201, data: '{"objectKey":"k","hash":"h"}' });
    expect(device.httpUploads).toEqual([]);
  });

  test("sends the form fields alongside the file id", async () => {
    const { requests, transport } = recordingTransport({ statusCode: 201, data: {} });

    await createCloudFileSender("prod-2g8k", transport)({
      path: "/face-profiles/me",
      filePath: "wxfile://tmp/face.png",
      kind: "image",
      fields: { consentVersion: "2026-11" },
    });

    expect(requests[0]!.data).toMatchObject({ consentVersion: "2026-11", fileId: expect.stringMatching(/\.png$/) });
  });

  test("uses a fresh inbox name for every upload", async () => {
    const { transport } = recordingTransport({ statusCode: 201, data: {} });
    const send = createCloudFileSender("prod-2g8k", transport);

    await send({ path: "/uploads", filePath: "wxfile://tmp/a.jpg", kind: "image" });
    await send({ path: "/uploads", filePath: "wxfile://tmp/a.jpg", kind: "image" });

    expect(device.cloudUploads[0]!.cloudPath).not.toBe(device.cloudUploads[1]!.cloudPath);
  });

  test("shrinks a photo that would not fit in one cloud response before uploading it", async () => {
    device.sizes["wxfile://tmp/big.jpg"] = CLOUD_IMAGE_MAX_BYTES + 1;
    device.sizes["wxfile://tmp/big.jpg.q70.jpg"] = 300 * 1024;
    const { transport } = recordingTransport({ statusCode: 201, data: {} });

    await createCloudFileSender("prod-2g8k", transport)({ path: "/uploads", filePath: "wxfile://tmp/big.jpg", kind: "image" });

    expect(device.compressed).toEqual([{ src: "wxfile://tmp/big.jpg", quality: 70, compressedWidth: 1280 }]);
    expect(device.cloudUploads[0]!.filePath).toBe("wxfile://tmp/big.jpg.q70.jpg");
  });

  test("tries harder once, then asks for a new photo rather than uploading one the API will refuse", async () => {
    device.sizes["wxfile://tmp/huge.jpg"] = 4 * 1024 * 1024;
    device.sizes["wxfile://tmp/huge.jpg.q70.jpg"] = 900 * 1024;
    device.sizes["wxfile://tmp/huge.jpg.q45.jpg"] = 600 * 1024;
    const { requests, transport } = recordingTransport({ statusCode: 201, data: {} });

    await expect(
      createCloudFileSender("prod-2g8k", transport)({ path: "/uploads", filePath: "wxfile://tmp/huge.jpg", kind: "image" }),
    ).rejects.toThrow("照片过大，请重新拍摄后上传。");

    expect(device.compressed.map((step) => [step.quality, step.compressedWidth])).toEqual([[70, 1280], [45, 1024]]);
    expect(device.cloudUploads).toEqual([]);
    expect(requests).toEqual([]);
  });

  test("uploads a face video as recorded", async () => {
    device.sizes["wxfile://tmp/face.mp4"] = 3 * 1024 * 1024;
    const { requests, transport } = recordingTransport({ statusCode: 201, data: { id: "s1", status: "VERIFIED" } });

    await createCloudFileSender("prod-2g8k", transport)({
      path: "/attendance/projects/p1/face-verifications/s1/video",
      filePath: "wxfile://tmp/face.mp4",
      kind: "video",
      fields: { pointCode: "MORNING_IN" },
    });

    expect(device.compressed).toEqual([]);
    expect(device.cloudUploads[0]!.cloudPath).toMatch(/\.mp4$/);
    expect(requests[0]!.data).toMatchObject({ pointCode: "MORNING_IN" });
  });

  test.each([
    ["image", "wxfile://tmp/photo.heic", "照片须为 JPG 或 PNG 格式。"],
    ["video", "wxfile://tmp/clip.mov", "录像格式不支持，请重新录制。"],
    ["video", "wxfile://tmp/photo.jpg", "录像格式不支持，请重新录制。"],
  ] as const)("refuses a %s named %s before uploading", async (kind, filePath, message) => {
    const { transport } = recordingTransport({ statusCode: 201, data: {} });

    await expect(createCloudFileSender("prod-2g8k", transport)({ path: "/uploads", filePath, kind })).rejects.toThrow(message);
    expect(device.cloudUploads).toEqual([]);
  });

  test("reports a request that never got an answer the way every other request does", async () => {
    const failure = { errCode: 102002, errMsg: "请求超时" };
    const send = createCloudFileSender("prod-2g8k", async () => Promise.reject(failure));

    const outcome = await send({ path: "/uploads", filePath: "wxfile://tmp/a.jpg", kind: "image" }).catch((error: unknown) => error);

    expect(outcome).toBeInstanceOf(ApiError);
    expect(outcome).toMatchObject({ statusCode: 0, message: "服务响应超时，请稍后重试。" });
  });
});

describe("sending a file to a server address", () => {
  test("posts it as a multipart upload, unchanged", async () => {
    device.sizes["wxfile://tmp/big.jpg"] = 4 * 1024 * 1024;

    const result = await createHttpFileSender("https://api.example.com")({
      path: "/face-profiles/me",
      filePath: "wxfile://tmp/big.jpg",
      kind: "image",
      fields: { consentVersion: "2026-11" },
      timeout: 120_000,
    });

    expect(device.httpUploads).toEqual([
      {
        url: "https://api.example.com/face-profiles/me",
        filePath: "wxfile://tmp/big.jpg",
        name: "file",
        formData: { consentVersion: "2026-11" },
        header: { Authorization: "Bearer tok-1" },
        timeout: 120_000,
        withCredentials: false,
      },
    ]);
    expect(result).toEqual({ statusCode: 201, data: '{"objectKey":"k"}' });
    expect(device.compressed).toEqual([]);
    expect(device.cloudUploads).toEqual([]);
  });
});

describe("saveChunks", () => {
  const pieces = ["QUJD", "REVG", "Rw=="];

  test("writes the pieces into one local file and says where it is", async () => {
    const asked: number[] = [];

    const filePath = await saveChunks("2026-11 月度报表.xlsx", async (offset) => {
      asked.push(offset);
      const index = offset / 3;
      return { base64: pieces[index]!, fileName: "x", offset, totalBytes: 7, nextOffset: index < 2 ? offset + 3 : null };
    });

    expect(asked).toEqual([0, 3, 6]);
    expect(filePath).toBe("wxfile://usr/2026-11 月度报表.xlsx");
    expect(device.written).toEqual([
      ["writeFile", filePath, "QUJD", "base64"],
      ["appendFile", filePath, "REVG", "base64"],
      ["appendFile", filePath, "Rw==", "base64"],
    ]);
  });

  test("keeps the file name from reaching outside the app's own folder", async () => {
    const filePath = await saveChunks("../a/b:c.xlsx", async () => ({ base64: "QQ==", fileName: "x", offset: 0, totalBytes: 1, nextOffset: null }));

    expect(filePath).toBe("wxfile://usr/.._a_b_c.xlsx");
  });

  test("stops instead of looping when the server does not move forward", async () => {
    await expect(
      saveChunks("a.xlsx", async (offset) => ({ base64: "QQ==", fileName: "x", offset, totalBytes: 9, nextOffset: 0 })),
    ).rejects.toThrow("报表下载中断，请重试。");
  });
});
