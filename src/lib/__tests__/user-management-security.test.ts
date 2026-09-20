import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/auth/permissions";
import { roleKeys } from "@/lib/auth/roles";

const readSrc = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

describe("Users & Access security invariants", () => {
  it("keeps the existing four role keys unchanged", () => {
    expect(roleKeys).toEqual(["administrator", "supervisor", "operator", "driver"]);
  });

  it("allows only administrators to manage users", () => {
    expect(hasPermission("administrator", "user_management", "manage_users")).toBe(true);
    expect(hasPermission("administrator", "user_management", "view")).toBe(true);
    expect(hasPermission("supervisor", "user_management", "manage_users")).toBe(false);
    expect(hasPermission("operator", "user_management", "manage_users")).toBe(false);
    expect(hasPermission("driver", "user_management", "manage_users")).toBe(false);
    expect(hasPermission("supervisor", "user_management", "view")).toBe(false);
    expect(hasPermission("operator", "user_management", "view")).toBe(false);
    expect(hasPermission("driver", "user_management", "view")).toBe(false);
  });

  it("keeps the service-role key server-side only", () => {
    const clientSources = [
      "src/lib/supabase.ts",
      "src/lib/auth/use-current-user.ts",
      "src/lib/auth/password-setup.ts",
      "src/app/auth/set-password/page.tsx",
      "src/app/login/page.tsx",
      "src/app/dashboard/settings/users/page.tsx",
      "src/components/auth/dashboard-auth-guard.tsx",
      "src/lib/rbac/client.ts",
      "src/lib/rbac/client-fetch.ts",
    ];

    for (const relativePath of clientSources) {
      const source = readSrc(relativePath);
      expect(source).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(source).not.toContain("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE");
      expect(source).not.toContain("auth.admin");
      expect(source).not.toContain("inviteUserByEmail");
    }

    const serverService = readSrc("src/lib/rbac/service.ts");
    expect(serverService).toContain('import "server-only"');
    expect(serverService).toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(serverService).toContain("inviteUserByEmail");
    expect(serverService).not.toContain("generateLink");
    expect(serverService).not.toContain("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE");
  });

  it("sends invite and reset emails to the password setup page", () => {
    const usersRoute = readSrc("src/app/api/settings/users/route.ts");
    const passwordSetup = readSrc("src/lib/auth/password-setup.ts");

    expect(passwordSetup).toContain('"/auth/set-password"');
    expect(usersRoute).toContain("resolvePasswordSetupRedirectTo");
    expect(usersRoute).not.toContain('"/login"');
  });
});
