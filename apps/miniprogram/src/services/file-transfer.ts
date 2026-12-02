import Taro from "@tarojs/taro";

import {
  ACCESS_TOKEN_KEY,
  API_BASE_URL,
  CLOUD_ENV,
  CLOUD_RUN,
} from "../config/env";

import { ApiError } from "./apiClient";
import { cloudApi } from "./cloud";
import {
  defaultTransport,
  transportFailureMessage,
  type Transport,
} from "./transport";

export type FileSendInput = {
  /** The API path the file is for, e.g. /uploads. */
  readonly path: string;
  readonly filePath: string;
  readonly kind: "image" | "video";
  readonly fields?: Readonly<Record<string, string>>;
  readonly timeout?: number;
};
/** The same shape Taro.uploadFile answers with: a status and the body as text. */
export type FileSendResult = {
  readonly statusCode: number;
  readonly data: string;
};
export type FileSender = (input: FileSendInput) => Promise<FileSendResult>;

// 云托管一次响应最多 1MB，而头像、底照、证据照片是以 base64 放在响应里返回的。
// 服务端按同一个数收件（apps/api/src/uploads/cloud-inbox.ts）。
export const CLOUD_IMAGE_MAX_BYTES = 512 * 1024;

const authHeader = (): Record<string, string> => {
  const token = String(Taro.getStorageSync(ACCESS_TOKEN_KEY) || "");
  return token.length > 0 ? { Authorization: `Bearer ${token}` } : {};
};

/** A server address takes the file itself, as a multipart upload. */
export const createHttpFileSender =
  (baseUrl: string): FileSender =>
  ({ path, filePath, fields, timeout }) =>
    Taro.uploadFile({
      url: `${baseUrl}${path}`,
      filePath,
      name: "file",
      ...(fields === undefined ? {} : { formData: fields }),
      header: authHeader(),
      ...(timeout === undefined ? {} : { timeout }),
      withCredentials: false,
    });

const sizeOf = async (filePath: string): Promise<number> => {
  const info = await Taro.getFileInfo({ filePath });
  if (!("size" in info)) throw new Error("未能读取文件大小，请重新选择。");
  return info.size;
};

/** The photo itself when it is small enough, otherwise a smaller copy. */
const fitImage = async (filePath: string): Promise<string> => {
  if ((await sizeOf(filePath)) <= CLOUD_IMAGE_MAX_BYTES) return filePath;
  for (const [quality, compressedWidth] of [
    [70, 1280],
    [45, 1024],
  ] as const) {
    const { tempFilePath } = await Taro.compressImage({
      src: filePath,
      quality,
      compressedWidth,
    });
    if ((await sizeOf(tempFilePath)) <= CLOUD_IMAGE_MAX_BYTES)
      return tempFilePath;
  }
  throw new Error("照片过大，请重新拍摄后上传。");
};

const EXTENSIONS = {
  image: ["jpg", "jpeg", "png"],
  video: ["mp4"],
} as const;

const extensionOf = (filePath: string, kind: FileSendInput["kind"]): string => {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filePath)?.[1]?.toLowerCase() ?? "";
  if (!(EXTENSIONS[kind] as readonly string[]).includes(extension))
    throw new Error(
      kind === "image"
        ? "照片须为 JPG 或 PNG 格式。"
        : "录像格式不支持，请重新录制。",
    );
  return extension;
};

// 文件在云端只停留到服务端取走为止，名字不需要有含义，只需要别人猜不到。
const inboxName = (): string =>
  Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 0x1_0000_0000)
      .toString(16)
      .padStart(8, "0"),
  ).join("");

/**
 * WeChat cloud hosting cannot carry a file in a request (100KB at most), so the file goes to the
 * environment's storage first and the API is told where it is. The API reads it and clears it away.
 */
export const createCloudFileSender =
  (env: string, transport: Transport): FileSender =>
  async ({ path, filePath, kind, fields }) => {
    const extension = extensionOf(filePath, kind);
    const prepared = kind === "image" ? await fitImage(filePath) : filePath;
    const { fileID } = await cloudApi("uploadFile")({
      cloudPath: `inbox/${inboxName()}.${extension}`,
      filePath: prepared,
      config: { env },
    });
    const response = await transport({
      path,
      method: "POST",
      data: { ...fields, fileId: fileID },
      header: authHeader(),
    }).catch((cause: unknown): never => {
      throw new ApiError(0, transportFailureMessage(cause), cause);
    });
    return {
      statusCode: response.statusCode,
      data:
        typeof response.data === "string"
          ? response.data
          : JSON.stringify(response.data ?? null),
    };
  };

/** Send one file to the API the way this build reaches it. */
export const sendFile: FileSender = (input) =>
  (CLOUD_RUN
    ? createCloudFileSender(CLOUD_ENV, defaultTransport())
    : createHttpFileSender(API_BASE_URL))(input);

export type FileChunk = {
  readonly base64: string;
  readonly fileName: string;
  readonly nextOffset: number | null;
  readonly offset: number;
  readonly totalBytes: number;
};

/**
 * Fetch a file piece by piece into the app's own folder and return where it was saved.
 * For files too large for one cloud response.
 */
export const saveChunks = async (
  fileName: string,
  fetchChunk: (offset: number) => Promise<FileChunk>,
): Promise<string> => {
  const files = Taro.getFileSystemManager();
  const filePath = `${Taro.env.USER_DATA_PATH}/${fileName.replace(/[\\/:*?"<>|]/g, "_")}`;
  let offset: number | null = 0;
  while (offset !== null) {
    const chunk: FileChunk = await fetchChunk(offset);
    const first: boolean = offset === 0;
    await new Promise<void>((resolve, reject) => {
      const options = {
        filePath,
        data: chunk.base64,
        encoding: "base64" as const,
        success: (): void => resolve(),
        fail: reject,
      };
      if (first) files.writeFile(options);
      else files.appendFile(options);
    });
    if (chunk.nextOffset !== null && chunk.nextOffset <= offset)
      throw new Error("报表下载中断，请重试。");
    offset = chunk.nextOffset;
  }
  return filePath;
};
