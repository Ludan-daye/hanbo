import Taro from "@tarojs/taro";
import { API_BASE_URL, ACCESS_TOKEN_KEY, CLOUD_RUN } from "../config/env";
import { apiClient } from "./client";
import { fetchMe } from "./auth";
import { saveChunks, type FileChunk } from "./file-transfer";

export type ExportScope = "PROJECT" | "TEAM" | "COMPANY";
export type ExportInput = {
  readonly scope: ExportScope;
  readonly scopeId: string;
  readonly month: string;
};
export type ReportExport = {
  readonly id: string;
  readonly month: string;
  readonly version: number;
  readonly status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  readonly createdAt: string;
  readonly completedAt: string | null;
  readonly dataCutoffAt: string | null;
  readonly errorMessage: string | null;
  readonly fileName: string;
};
export const requestReportExport = (
  input: ExportInput,
): Promise<ReportExport> =>
  apiClient.request("/report-exports", { method: "POST", data: input });
export const fetchReportExports = (
  input: ExportInput,
): Promise<readonly ReportExport[]> =>
  apiClient.request(
    `/report-exports?scope=${input.scope}&scopeId=${encodeURIComponent(input.scopeId)}&month=${input.month}`,
    { method: "GET" },
  );
export const openReportExport = async (job: ReportExport): Promise<void> => {
  // 云托管一次响应装不下整个文件：分块取回，在本机拼好再打开。
  if (CLOUD_RUN) {
    const filePath = await saveChunks(job.fileName, (offset) =>
      apiClient.request<FileChunk>(
        `/report-exports/${encodeURIComponent(job.id)}/file-chunk?offset=${offset}`,
        { method: "GET" },
      ),
    );
    await Taro.openDocument({ filePath, fileType: "xlsx", showMenu: true });
    return;
  }
  await fetchMe();
  const token = String(Taro.getStorageSync(ACCESS_TOKEN_KEY) || "");
  const url = `${API_BASE_URL}/report-exports/${encodeURIComponent(job.id)}/file`;
  if (process.env.TARO_ENV === "h5") {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok)
      throw new Error(
        `下载失败（HTTP ${response.status}）：${await response.text()}`,
      );
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = job.fileName;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    return;
  }
  const file = await Taro.downloadFile({
    url,
    header: { Authorization: `Bearer ${token}` },
  });
  if (file.statusCode !== 200)
    throw new Error(
      `下载失败（HTTP ${file.statusCode}），请确认账号权限并重试。`,
    );
  await Taro.openDocument({
    filePath: file.tempFilePath,
    fileType: "xlsx",
    showMenu: true,
  });
};
