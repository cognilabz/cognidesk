import { describe, expect, it } from "vitest";
import { z } from "zod";
import { authErrorResponse } from "./rbac";

describe("authErrorResponse", () => {
  it("returns only safe Zod issue fields", async () => {
    const schema = z.object({ count: z.number().int() });
    const error = schema.safeParse({ count: "secret-input" }).error!;

    const response = authErrorResponse(error);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid request",
      issues: [{ path: ["count"], message: "Invalid input: expected number, received string" }],
    });
  });
});
