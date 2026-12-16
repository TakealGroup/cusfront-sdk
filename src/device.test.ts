import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { deviceHashText, encodeDeviceHeader, normalizeSignals } from "./device.js";
import { HttpClient } from "./http.js";
import { inMemoryStore } from "./token-store.js";

describe("device fingerprint", () => {
  it("makes the hash text the server makes, and the same hash", () => {
    const text = deviceHashText(
      normalizeSignals({ canvas: "c1", cores: 8, fonts: ["Arial", "Verdana"], screen: "1x1" }),
    );
    expect(text).toBe(
      "webgl_vendor=\nwebgl_renderer=\nwebgl_params=\ncanvas=c1\naudio=\ncolor_depth=\n" +
        "timezone=\ncores=8\nmemory=\nfonts=Arial,Verdana",
    );
    // The same value Meister's device_fingerprint tests pin.
    expect(createHash("sha256").update(text!).digest("hex")).toBe(
      "04da60a2779e17f017a172be1ad129c1eb932c43574a230640ceefcc6bd95c45",
    );
  });

  it("leaves the screen, the zoom and touch out of the hash", () => {
    const base = { canvas: "c1", webgl_renderer: "GPU", timezone: "Europe/Moscow" };
    expect(deviceHashText({ ...base, screen: "1920x1080", pixel_ratio: 1, touch_points: 0 })).toBe(
      deviceHashText({ ...base, screen: "390x844", pixel_ratio: 3, touch_points: 5 }),
    );
  });

  it("makes no hash from too little", () => {
    expect(deviceHashText({ timezone: "UTC", cores: 4 })).toBeUndefined();
  });

  it("keeps only known fields, trimmed and cut like the server", () => {
    const out = normalizeSignals({
      key: "browser-key-0001",
      canvas: "  c1  ",
      webgl_vendor: "x".repeat(250),
      timezone: "",
      cores: Number.NaN,
      fonts: ["Arial", "", " Verdana "],
      password: "never",
    } as never);
    expect(out).toEqual({
      key: "browser-key-0001",
      canvas: "c1",
      webgl_vendor: "x".repeat(200),
      fonts: ["Arial", "Verdana"],
    });
  });

  it("encodes the header as base64url JSON", () => {
    const signals = { canvas: "c1", timezone: "Europe/Moscow", languages: ["ru-RU"] };
    const value = encodeDeviceHeader(signals);
    expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(value, "base64url").toString("utf8"))).toEqual(signals);
  });

  it("goes with writing requests only", async () => {
    const seen: Record<string, string>[] = [];
    const fake: typeof fetch = async (_url, init) => {
      seen.push(init?.headers as Record<string, string>);
      return new Response("{}", { status: 200 });
    };
    const http = new HttpClient("https://api.test", inMemoryStore(), fake, {}, async () => ({
      "X-Takeal-Device": "abc",
    }));
    await http.get("/me");
    await http.post("/auth/login", { body: {}, skipAuth: true });
    expect(seen[0]!["X-Takeal-Device"]).toBeUndefined();
    expect(seen[1]!["X-Takeal-Device"]).toBe("abc");
  });
});
