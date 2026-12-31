import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { isNavItemActive, NAV_GROUPS } from "./nav-groups";

const items = NAV_GROUPS.flatMap((group) => group.items);

describe("NAV_GROUPS", () => {
  it("lists every dashboard section once, apart from Settings", () => {
    const sections = readdirSync(
      path.join(process.cwd(), "src/app/(dashboard)"),
      { withFileTypes: true },
    )
      .filter((entry) => entry.isDirectory() && entry.name !== "settings")
      .map((entry) => `/${entry.name}`);

    expect(items.map((item) => item.href).sort()).toEqual(sections.sort());
  });

  it("has a label for every group and item", () => {
    const labels: Record<string, string> = en.Sidebar;
    for (const { labelKey } of [...NAV_GROUPS, ...items]) {
      expect(labels[labelKey], labelKey).toBeTruthy();
    }
  });
});

describe("isNavItemActive", () => {
  it("matches the section and its sub-pages only", () => {
    expect(isNavItemActive("/flows", "/flows")).toBe(true);
    expect(isNavItemActive("/flows/abc", "/flows")).toBe(true);
    expect(isNavItemActive("/flows-old", "/flows")).toBe(false);
  });
});
