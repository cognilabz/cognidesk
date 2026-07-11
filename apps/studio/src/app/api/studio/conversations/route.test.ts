import { describe, expect, it } from "vitest";
import { StudioAuthError } from "@/server/rbac";
import { integerParam } from "./route";

describe("conversation query parameters", () => {
  it.each(["1.5", "NaN", "0", "1001"])("rejects invalid limit %s as a client error", (value) => {
    try {
      integerParam(value, 1, 1000);
      throw new Error("Expected integerParam to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(StudioAuthError);
      expect(error).toMatchObject({ status: 400 });
    }
  });

  it("accepts absent and bounded integer parameters", () => {
    expect(integerParam(null, 1, 1000)).toBeUndefined();
    expect(integerParam("25", 1, 1000)).toBe(25);
  });
});
