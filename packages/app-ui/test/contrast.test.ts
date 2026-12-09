import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** WCAG AA for the Papyrus Black roles (ADR-0053) and the accent roles of Phase 3b AC 2, computed from the real token CSS in every theme. */
const css = readFileSync(new URL("../../ui/src/tokens.css", import.meta.url), "utf8");

/** The declarations of the first rule whose selector line starts with `selector`. */
function block(source: string, selector: string): Record<string, string> {
  const start = source.indexOf(selector);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  const open = source.indexOf("{", start);
  const close = source.indexOf("}", open);
  const out: Record<string, string> = {};
  for (const m of source.slice(open + 1, close).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

const light = block(css, ":root {");
const night = { ...light, ...block(css, '[data-theme="night"][data-theme]') };
const systemDark = { ...light, ...block(css.slice(css.indexOf("@media (prefers-color-scheme: dark)")), '[data-theme="system"][data-theme]') };

type Rgb = [number, number, number];
interface Colour { rgb: Rgb; alpha: number }

function parse(value: string): Colour {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const fn = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(value);
  if (fn) return { rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: fn[4] === undefined ? 1 : Number(fn[4]) };
  throw new Error(`cannot parse colour ${value}`);
}

/** The colour as seen on an opaque backdrop. */
const over = (top: Colour, back: Rgb): Rgb => top.rgb.map((c, i) => Math.round(c * top.alpha + back[i]! * (1 - top.alpha))) as Rgb;

function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_COLOURS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "red"];

const themes = { light, dark: night, "system (dark OS)": systemDark };
/** The ramp and derived roles every theme scope re-declares (`:root, [data-theme]`). */
const ramp = block(css, ":root, [data-theme] {");

describe.each(Object.entries(themes))("accent contrast, %s theme", (_name, t) => {
  const token = (name: string): Colour => parse(t[name] ?? (() => { throw new Error(`missing ${name}`); })());
  const bg = (name: string): Rgb => token(name).rgb;
  const accent = bg("--thoth-accent");
  const surfaces = ["--thoth-bg", "--thoth-bg-sidebar"];

  it("text on the accent (primary buttons) is at least 4.5:1", () => {
    expect(ratio(bg("--thoth-on-accent"), accent)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(surfaces)("accent links on %s are at least 4.5:1", (surface) => {
    expect(ratio(accent, bg(surface))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(surfaces)("selected item text on the accent wash over %s is at least 4.5:1", (surface) => {
    const wash = over(token("--thoth-accent-soft"), bg(surface));
    expect(ratio(bg("--thoth-accent-ink"), wash)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(surfaces)("focus ring and drop indicator on %s are at least 3:1", (surface) => {
    expect(ratio(accent, bg(surface))).toBeGreaterThanOrEqual(3);
  });

  // The text highlight and the selected row must read as a colour, not blend into the page: 1.25:1 against paper,
  // 1.5:1 against near-black (a dark wash needs more to be seen). Measured against the page, the lighter surface in
  // light and the darker one in dark, so the sidebar (closer to the wash) is not the easier case.
  it.each(["--thoth-accent-soft", "--thoth-moon-soft"])("%s stands out from the page", (name) => {
    const page = bg("--thoth-bg");
    const dark = luminance(page) < 0.5;
    expect(ratio(over(token(name), page), page)).toBeGreaterThanOrEqual(dark ? 1.5 : 1.25);
  });

  it.each(surfaces)("primary text and moon-ink on the highlight over %s are at least 4.5:1", (surface) => {
    const wash = over(token("--thoth-moon-soft"), bg(surface));
    const primary = (t["--thoth-ink-primary"] ?? ramp["--thoth-ink-primary"]!).replace("var(--thoth-ink)", t["--thoth-ink"]!);
    const ink = parse(primary);
    expect(ratio(over(ink, bg(surface)), wash)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(bg("--thoth-moon-ink"), wash)).toBeGreaterThanOrEqual(4.5);
  });

  it("focus ring on the selected item's wash is at least 3:1", () => {
    for (const surface of surfaces) expect(ratio(accent, over(token("--thoth-accent-soft"), bg(surface)))).toBeGreaterThanOrEqual(3);
  });
});

/** Text tokens on every surface they sit on: the page, the sidebar and the raised container (cards, inputs, menus, the
 * modal), and a hover, active or menu-highlight row over each. 4.5:1 because they are body-size text. */
describe.each(Object.entries(themes))("text contrast, %s theme", (_name, theme) => {
  const t: Record<string, string> = { ...block(css, ":root, [data-theme] {"), ...theme };
  const colour = (name: string): Colour => {
    const value = t[name] ?? (() => { throw new Error(`missing ${name}`); })();
    return parse(value.replace("var(--thoth-ink)", t["--thoth-ink"]!).replace(/\s*\/\*.*$/, ""));
  };
  const surfaces: [string, Rgb][] = ["--thoth-bg", "--thoth-bg-sidebar", "--thoth-bg-container"].flatMap((name) => {
    const base = colour(name).rgb;
    return [[name, base], ...["--thoth-bg-hover", "--thoth-bg-active", "--thoth-moon-soft"].map((wash): [string, Rgb] => [`${wash} over ${name}`, over(colour(wash), base)])];
  });
  const text = ["--thoth-ink-primary", "--thoth-ink-secondary", "--thoth-ink-tertiary", "--thoth-danger", "--thoth-warning"];

  it.each(text)("%s is at least 4.5:1 on every surface", (name) => {
    const low = surfaces.filter(([, back]) => ratio(over(colour(name), back), back) < 4.5).map(([surface]) => surface);
    expect(low).toEqual([]);
  });
});

/** The Papyrus Black roles (ADR-0053): the secondary (blue), the named text colours and the focus parts on the page, the
 * sidebar and the raised container (cards, inputs). 4.5:1 for text, 3:1 for borders of controls and the focus ring. */
describe.each(Object.entries(themes))("Papyrus Black roles, %s theme", (_name, theme) => {
  const t: Record<string, string> = { ...block(css, ":root, [data-theme] {"), ...theme };
  const colour = (name: string): Colour => {
    const value = t[name] ?? (() => { throw new Error(`missing ${name}`); })();
    return parse(value.replace("var(--thoth-ink)", t["--thoth-ink"]!).replace(/\s*\/\*.*$/, ""));
  };
  const rgb = (name: string): Rgb => colour(name).rgb;
  const surfaces = ["--thoth-bg", "--thoth-bg-sidebar", "--thoth-bg-container"];
  const onSurfaces = (name: string, min: number) => {
    const low = surfaces.filter((s) => ratio(over(colour(name), rgb(s)), rgb(s)) < min);
    expect(low).toEqual([]);
  };

  it("secondary: text on it, and on its container, is at least 4.5:1", () => {
    expect(ratio(rgb("--thoth-on-secondary"), rgb("--thoth-secondary"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb("--thoth-on-secondary-container"), rgb("--thoth-secondary-container"))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["--thoth-secondary", "--thoth-link", "--thoth-workspace"])("%s as text is at least 4.5:1 on the page, sidebar and container", (name) => onSurfaces(name, 4.5));

  it("links and the workspace badge are the secondary role", () => {
    expect(t["--thoth-link"]).toBe(t["--thoth-secondary"]);
    expect(t["--thoth-workspace"]).toBe(t["--thoth-secondary"]);
  });

  it.each(["--thoth-ink-primary", "--thoth-ink-secondary", "--thoth-ink-tertiary", "--thoth-success", "--thoth-warning", "--thoth-danger", "--thoth-private", "--thoth-accent"])("%s is at least 4.5:1 on the page, sidebar and container", (name) => onSurfaces(name, 4.5));

  it.each(TEXT_COLOURS)("--thoth-text-%s is at least 4.5:1 on the page, sidebar and container", (name) => onSurfaces(`--thoth-text-${name}`, 4.5));

  it.each(["--thoth-accent", "--thoth-outline"])("%s (focus ring, control borders) is at least 3:1 on the page, sidebar and container", (name) => onSurfaces(name, 3));

  it("the focus ring (accent) stays at least 3:1 on the mention chip and Workspace badge (the secondary container)", () => {
    expect(ratio(rgb("--thoth-accent"), over(colour("--thoth-secondary-container"), rgb("--thoth-bg")))).toBeGreaterThanOrEqual(3);
  });
});

/** Component pairs of the app rollout (ADR-0053): a callout's tint of its kind colour under text (Blocks: 7% over the
 * sidebar colour, editor.css; Plain: 10% over the surface, plain.css), the neutral ghost button and its hover (ui.css),
 * and text on the raised container (inputs, popovers, the modal). */
describe.each(Object.entries(themes))("Papyrus Black components, %s theme", (_name, theme) => {
  const t: Record<string, string> = { ...block(css, ":root, [data-theme] {"), ...theme };
  const colour = (name: string): Colour => {
    const value = t[name] ?? (() => { throw new Error(`missing ${name}`); })();
    return parse(value.replace("var(--thoth-ink)", t["--thoth-ink"]!).replace(/\s*\/\*.*$/, ""));
  };
  const rgb = (name: string): Rgb => colour(name).rgb;
  const mix = (top: Rgb, back: Rgb, share: number): Rgb => top.map((c, i) => Math.round(c * share + back[i]! * (1 - share))) as Rgb;

  const kinds = ["--thoth-success", "--thoth-warning", "--thoth-danger", "--thoth-link", "--thoth-stone-600", "--thoth-ink-secondary"];
  it.each(kinds)("callout kind %s: primary and tertiary ink on its tint are at least 4.5:1 on the page, sidebar and container", (kind) => {
    const low: string[] = [];
    for (const surface of ["--thoth-bg", "--thoth-bg-sidebar", "--thoth-bg-container"]) {
      const back = rgb(surface);
      const tint = mix(over(colour(kind), back), back, 0.1);
      for (const ink of ["--thoth-ink-primary", "--thoth-ink-tertiary"]) if (ratio(over(colour(ink), tint), tint) < 4.5) low.push(`${ink} on ${kind} over ${surface}`);
    }
    expect(low).toEqual([]);
  });

  it.each(kinds)("Blocks callout kind %s: primary and tertiary ink on its 7% tint over the sidebar colour are at least 4.5:1", (kind) => {
    const sidebar = rgb("--thoth-bg-sidebar");
    const tint = mix(over(colour(kind), sidebar), sidebar, 0.07);
    for (const ink of ["--thoth-ink-primary", "--thoth-ink-tertiary"]) expect(ratio(over(colour(ink), tint), tint)).toBeGreaterThanOrEqual(4.5);
  });

  it("a ghost button (bg-active) and its hover (14% primary ink) keep primary ink at 4.5:1 on the page, sidebar and container", () => {
    const low: string[] = [];
    for (const surface of ["--thoth-bg", "--thoth-bg-sidebar", "--thoth-bg-container"]) {
      const back = rgb(surface);
      const ink = over(colour("--thoth-ink-primary"), back);
      const fills: [string, Rgb][] = [["rest", over(colour("--thoth-bg-active"), back)], ["hover", mix(ink, back, 0.14)]];
      for (const [state, fill] of fills) if (ratio(over(colour("--thoth-ink-primary"), fill), fill) < 4.5) low.push(`${state} over ${surface}`);
    }
    expect(low).toEqual([]);
  });

  it("the Select's options (ui/Select.tsx): text on the container and on the active row is at least 4.5:1, a disabled option at least 3:1", () => {
    const container = rgb("--thoth-bg-container");
    const activeRow = over(colour("--thoth-bg-active"), container);
    expect(ratio(over(colour("--thoth-ink-primary"), container), container)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(over(colour("--thoth-ink-primary"), activeRow), activeRow)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(over(colour("--thoth-ink-secondary"), container), container)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(over(colour("--thoth-ink-tertiary"), container), container)).toBeGreaterThanOrEqual(3);
    expect(ratio(over(colour("--thoth-ink-tertiary"), activeRow), activeRow)).toBeGreaterThanOrEqual(3);
  });

  it("the mention chip and Workspace badge (on-secondary-container on its container) are at least 4.5:1", () => {
    expect(ratio(rgb("--thoth-on-secondary-container"), rgb("--thoth-secondary-container"))).toBeGreaterThanOrEqual(4.5);
  });

  it("menu highlight (bg-active over the container) keeps primary ink and the danger text at 4.5:1", () => {
    const wash = over(colour("--thoth-bg-active"), rgb("--thoth-bg-container"));
    for (const ink of ["--thoth-ink-primary", "--thoth-danger"]) expect(ratio(over(colour(ink), wash), wash)).toBeGreaterThanOrEqual(4.5);
  });

  it("text highlight (moon-soft over the container) keeps primary ink and moon-ink at 4.5:1", () => {
    const wash = over(colour("--thoth-moon-soft"), rgb("--thoth-bg-container"));
    for (const ink of ["--thoth-ink-primary", "--thoth-moon-ink"]) expect(ratio(over(colour(ink), wash), wash)).toBeGreaterThanOrEqual(4.5);
  });
});

/** The feature screens' pairs (ADR-0053 rollout, round 2). One group per area; each pair is text over the surface it sits on. */
describe.each(Object.entries(themes))("Papyrus Black feature screens, %s theme", (_name, theme) => {
  const t: Record<string, string> = { ...block(css, ":root, [data-theme] {"), ...theme };
  const colour = (name: string): Colour => {
    const value = t[name] ?? (() => { throw new Error(`missing ${name}`); })();
    return parse(value.replace("var(--thoth-ink)", t["--thoth-ink"]!).replace(/\s*\/\*.*$/, ""));
  };
  const rgb = (name: string): Rgb => colour(name).rgb;
  const mix = (top: Rgb, back: Rgb, share: number): Rgb => top.map((c, i) => Math.round(c * share + back[i]! * (1 - share))) as Rgb;
  const onPage = ["--thoth-bg", "--thoth-bg-sidebar", "--thoth-bg-container"];
  /** Every ink in `inks` on `wash(surface)` for each surface, at 4.5:1. */
  const check = (inks: string[], wash: (surface: Rgb) => Rgb, surfaces = onPage) => {
    const low: string[] = [];
    for (const surface of surfaces) {
      const w = wash(rgb(surface));
      for (const ink of inks) if (ratio(over(colour(ink), w), w) < 4.5) low.push(`${ink} over ${surface}`);
    }
    expect(low).toEqual([]);
  };

  // Agent Hub and the agent side panel
  it("agents: Moon's container (running badge, the agent's answer, the chosen agent): accent-ink on accent-soft over the page and the container", () =>
    check(["--thoth-accent-ink"], (back) => over(colour("--thoth-accent-soft"), back), ["--thoth-bg", "--thoth-bg-container"]));
  it("agents: the run's transcript (a 10% Moon tint): primary and secondary ink and accent-ink are at least 4.5:1 on the page and the container", () =>
    check(["--thoth-ink-primary", "--thoth-ink-secondary", "--thoth-accent-ink"], (back) => mix(rgb("--thoth-accent"), back, 0.1), ["--thoth-bg", "--thoth-bg-container"]));

  // Settings, connected apps, import, transfer, onboarding, tour, update notice, web sign-in
  it("settings, import, transfer: a chosen card, the segmented control and a hovered recent item (accent-ink on the Moon wash) are at least 4.5:1 over the page, sidebar and container", () =>
    check(["--thoth-accent-ink"], (back) => over(colour("--thoth-accent-soft"), back)));
  it("connected apps, transfer, tour, update notice, sign-in: secondary and tertiary ink and links on a card or popover (the container) are at least 4.5:1", () =>
    check(["--thoth-ink-secondary", "--thoth-ink-tertiary", "--thoth-link"], (back) => back, ["--thoth-bg-container"]));
  it("transfer result and import cards: danger and warning text on the container stay at least 4.5:1", () =>
    check(["--thoth-danger", "--thoth-warning", "--thoth-success"], (back) => back, ["--thoth-bg-container"]));
});

describe("faint ink is not text", () => {
  /** --thoth-ink-faint is under 3:1: fine for disabled items, icons and separators, not for text someone has to read. */
  const files = ["../src/editor.css", "../src/shell.css", "../src/plain.css", "../src/ui.css"];
  it.each(files)("%s uses faint ink as a colour only for disabled items, icons and separators", (file) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const rules = [...source.matchAll(/([^{}]+)\{[^}]*[^-]color:\s*var\(--thoth-ink-faint\)/g)].map((m) => m[1]!.trim());
    expect(rules.filter((selector) => !/disabled|caret|icon|handle|::before/.test(selector))).toEqual([]);
  });
});

describe("accent role tokens", () => {
  it("defines the tab and drop roles in terms of the accent for every theme scope", () => {
    const scope = block(css, ":root, [data-theme] {");
    expect(scope["--thoth-drop-indicator"]).toBe("var(--thoth-accent)");
    // The current tab is a raised paper chip (ADR-0063, replacing the Moon fill of 2026-11-16).
    expect(scope["--thoth-tab-active-bg"]).toBe("var(--thoth-bg)");
    expect(scope["--thoth-tab-active-ink"]).toBe("var(--thoth-ink-primary)");
    expect(scope["--thoth-tab-active-line"]).toBe("var(--thoth-border)");
    expect(scope["--thoth-selected-shadow"]).toBe("0 0 0 1px var(--thoth-border), 0 1px 2px rgb(var(--thoth-ink) / 0.06)");
  });

  it("the public share page copies the app's highlight, light and dark", () => {
    const share = readFileSync(new URL("../../../apps/server/assets/share/share.css", import.meta.url), "utf8");
    const darkCopy = block(share.slice(share.indexOf("@media (prefers-color-scheme: dark)")), ":root {");
    expect(block(share, ":root {")["--thoth-moon-soft"]?.toUpperCase()).toBe(light["--thoth-moon-soft"]!.toUpperCase());
    expect(darkCopy["--thoth-moon-soft"]?.toUpperCase()).toBe(night["--thoth-moon-soft"]!.toUpperCase());
  });

  it("System in a dark OS uses the same accent values as Dark", () => {
    for (const name of ["--thoth-accent", "--thoth-on-accent", "--thoth-accent-soft", "--thoth-accent-ink"]) expect(systemDark[name]).toBe(night[name]);
  });
});

describe("app CSS uses the tested accent", () => {
  /** The brand Moon (#E8590C) is for the logo and the website; the app's solid accent is --thoth-accent (AA-tested above). */
  const files = [
    "../src/editor.css",
    "../src/shell.css",
    "../src/plain.css",
    "../src/ui.css",
    "../src/transfer/transfer.css",
    "../../../apps/desktop/src/features/agents/agents.css",
    "../../../apps/desktop/src/features/import/import.css",
    "../../../apps/desktop/src/features/settings/settings.css",
    "../../../apps/web/src/web.css",
  ];
  it.each(files)("%s never uses the brand Moon as a solid colour", (file) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source.match(/var\(--thoth-moon\)/g) ?? []).toEqual([]);
  });

  it.each(Object.entries(themes))("pressed tools and context items (moon-ink on moon-soft) are at least 4.5:1, %s", (_name, t) => {
    for (const surface of ["--thoth-bg", "--thoth-bg-sidebar"]) {
      const wash = over(parse(t["--thoth-moon-soft"]!), parse(t[surface]!).rgb);
      expect(ratio(parse(t["--thoth-moon-ink"]!).rgb, wash)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

/** The Board's sticky notes (ADR-0056): title and excerpt ink, and a tag chip (accent-ink on the Moon wash), on cream and
 * every folder colour's paper, light and dark. */
describe.each(Object.entries(themes))("Board notes, %s theme", (_name, t) => {
  const token = (name: string): Colour => parse(t[name] ?? (() => { throw new Error(`missing ${name}`); })());
  const papers = ["cream", ...TEXT_COLOURS];

  it.each(papers)("title, excerpt and tag chip on the %s note are at least 4.5:1", (paper) => {
    const back = token(`--thoth-note-${paper}`).rgb;
    const chip = over(token("--thoth-accent-soft"), back);
    expect(ratio(over(token("--thoth-note-ink"), back), back)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(over(token("--thoth-note-ink-muted"), back), back)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("--thoth-accent-ink").rgb, chip)).toBeGreaterThanOrEqual(4.5);
  });

  // A suggestion fades its paper (55 % over the page, board.css), never its text.
  it.each(papers)("title, excerpt and tag chip on the faded %s suggestion are at least 4.5:1", (paper) => {
    const page = token("--thoth-bg").rgb;
    const back = over({ ...token(`--thoth-note-${paper}`), alpha: 0.55 }, page);
    const chip = over(token("--thoth-accent-soft"), back);
    expect(ratio(over(token("--thoth-note-ink"), back), back)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(over(token("--thoth-note-ink-muted"), back), back)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("--thoth-accent-ink").rgb, chip)).toBeGreaterThanOrEqual(4.5);
  });
});

/** The 0.15.0 redesign (ADR-0063, spec 3.1): the colour roles that moved, and the faintest text at the new 13px chrome
 * size (not large text, so 4.5:1) on the three grounds chrome sits on: the sidebar (with its grain at the strength the
 * frame may use), the raised paper chip of the current tab or row, and a card. */
describe.each(Object.entries(themes))("0.15.0 redesign, %s theme", (name, theme) => {
  const t: Record<string, string> = { ...ramp, ...theme };
  const dark = name !== "light";
  const colour = (token: string): Colour => {
    const value = t[token] ?? (() => { throw new Error(`missing ${token}`); })();
    return parse(value.replace("var(--thoth-ink)", t["--thoth-ink"]!).replace(/\s*\/\*.*$/, ""));
  };
  const rgb = (token: string): Rgb => colour(token).rgb;
  const text = (ink: string, back: Rgb) => ratio(over(colour(ink), back), back);
  const resolve = (token: string) => rgb(t[token]!.replace(/^var\((--[\w-]+)\)$/, "$1"));

  it("moves hover, active, border and primary ink to the mock-up's alphas", () => {
    const alpha = (token: string) => colour(token).alpha;
    expect([alpha("--thoth-bg-hover"), alpha("--thoth-bg-active"), alpha("--thoth-border")]).toEqual(dark ? [0.055, 0.095, 0.08] : [0.05, 0.085, 0.08]);
    expect(alpha("--thoth-ink-primary")).toBe(dark ? 0.94 : 0.92);
    // The mock-up's dark Moon wash (0.28) is 1.42:1 on the page, under the 1.5:1 the wash needs to be seen (above), so
    // it stays at 0.31 until the owner decides.
    if (dark) for (const wash of ["--thoth-accent-soft", "--thoth-moon-soft"]) expect(alpha(wash), wash).toBe(0.31);
  });

  // Paper grain (spec 3.7): the mock-up's strength, 4.5% by day and 0.8% at night. The worst pixel is the one that
  // moves the ground toward the ink: black on paper, white on black. The frame (plan Task 3) may not go above these.
  const GRAIN = dark ? { alpha: 0.008, pixel: [255, 255, 255] as Rgb } : { alpha: 0.045, pixel: [0, 0, 0] as Rgb };
  const sidebar = rgb("--thoth-bg-sidebar");
  const grounds: [string, Rgb][] = [
    ["the sidebar ground", sidebar],
    ["the sidebar ground's worst grain pixel", over({ rgb: GRAIN.pixel, alpha: GRAIN.alpha }, sidebar)],
    ["the raised chip (paper on the sidebar)", rgb("--thoth-bg")],
    ["a hovered chip", over(colour("--thoth-bg-hover"), rgb("--thoth-bg"))],
    ["a card (the container)", rgb("--thoth-bg-container")],
  ];
  it.each(grounds)("tertiary ink at 13px is at least 4.5:1 on %s", (_ground, back) => {
    expect(text("--thoth-ink-tertiary", back)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(grounds)("secondary and primary ink are at least 4.5:1 on %s", (_ground, back) => {
    for (const ink of ["--thoth-ink-secondary", "--thoth-ink-primary"]) expect(text(ink, back), ink).toBeGreaterThanOrEqual(4.5);
  });

  it("the current tab (the raised chip): its text is at least 4.5:1 and the focus ring on it at least 3:1", () => {
    const chip = resolve("--thoth-tab-active-bg");
    expect(text("--thoth-ink-primary", chip)).toBeGreaterThanOrEqual(4.5);
    expect(t["--thoth-tab-active-ink"]).toBe("var(--thoth-ink-primary)");
    expect(ratio(rgb("--thoth-accent"), chip)).toBeGreaterThanOrEqual(3);
  });

  // The paper toast (spec 5.12, ui.css): raised paper (the container) instead of the inverted ink pill. Its icon is
  // accent-ink in a soft Moon circle; an icon needs 3:1, and this one keeps text contrast. Its buttons are ghost pills.
  it("the paper toast: its text, its icon in the Moon circle, and its Undo button", () => {
    const paper = rgb("--thoth-bg-container");
    expect(text("--thoth-ink-primary", paper)).toBeGreaterThanOrEqual(4.5);
    const circle = over(colour("--thoth-accent-soft"), paper);
    expect(ratio(rgb("--thoth-accent-ink"), circle)).toBeGreaterThanOrEqual(4.5);
    // The circle is a faint tint (1.17:1 on light paper), so the glyph must also hold on the paper itself.
    expect(ratio(rgb("--thoth-accent-ink"), paper), "the glyph on the paper").toBeGreaterThanOrEqual(4.5);
    const button = over(colour("--thoth-bg-active"), paper);
    expect(ratio(over(colour("--thoth-ink-primary"), button), button)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb("--thoth-accent"), button), "focus ring on the button").toBeGreaterThanOrEqual(3);
    expect(ratio(rgb("--thoth-accent"), paper), "focus ring on the paper").toBeGreaterThanOrEqual(3);
  });

  it("hover and active rows still read as a change on the sidebar and the page", () => {
    for (const ground of ["--thoth-bg-sidebar", "--thoth-bg"]) {
      const back = rgb(ground);
      expect(ratio(over(colour("--thoth-bg-active"), back), back), ground).toBeGreaterThan(ratio(over(colour("--thoth-bg-hover"), back), back));
      expect(ratio(over(colour("--thoth-bg-hover"), back), back), ground).toBeGreaterThan(1.05);
    }
  });

  it("the new depth tokens are set for this theme: the panel shadow, the menu shadow and the night glow", () => {
    expect(t["--thoth-shadow-panel"]).toMatch(/^0 0 0 1px rgb\(/);
    expect(t["--thoth-shadow-pop"]).toBe(dark ? "0 0 0 1px rgb(255 255 255 / 0.08), 0 14px 36px -8px rgb(0 0 0 / 0.75)" : "0 0 0 1px rgb(var(--thoth-ink) / 0.07), 0 10px 30px -8px rgb(var(--thoth-ink) / 0.22)");
    expect(t["--thoth-glow"]).toBe(dark ? "radial-gradient(380px 240px at 70px 30px, rgb(255 140 95 / 0.085), transparent 70%)" : "none");
  });
});
