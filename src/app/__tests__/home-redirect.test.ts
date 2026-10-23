import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DESKTOP_HOME_PATH,
  DRIVER_HOME_PATH,
  MASTER_MOBILE_PATH,
  resolveRoleAwareEntryPath,
  resolveRoleHomePath,
} from "@/lib/auth/app-entry-path";

describe("Home route", () => {
  it("delegates entry to role-aware navigation instead of an unconditional /dashboard redirect", () => {
    const page = readFileSync(path.resolve(process.cwd(), "src/app/page.tsx"), "utf8");

    expect(page).toContain("AppEntry");
    expect(page).not.toContain('redirect("/dashboard")');
    expect(page).not.toContain("redirect('/dashboard')");

    expect(resolveRoleHomePath({ roleKey: "operator", isActive: true, standalone: false })).toBe(DESKTOP_HOME_PATH);
    expect(resolveRoleHomePath({ roleKey: "supervisor", isActive: true, standalone: false })).toBe(DESKTOP_HOME_PATH);
    expect(resolveRoleHomePath({ roleKey: "administrator", isActive: true, standalone: false })).toBe(DESKTOP_HOME_PATH);
    expect(resolveRoleHomePath({ roleKey: "driver", isActive: true, standalone: false })).toBe(DRIVER_HOME_PATH);
    expect(resolveRoleHomePath({ roleKey: "administrator", isActive: true, standalone: true })).toBe(MASTER_MOBILE_PATH);
    expect(resolveRoleHomePath({ roleKey: "supervisor", isActive: true, standalone: true })).toBe(MASTER_MOBILE_PATH);

    expect(
      resolveRoleAwareEntryPath({
        roleKey: "operator",
        isActive: true,
        returnTo: null,
        standalone: false,
      }),
    ).toBe(DESKTOP_HOME_PATH);
    expect(
      resolveRoleAwareEntryPath({
        roleKey: "driver",
        isActive: true,
        returnTo: "/dashboard",
        standalone: false,
      }),
    ).toBe(DRIVER_HOME_PATH);
  });
});
