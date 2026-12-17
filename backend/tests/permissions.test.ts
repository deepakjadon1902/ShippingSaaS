import { strict as assert } from "node:assert";
import { test } from "node:test";
import { effectivePermissions, platformPermissions, tenantPermissionRegistry } from "../src/modules/tenancy/permissions.js";

test("Phase 18 permission registry is explicit, role-scoped and deny-by-default", () => {
  const viewer = effectivePermissions("VIEWER", "ACTIVE");
  const operator = effectivePermissions("OPERATOR", "ACTIVE");
  const manager = effectivePermissions("MANAGER", "ACTIVE");
  const owner = effectivePermissions("OWNER", "ACTIVE");
  assert.ok(viewer.includes("orders.read") && viewer.includes("notifications.read"));
  assert.ok(!viewer.includes("orders.create") && !viewer.includes("financial.read") && !viewer.includes("audit.read"));
  assert.ok(operator.includes("shipments.book") && !operator.includes("members.invite"));
  assert.ok(manager.includes("members.invite") && manager.includes("financial.manage") && manager.includes("audit.read"));
  assert.ok(!manager.includes("tenant.delete") && !manager.includes("billing.manage"));
  assert.ok(owner.includes("tenant.delete") && owner.includes("billing.manage"));
  assert.ok(!effectivePermissions("OWNER", "SUSPENDED").includes("orders.read"));
  assert.deepEqual(platformPermissions.SUPPORT_ADMIN.includes("platform.roles.manage"), false);
  assert.equal(platformPermissions.SUPER_ADMIN.includes("platform.roles.manage"), true);
  const mapped = new Set(Object.keys(tenantPermissionRegistry));
  for (const permission of [...viewer, ...operator, ...manager, ...owner]) assert.ok(mapped.has(permission));
});
