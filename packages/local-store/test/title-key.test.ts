import { describe, expect, it } from "vitest";
import { TITLE_SPACES, titleKey } from "../src/title-key.ts";

describe("titleKey", () => {
  it("folds Unicode form, case and spaces", () => {
    expect(titleKey("  Café  Notes ")).toBe("café notes");
    expect(titleKey("cafe\u0301 notes")).toBe("café notes");
  });

  it("keeps Thai as it is", () => {
    expect(titleKey("หน้า 1")).toBe("หน้า 1");
  });

  it("TITLE_SPACES is every character \\s matches", () => {
    const spaces = Array.from({ length: 0x10000 }, (_, c) => String.fromCharCode(c)).filter((c) => /\s/.test(c));
    expect([...TITLE_SPACES].sort()).toEqual(spaces.sort());
  });
});
