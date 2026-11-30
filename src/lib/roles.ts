// Role rules shared by the server, the proxy and the UI (no server-only imports).
import { USER_ROLES, type UserRole } from "@/types/domain";

export const ROLE_LABEL: Record<UserRole, string> = {
  user: "ผู้ใช้งาน",
  head: "หัวหน้างาน",
  admin: "ผู้ดูแลระบบ",
};

/** Unknown values fall back to the least privileged role. */
export function toUserRole(raw: unknown): UserRole {
  return typeof raw === "string" && (USER_ROLES as readonly string[]).includes(raw) ? (raw as UserRole) : "user";
}

/**
 * FR-11 / FR-21: admins open everyone's boards, unit heads the boards of their unit.
 * Which people exactly is decided by RLS (is_admin(), is_unit_head_of()).
 */
export function managesOthers(role: UserRole): boolean {
  return role === "admin" || role === "head";
}

/**
 * BR-59 / BR-60: admins and unit heads on the default password may only use /profile
 * until they change it (the database also withholds their extra rights).
 */
export function mustChangeBeforeUse(profile: { role: UserRole; mustChangePassword: boolean }): boolean {
  return managesOthers(profile.role) && profile.mustChangePassword;
}
