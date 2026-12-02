/** 人脸核验没通过的大类：页面据此告诉工人该怎么办，服务商的原始代码不给前端。 */
export type FaceFailureReason = "FACE_MISMATCH" | "LIVENESS" | "OTHER";

export const faceFailureReason = (
  status: string,
  failureCode: string | null,
): FaceFailureReason | null => {
  if (status !== "FAILED") return null;
  if (failureCode === null) return "OTHER";
  // 相似度不够或底照本身认不出人：本人再试多少次也过不了，要找管理员核对底照。
  if (/FACE_SCORE_BELOW_THRESHOLD|CompareLowSimilarity|CompareFail|LifePhoto/.test(failureCode))
    return "FACE_MISMATCH";
  // 服务商的活体代码：闭眼、光线、没做动作、没拍到脸等，本人调整后重做就行。
  if (/Action|Silent|Liv|Light|NoFace|DetectFace|Video/.test(failureCode))
    return "LIVENESS";
  return "OTHER";
};
