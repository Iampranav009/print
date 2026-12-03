import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const webRoot = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(webRoot, rel), "utf8");

describe("Marketing pages render performance invariants", () => {
  it("never uses infinite animations backed by box-shadow keyframes in home.css, partner.css, or marketing.css", () => {
    for (const file of ["app/home.css", "app/partner.css", "app/marketing.css"]) {
      const css = read(file);
      const keyframes = [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g)];
      const boxShadowKeyframes = keyframes
        .filter(([, , body]) => /box-shadow\s*:/i.test(body))
        .map(([, name]) => name);

      expect(boxShadowKeyframes).toEqual([]);

      const infiniteAnims = [...css.matchAll(/animation\s*:[^;{}]*infinite[^;{}]*/gi)].map((m) => m[0]);
      for (const decl of infiniteAnims) {
        for (const kf of boxShadowKeyframes) {
          expect(decl).not.toContain(kf);
        }
      }
    }
  });

  it("applies content-visibility:auto to every below-fold section class without applying it to hero or footer", () => {
    const homeCss = read("app/home.css");
    const cvRule = homeCss.match(/([^{}]+)\{[^}]*content-visibility\s*:\s*auto[^}]*\}/i);
    expect(cvRule).not.toBeNull();
    const selectors = cvRule![1];

    for (const cls of [".hp-section", ".hm-film-section", ".hp-shops-wrap", ".hp-join-wrap", ".hp-final-wrap"]) {
      expect(selectors).toContain(cls);
    }
    expect(selectors).not.toContain(".hp-hero");
    expect(selectors).not.toContain(".hm-footer");
  });

  it("disables backdrop-filter on viewports <= 800px for mobile paint performance", () => {
    const homeCss = read("app/home.css");
    const marketingCss = read("app/marketing.css");
    expect(homeCss).toMatch(/@media\s*\(max-width:\s*800px\)[\s\S]*backdrop-filter\s*:\s*none/i);
    expect(marketingCss).toMatch(/@media\s*\(max-width:\s*800px\)[\s\S]*backdrop-filter\s*:\s*none/i);
  });

  it("serves optimized WebP film poster while retaining JPG fallback", () => {
    expect(fs.existsSync(path.join(webRoot, "public/videos/himmer-launch-film-poster.webp"))).toBe(true);
    expect(fs.existsSync(path.join(webRoot, "public/videos/himmer-launch-film-poster.jpg"))).toBe(true);
    const launchFilm = read("components/marketing/LaunchFilm.tsx");
    expect(launchFilm).toContain("/videos/himmer-launch-film-poster.webp");
    expect(launchFilm).toContain("width={1280}");
    expect(launchFilm).toContain("height={720}");
  });
});
