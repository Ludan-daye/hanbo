import type { CompanyPerson } from "../../services/management.types";

/**
 * 人员任职页的抬头和离岗入口（2026-12-04）：在任的公司管理员没进项目也能打开，
 * 任职里先列“公司管理员”，没有项目任职时写“暂无项目任职”。公司管理员不在这里办离岗
 * （服务端也拒绝），自己的也不办；项目都退场了就没什么可办的。
 */
export const companyPersonView = (
  person: CompanyPerson,
  own: boolean,
): {
  readonly companyAdmin: boolean;
  readonly emptyPosts: string | null;
  readonly offboard: "ALL_EXITED" | "AVAILABLE" | "COMPANY_ADMIN" | "OWN";
  readonly sub: string;
} => {
  const active = person.memberships.filter((row) => row.status !== "EXITED").length;
  const where =
    active > 0
      ? `在 ${active} 个项目`
      : person.companyAdmin
        ? person.memberships.length === 0
          ? "公司管理员，未进项目"
          : "公司管理员，本公司的项目都已退场"
        : "本公司的项目都已退场";
  return {
    companyAdmin: person.companyAdmin,
    emptyPosts: person.memberships.length === 0 ? "暂无项目任职" : null,
    offboard: own ? "OWN" : person.companyAdmin ? "COMPANY_ADMIN" : active > 0 ? "AVAILABLE" : "ALL_EXITED",
    sub: `${person.phone}${person.isBound ? "" : "，还没绑定微信"}；${where}`,
  };
};
