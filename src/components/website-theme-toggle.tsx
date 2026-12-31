"use client";

import { Moon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { websiteThemeStorageKey } from "@/app/website-theme-preference";

const darkScheme = "(prefers-color-scheme: dark)";
const appearanceChange = "website-appearance-change";

function readDarkAppearance() {
  const stored = document.documentElement.dataset.websiteTheme;
  return stored === "dark" || (stored !== "light" && window.matchMedia(darkScheme).matches);
}

function subscribeToAppearance(change: () => void) {
  const media = window.matchMedia(darkScheme);
  function handleStorage(event: StorageEvent) {
    if (event.key !== websiteThemeStorageKey && event.key !== null) return;
    if (event.newValue === "light" || event.newValue === "dark") {
      document.documentElement.dataset.websiteTheme = event.newValue;
    } else {
      delete document.documentElement.dataset.websiteTheme;
    }
    change();
  }

  media.addEventListener("change", change);
  window.addEventListener(appearanceChange, change);
  window.addEventListener("storage", handleStorage);
  return () => {
    media.removeEventListener("change", change);
    window.removeEventListener(appearanceChange, change);
    window.removeEventListener("storage", handleStorage);
  };
}

export function WebsiteThemeToggle({ placement }: { placement: "shell" | "public" }) {
  const isDark = useSyncExternalStore(subscribeToAppearance, readDarkAppearance, () => false);
  return (
    <button
      type="button"
      aria-label="Dark appearance"
      aria-pressed={isDark}
      title="Dark appearance"
      data-website-theme-control={placement}
      onClick={() => {
        const theme = readDarkAppearance() ? "light" : "dark";
        document.documentElement.dataset.websiteTheme = theme;
        try {
          window.localStorage.setItem(websiteThemeStorageKey, theme);
        } catch {
          // The selected appearance still applies for this page.
        }
        window.dispatchEvent(new Event(appearanceChange));
      }}
    >
      <Moon aria-hidden="true" className="size-[1.125rem]" />
    </button>
  );
}
