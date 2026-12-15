import { describe, expect, it } from "vitest";
import { HttpClient, type FetchLike } from "../http.js";
import { inMemoryStore } from "../token-store.js";
import { isApiError, isVerificationRequired, VerificationRequiredError } from "../error.js";
import { VerificationResource, type Verification } from "./verification.js";

function rig(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake: FetchLike = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, http: new HttpClient("https://api.test", inMemoryStore(), fake) };
}

describe("VerificationResource", () => {
  it("get reads /me/verification", async () => {
    const v: Verification = {
      available: true,
      level: null,
      levels: ["basic", "full"],
      next_level: "basic",
      latest: null,
      level_details: [{ level: "basic", opens: "Plastic cards", needs: "A passport" }],
    };
    const { calls, http } = rig(v);
    const out = await new VerificationResource(http).get();
    expect(calls[0]!.url).toBe("https://api.test/v1/me/verification");
    expect(out.level_details[0]!.opens).toBe("Plastic cards");
  });

  it("start posts the level, or nothing for the next one", async () => {
    const attempt = { id: "a1", level: "full", state: "not_started", url: "https://verify.test/s" };
    const a = rig(attempt, 201);
    const out = await new VerificationResource(a.http).start("full");
    expect(a.calls[0]!.url).toBe("https://api.test/v1/me/verification/sessions");
    expect(a.calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(a.calls[0]!.init.body as string)).toEqual({ level: "full" });
    expect(out.url).toBe("https://verify.test/s");

    const b = rig(attempt, 201);
    await new VerificationResource(b.http).start();
    expect(JSON.parse(b.calls[0]!.init.body as string)).toEqual({});
  });
});

describe("verification_required", () => {
  it("is its own error with the level needed", async () => {
    const { http } = rig(
      { code: "verification_required", message: "Verify first.", required_level: "full" },
      403,
    );
    const e = await http.post("/me/card-orders", { body: {} }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(VerificationRequiredError);
    expect(isVerificationRequired(e)).toBe(true);
    expect(isApiError(e)).toBe(true);
    const v = e as VerificationRequiredError;
    expect(v.requiredLevel).toBe("full");
    expect(v.status).toBe(403);
    expect(v.code).toBe("verification_required");
  });

  it("other refusals stay plain ApiErrors", async () => {
    const { http } = rig({ code: "funding_access_required", message: "no" }, 403);
    const e = await http.get("/me/deposits").catch((x: unknown) => x);
    expect(isApiError(e)).toBe(true);
    expect(isVerificationRequired(e)).toBe(false);
  });
});
