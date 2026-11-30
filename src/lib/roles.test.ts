import { describe, expect, it } from "vitest";
import { managesOthers, mustChangeBeforeUse, ROLE_LABEL, toUserRole } from "./roles";

describe("roles (FR-21, BR-60)", () => {
  it("parses known roles and falls back to user", () => {
    expect(toUserRole("admin")).toBe("admin");
    expect(toUserRole("head")).toBe("head");
    expect(toUserRole("user")).toBe("user");
    expect(toUserRole("owner")).toBe("user");
    expect(toUserRole(null)).toBe("user");
  });

  it("admins and unit heads manage other people's boards", () => {
    expect(managesOthers("admin")).toBe(true);
    expect(managesOthers("head")).toBe(true);
    expect(managesOthers("user")).toBe(false);
  });

  it("admins and unit heads must change the default password first, users only get a warning", () => {
    expect(mustChangeBeforeUse({ role: "admin", mustChangePassword: true })).toBe(true);
    expect(mustChangeBeforeUse({ role: "head", mustChangePassword: true })).toBe(true);
    expect(mustChangeBeforeUse({ role: "user", mustChangePassword: true })).toBe(false);
    expect(mustChangeBeforeUse({ role: "head", mustChangePassword: false })).toBe(false);
  });

  it("has a Thai label for every role", () => {
    expect(ROLE_LABEL.head).toBe("หัวหน้างาน");
  });
});
