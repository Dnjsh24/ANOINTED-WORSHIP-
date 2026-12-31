import { expect, test, type Locator } from "@playwright/test";
import { blockRemoteSupabase } from "./demo-network";
import { chartAnnotationKeys, type ChartNote } from "../src/lib/domain/chart-annotations";

async function contrast(foreground: Locator, background: Locator, property: "color" | "fill" | "stroke" | "backgroundColor" | "borderTopColor", backgroundProperty: "backgroundColor" | "fill" = "backgroundColor") {
  const surface = await background.evaluate((element, property) => getComputedStyle(element)[property], backgroundProperty);
  return foreground.evaluate((element, { property, surface }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    function luminance(color: string) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      const linear = (value: number) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      };
      return linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722;
    }
    const values = [luminance(getComputedStyle(element)[property]), luminance(surface)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }, { property, surface });
}

for (const theme of ["light", "dark"] as const) {
  test.describe(theme + " website appearance", () => {
    test.beforeEach(async ({ page }) => {
      await blockRemoteSupabase(page);
      await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light", reducedMotion: "reduce" });
      await page.addInitScript(value => localStorage.setItem("sunday-setlist:website-theme", value), theme);
    });

    test("saved Practice and Stage annotations stay visible with the first beat cue", async ({ page }, info) => {
      const keys = chartAnnotationKeys("sunday-service", "opening-song-slot");
      const notes: ChartNote[] = [
        { id: "white-note", text: "White reader note", x: 20, y: 75, color: "#ffffff", font: "sans", fontSize: 18, bold: false, italic: false, underline: false, strike: false },
        { id: "yellow-note", text: "Yellow reader note", x: 20, y: 145, color: "#facc15", font: "sans", fontSize: 18, bold: false, italic: false, underline: false, strike: false },
      ];
      await page.addInitScript(({ keys, notes }) => {
        const drawing = document.createElement("canvas");
        const context = drawing.getContext("2d")!;
        context.fillStyle = "#facc15";
        context.fillRect(20, 56, 95, 5);
        localStorage.setItem(keys.notes, JSON.stringify(notes));
        localStorage.setItem(keys.drawing, drawing.toDataURL());
      }, { keys, notes });
      for (const mode of ["practice", "stage"]) {
        await page.goto("/setlists/sunday-service/" + mode);
        const reader = page.locator('[data-wooly-target="stage-chart"]');
        await expect(reader).toBeVisible();
        await expect.soft(reader).toHaveCSS("background-color", "rgb(0, 0, 0)", { timeout: 1000 });
        await expect.soft(page.getByRole("button", { name: "Dark appearance", exact: true })).toHaveCount(0, { timeout: 1000 });
        for (const [index, color] of ["rgb(255, 255, 255)", "rgb(250, 204, 21)"].entries()) {
          const note = page.locator("[data-chart-annotation]").getByText(notes[index].text, { exact: true });
          await expect(note).toHaveCSS("color", color);
          expect.soft(await contrast(note, reader, "color")).toBeGreaterThanOrEqual(4.5);
        }
        const drawing = page.getByLabel("Saved chart drawing");
        await expect.poll(() => drawing.evaluate(element => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(50, 58, 1, 1).data))).toEqual([250, 204, 21, 255]);
        await page.screenshot({ path: info.outputPath(mode + "-saved-notes.png"), caret: "initial" });

        if (mode === "stage") {
          await page.getByRole("button", { name: "Start metronome", exact: true }).click();
          await expect.soft(reader).toHaveCSS("box-shadow", /rgba\(255, 255, 255, 0\.1\).*inset/, { timeout: 3500 });
          await page.screenshot({ path: info.outputPath("stage-beat-cue.png"), caret: "initial" });
          await expect.soft(reader).toHaveCSS("box-shadow", "none", { timeout: 3000 });
          await page.getByRole("button", { name: "Stop metronome", exact: true }).click();
        }
      }
    });

    test("guitar variations and guitar, bass, and piano diagrams have visible markers", async ({ page }, info) => {
      await page.goto("/songs/opening-song");
      const instrument = page.getByLabel("Chord diagram instrument");
      const card = page.locator("p").filter({ hasText: /^E$/ }).locator("..").filter({ has: page.locator("svg") });
      for (const mode of ["guitar", "bass", "piano"]) {
        await instrument.selectOption(mode);
        await expect(card).toBeVisible();
        if (mode === "piano") {
          const note = card.locator('svg rect[class*="fill-violet-"]').first();
          const key = card.locator('svg rect[class~="fill-black"]').first();
          expect.soft(await contrast(note, card, "fill")).toBeGreaterThanOrEqual(3);
          expect.soft(await contrast(note, key, "fill", "fill")).toBeGreaterThanOrEqual(3);
        } else {
          for (const [selector, property] of [
            ['svg text[class~="fill-zinc-400"], svg circle[class~="fill-violet-400"]', "fill"],
            ['svg circle[class~="stroke-zinc-400"], svg line', "stroke"],
          ] as const) {
            const markers = await card.locator(selector).all();
            expect(markers.length).toBeGreaterThan(0);
            for (const marker of markers) expect.soft(await contrast(marker, card, property)).toBeGreaterThanOrEqual(3);
          }
        }
        if (mode === "guitar") {
          const dots = card.locator('[class~="w-1.5"][class~="rounded-full"]');
          const active = dots.first();
          const inactive = dots.nth(1);
          await expect(inactive).toBeAttached();
          expect.soft(await contrast(active, card, "backgroundColor")).toBeGreaterThanOrEqual(3);
          expect.soft(await active.evaluate(element => getComputedStyle(element).backgroundColor))
            .not.toBe(await inactive.evaluate(element => getComputedStyle(element).backgroundColor));
          expect.soft(await contrast(inactive, card, "borderTopColor")).toBeGreaterThanOrEqual(3);
          await expect.soft(inactive).toHaveCSS("border-top-width", "1px", { timeout: 1000 });
          const next = card.getByRole("button").last();
          await next.focus();
          await expect.soft(next.locator("..")).toHaveCSS("opacity", "1", { timeout: 1000 });
          await next.press("Enter");
          await expect(dots.nth(1)).toHaveClass(/bg-violet-400/);
        }
        await card.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(mode + "-diagram.png"), caret: "initial" });
      }
    });

    test("Quick Report radios visibly select and show keyboard focus", async ({ page }, info) => {
      await page.goto("/dashboard");
      await page.getByRole("button", { name: "Report a bug or suggest improvement" }).click();
      const dialog = page.getByRole("dialog", { name: "Quick Report" });
      const bug = dialog.getByRole("radio", { name: "Bug Report" });
      const improvement = dialog.getByRole("radio", { name: "Improvement" });
      const focusColor = theme === "light" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)";
      await expect(bug).toBeChecked();
      await expect.soft(bug.locator("..")).toHaveCSS("background-color", focusColor, { timeout: 1000 });
      await page.keyboard.press("Tab");
      await expect(bug).toBeFocused();
      await expect.soft(bug.locator("..")).toHaveCSS("outline-style", "solid", { timeout: 1000 });
      await page.keyboard.press("ArrowRight");
      await expect(improvement).toBeFocused();
      await expect(improvement).toBeChecked();
      await expect(bug).not.toBeChecked();
      await expect.soft(improvement.locator("..")).toHaveCSS("outline-color", focusColor, { timeout: 1000 });
      await expect.soft(improvement.locator("..")).toHaveCSS("background-color", focusColor, { timeout: 1000 });
      expect.soft(await contrast(improvement.locator(".."), improvement.locator(".."), "color")).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({ path: info.outputPath("report-radio-keyboard.png"), caret: "initial" });
    });
  });
}
