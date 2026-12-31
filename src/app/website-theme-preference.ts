export const websiteThemeStorageKey = "sunday-setlist:website-theme";

// Run synchronously in the document head, before the body can paint.
export const websiteThemePrepaint = `try {
  const theme = localStorage.getItem(${JSON.stringify(websiteThemeStorageKey)});
  if (theme === "light" || theme === "dark") document.documentElement.dataset.websiteTheme = theme;
} catch {}`;
