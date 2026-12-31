import { expect, test } from "@playwright/test";

test("website appearance follows the browser and persists before hydration", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const response = await page.goto("/login?error=google");
  expect(response?.headers()["content-security-policy"]).toContain("'nonce-");
  const appearance = page.getByRole("button", { name: "Dark appearance" });

  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(appearance).toHaveAttribute("aria-pressed", "false");
  await appearance.focus();
  await page.keyboard.press("Space");
  await expect(appearance).toHaveAttribute("aria-pressed", "true");
  await expect(appearance).toHaveCSS("outline-style", "solid");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");

  // The saved preference must win even when the application bundle cannot hydrate.
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  await page.reload();
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
});

test("website appearance applies to workspace controls and skips projector output", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: "Dark appearance" })).toHaveCount(1);
  const selectedLink = page.locator("nav [aria-current=page]:visible").first();
  await expect(selectedLink).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(selectedLink).toHaveCSS("color", "rgb(255, 255, 255)");

  await page.goto("/setlists/new");
  await expect(page.getByRole("textbox", { name: /Setlist Name/i })).toHaveCSS("background-color", "rgb(255, 255, 255)");

  await page.goto("/setlists/sunday-service/projector");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(13, 13, 16)");
  await expect(page.getByRole("button", { name: "Dark appearance" })).toHaveCount(0);
});
