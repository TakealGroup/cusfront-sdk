import { anonymousKey } from "./resources/attribution.js";

/**
 * The device fingerprint. The SDK collects what the browser says about its
 * device and sends it as `X-Takeal-Device` with every writing request
 * (sign-up, sign-in, the actions a user confirms), so the platform can find
 * accounts made on one device. It serves the security of the accounts: it
 * is not tied to `initAnalytics` or to the analytics consent, and it runs
 * whatever the visitor chose about cookies. The operator switches it off on
 * the server side. Card details, passwords and one-time codes are never
 * part of it.
 *
 * {@link deviceHash} gives the same hash the platform computes, so a
 * storefront can tag its own error reports with it.
 */

/** The header the signals travel in. */
export const DEVICE_HEADER = "X-Takeal-Device";

/** What the browser says about its device. Every field is optional: a
 *  browser that hides one simply leaves it out. */
export interface DeviceSignals {
  /** The browser's persistent key, see `anonymousKey()`. */
  key?: string;
  webgl_vendor?: string;
  webgl_renderer?: string;
  /** A hash of the WebGL limits and extensions. */
  webgl_params?: string;
  /** A hash of a drawing on a canvas. */
  canvas?: string;
  /** The sum of an audio signal rendered offline. */
  audio?: string;
  /** `1920x1080`. */
  screen?: string;
  color_depth?: number;
  pixel_ratio?: number;
  /** IANA name, `Europe/Moscow`. */
  timezone?: string;
  timezone_offset?: number;
  languages?: string[];
  platform?: string;
  vendor?: string;
  cores?: number;
  /** In GB, as the browser rounds it. */
  memory?: number;
  touch_points?: number;
  /** Fonts found from a fixed list, sorted. */
  fonts?: string[];
  /** Client Hints the browser gives to scripts. */
  ua_brands?: string;
  ua_mobile?: boolean;
  ua_platform?: string;
  ua_platform_version?: string;
  ua_model?: string;
  ua_arch?: string;
  ua_bitness?: string;
}

/** The longest text the platform keeps per field (for a list: per item). */
const LIMITS: Record<keyof Omit<DeviceSignals, "key">, number> = {
  webgl_vendor: 200,
  webgl_renderer: 300,
  webgl_params: 64,
  canvas: 64,
  audio: 64,
  screen: 32,
  color_depth: 8,
  timezone: 64,
  cores: 8,
  memory: 8,
  touch_points: 8,
  fonts: 64,
  pixel_ratio: 16,
  timezone_offset: 8,
  languages: 35,
  platform: 64,
  vendor: 64,
  ua_brands: 300,
  ua_mobile: 8,
  ua_platform: 64,
  ua_platform_version: 32,
  ua_model: 100,
  ua_arch: 32,
  ua_bitness: 8,
};

/** The signals the device hash is made of, in this order. The same list as
 *  on the server; the screen, the zoom and touch are left out, since device
 *  emulation and a second monitor change them on the same device. */
const HASHED = [
  "webgl_vendor",
  "webgl_renderer",
  "webgl_params",
  "canvas",
  "audio",
  "color_depth",
  "timezone",
  "cores",
  "memory",
  "fonts",
] as const;

/** Without one of these there is no hash: too little to tell devices apart. */
const SUBSTANTIAL = ["canvas", "webgl_renderer", "audio"] as const;

const MAX_ITEMS = 100;

/** Text cut the way the server cuts it: by code points, after a trim. */
function cut(s: string, max: number): string {
  return Array.from(s.trim()).slice(0, max).join("");
}

/**
 * The signals as the platform keeps them: known fields only, texts trimmed
 * and cut, empty values and lists dropped. The hash is made from this, so
 * it matches the server's.
 */
export function normalizeSignals(raw: DeviceSignals): DeviceSignals {
  const out: Record<string, unknown> = {};
  for (const [name, max] of Object.entries(LIMITS)) {
    const v = (raw as Record<string, unknown>)[name];
    if (typeof v === "string") {
      const s = cut(v, max);
      if (s) out[name] = s;
    } else if (typeof v === "number") {
      if (Number.isFinite(v)) out[name] = v;
    } else if (typeof v === "boolean") {
      out[name] = v;
    } else if (Array.isArray(v)) {
      const items = v
        .filter((i): i is string => typeof i === "string")
        .map((i) => cut(i, max))
        .filter((i) => i.length > 0)
        .slice(0, MAX_ITEMS);
      if (items.length) out[name] = items;
    }
  }
  if (raw.key) out.key = raw.key;
  return out as DeviceSignals;
}

function hashText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(hashText).join(",");
  return "";
}

/** The text the device hash is taken of: `name=value` lines in a fixed
 *  order. `undefined` when the signals are too thin for a hash. */
export function deviceHashText(signals: DeviceSignals): string | undefined {
  const s = signals as Record<string, unknown>;
  if (!SUBSTANTIAL.some((k) => s[k] !== undefined)) return undefined;
  return HASHED.map((k) => `${k}=${hashText(s[k])}`).join("\n");
}

async function sha256Hex(text: string): Promise<string | undefined> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) return undefined;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A quick 53-bit string hash, as hex: for the canvas and WebGL readings,
 *  which only need to be told apart. */
function quickHash(s: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

function attempt<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([
    p.catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms)),
  ]);
}

function webgl(
  doc: Document,
): Pick<DeviceSignals, "webgl_vendor" | "webgl_renderer" | "webgl_params"> {
  const gl = (doc.createElement("canvas").getContext("webgl") ??
    doc.createElement("canvas").getContext("experimental-webgl")) as WebGLRenderingContext | null;
  if (!gl) return {};
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const vendor = gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR);
  const renderer = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const params = [
    gl.MAX_TEXTURE_SIZE,
    gl.MAX_RENDERBUFFER_SIZE,
    gl.MAX_CUBE_MAP_TEXTURE_SIZE,
    gl.MAX_VIEWPORT_DIMS,
    gl.MAX_VERTEX_ATTRIBS,
    gl.MAX_VERTEX_UNIFORM_VECTORS,
    gl.MAX_FRAGMENT_UNIFORM_VECTORS,
    gl.MAX_VARYING_VECTORS,
    gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS,
    gl.MAX_TEXTURE_IMAGE_UNITS,
    gl.ALIASED_LINE_WIDTH_RANGE,
    gl.ALIASED_POINT_SIZE_RANGE,
    gl.SHADING_LANGUAGE_VERSION,
  ].map((p) => {
    const v = attempt(() => gl.getParameter(p)) as unknown;
    return v && typeof v === "object" && "length" in v
      ? Array.from(v as ArrayLike<number>).join("x")
      : String(v);
  });
  params.push((gl.getSupportedExtensions() ?? []).join(","));
  return {
    webgl_vendor: typeof vendor === "string" ? vendor : undefined,
    webgl_renderer: typeof renderer === "string" ? renderer : undefined,
    webgl_params: quickHash(params.join("|")),
  };
}

function canvas(doc: Document): string | undefined {
  const c = doc.createElement("canvas");
  c.width = 240;
  c.height = 60;
  const ctx = c.getContext("2d");
  if (!ctx) return undefined;
  const text = "Cwm fjordbank glyphs vext quiz, \u{1F603}";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#f60";
  ctx.fillRect(100, 1, 62, 20);
  ctx.fillStyle = "#069";
  ctx.font = "11pt Arial";
  ctx.fillText(text, 2, 15);
  ctx.fillStyle = "rgba(102, 204, 0, 0.7)";
  ctx.font = "18pt Arial";
  ctx.fillText(text, 4, 45);
  ctx.globalCompositeOperation = "multiply";
  for (const [color, x] of [
    ["#f2f", 40],
    ["#2ff", 80],
    ["#ff2", 60],
  ] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, 40, 30, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.fill();
  }
  const url = c.toDataURL();
  return quickHash(url) + quickHash(url, 1);
}

async function audio(): Promise<string | undefined> {
  const g = globalThis as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };
  const Ctx = g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
  if (!Ctx) return undefined;
  const ctx = new Ctx(1, 5000, 44100);
  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -50;
  comp.knee.value = 40;
  comp.ratio.value = 12;
  comp.attack.value = 0;
  comp.release.value = 0.25;
  osc.connect(comp);
  comp.connect(ctx.destination);
  osc.start(0);
  const buffer = await ctx.startRendering();
  const data = buffer.getChannelData(0);
  let sum = 0;
  for (let i = 4500; i < data.length; i++) sum += Math.abs(data[i] ?? 0);
  return String(sum);
}

/** Fonts looked for. Found ones are those that change the width of a
 *  sample text against the generic families. */
const FONTS = [
  "Andale Mono",
  "Apple Color Emoji",
  "Arial",
  "Arial Black",
  "Calibri",
  "Cambria",
  "Candara",
  "Cantarell",
  "Comic Sans MS",
  "Consolas",
  "Constantia",
  "Corbel",
  "Courier New",
  "DejaVu Sans",
  "DejaVu Serif",
  "Droid Sans",
  "Franklin Gothic Medium",
  "Garamond",
  "Georgia",
  "Helvetica",
  "Helvetica Neue",
  "Impact",
  "Liberation Mono",
  "Liberation Sans",
  "Lucida Console",
  "Lucida Grande",
  "Menlo",
  "Microsoft YaHei",
  "Monaco",
  "MS Gothic",
  "Noto Color Emoji",
  "Noto Sans",
  "Palatino Linotype",
  "PingFang SC",
  "Roboto",
  "Segoe UI",
  "SF Pro Text",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Ubuntu",
  "Verdana",
  "Yu Gothic",
];

function fonts(doc: Document): string[] | undefined {
  const ctx = doc.createElement("canvas").getContext("2d");
  if (!ctx) return undefined;
  const sample = "mmmmmmmmmmlli1WQ@#";
  const bases = ["monospace", "serif", "sans-serif"];
  const width = (font: string) => {
    ctx.font = `72px ${font}`;
    return ctx.measureText(sample).width;
  };
  const base = bases.map(width);
  return FONTS.filter((f) => bases.some((b, i) => width(`"${f}", ${b}`) !== base[i])).sort();
}

interface UAData {
  brands?: { brand: string; version: string }[];
  mobile?: boolean;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<Record<string, unknown>>;
}

async function clientHints(nav: Navigator): Promise<Partial<DeviceSignals>> {
  const ua = (nav as Navigator & { userAgentData?: UAData }).userAgentData;
  if (!ua) return {};
  const out: Partial<DeviceSignals> = {
    ua_brands: ua.brands?.map((b) => `${b.brand};v=${b.version}`).join(", "),
    ua_mobile: ua.mobile,
    ua_platform: ua.platform,
  };
  const high = ua.getHighEntropyValues
    ? await withTimeout(
        ua.getHighEntropyValues(["platformVersion", "model", "architecture", "bitness"]),
        500,
      )
    : undefined;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (high) {
    out.ua_platform_version = str(high.platformVersion);
    out.ua_model = str(high.model);
    out.ua_arch = str(high.architecture);
    out.ua_bitness = str(high.bitness);
  }
  return out;
}

async function collect(): Promise<DeviceSignals | undefined> {
  const g = globalThis as {
    document?: Document;
    navigator?: Navigator;
    screen?: Screen;
    devicePixelRatio?: number;
  };
  if (!g.document || !g.navigator) return undefined;
  const doc = g.document;
  const nav = g.navigator;
  const [audioSum, hints] = await Promise.all([
    withTimeout(audio(), 1000),
    clientHints(nav).catch((): Partial<DeviceSignals> => ({})),
  ]);
  const raw: DeviceSignals = {
    key: attempt(() => anonymousKey()),
    ...(attempt(() => webgl(doc)) ?? {}),
    canvas: attempt(() => canvas(doc)),
    audio: audioSum,
    screen: g.screen ? `${g.screen.width}x${g.screen.height}` : undefined,
    color_depth: g.screen?.colorDepth,
    pixel_ratio: g.devicePixelRatio,
    timezone: attempt(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
    timezone_offset: new Date().getTimezoneOffset(),
    languages: nav.languages ? Array.from(nav.languages) : undefined,
    platform: nav.platform,
    vendor: nav.vendor,
    cores: nav.hardwareConcurrency,
    memory: (nav as Navigator & { deviceMemory?: number }).deviceMemory,
    touch_points: nav.maxTouchPoints,
    fonts: attempt(() => fonts(doc)),
    ...hints,
  };
  return normalizeSignals(raw);
}

let collecting: Promise<DeviceSignals | undefined> | undefined;

/**
 * The browser's device signals, collected once per page and kept.
 * `undefined` outside a browser.
 */
export function collectDevice(): Promise<DeviceSignals | undefined> {
  collecting ??= collect().catch(() => undefined);
  return collecting;
}

/**
 * The device hash: SHA-256 hex of the stable signals, the same value the
 * platform keeps. Tag your own error reports with it (for Sentry,
 * `Sentry.setTag("device_hash", hash)`) to find them by device. `undefined`
 * outside a browser, without WebCrypto (a page not served over HTTPS), or
 * when the browser hides too much.
 */
export async function deviceHash(): Promise<string | undefined> {
  const signals = await collectDevice();
  const text = signals && deviceHashText(signals);
  return text === undefined ? undefined : sha256Hex(text);
}

function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The `X-Takeal-Device` value: base64url of the signals as JSON. */
export function encodeDeviceHeader(signals: DeviceSignals): string {
  return base64url(JSON.stringify(signals));
}

/** The header value for a request; `undefined` outside a browser, and when
 *  the signals are not ready within `waitMs` (the next request has them). */
export async function deviceHeaderValue(waitMs = 1000): Promise<string | undefined> {
  const signals = await withTimeout(collectDevice(), waitMs);
  return signals ? encodeDeviceHeader(signals) : undefined;
}
