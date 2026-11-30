import { describe, expect, it } from "vitest";
import { faceFailureText } from "../src/components/video-face-capture/failure-text";

describe("人脸核验没通过的提示", () => {
  it("和底照对不上时让人去找管理员，不再说光线", () => {
    const text = faceFailureText("FACE_MISMATCH");
    expect(text).toContain("底照");
    expect(text).toContain("管理员");
    expect(text).not.toContain("光线");
  });

  it("动作或光线没通过时，告诉本人怎么重做", () => {
    expect(faceFailureText("LIVENESS")).toContain("光线");
  });

  it("原因不明（含旧版服务端没返回原因）时给通用提示", () => {
    expect(faceFailureText("OTHER")).toBe(faceFailureText(undefined));
    expect(faceFailureText(null)).toBe(faceFailureText(undefined));
    expect(faceFailureText(undefined)).toContain("管理员");
  });
});
