// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/songs/import/route";
import { fetchAllowedRemoteHtml } from "@/lib/server/safe-remote-html";
import { importSongRequest } from "@/lib/server/song-import";

vi.mock("@/lib/server/safe-remote-html", () => ({ fetchAllowedRemoteHtml: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "member" } } }) } }),
}));

const tab = JSON.stringify({
  store: {
    page: {
      data: {
        tab: { song_name: "Practice Example", artist_name: "Test Artist" },
        tab_view: { wiki_tab: { content: "[tab][ch]C[/ch] First line[/tab]" } },
      },
    },
  },
}).replaceAll('"', "&quot;");

const fixtures = [
  {
    format: "WorshipChords",
    url: "https://worshipchords.com/example",
    html: '<h1 class="entry-title">Práctica &amp; Warmup Chords</h1>'
      + '<div class="other worship-chords-container">First <b>line 🎵</b></div>'
      + '<div class="worship-chords-container">Second line</div>',
    expected: { title: "Práctica & Warmup", artist: "", lyrics: "First line 🎵\nSecond line" },
  },
  {
    format: "Ultimate Guitar",
    url: "https://tabs.ultimate-guitar.com/example",
    html: `<div class="js-store" data-content="${tab}"></div>`,
    expected: { title: "Practice Example", artist: "Test Artist", lyrics: "C First line" },
  },
  {
    format: "preformatted fallback",
    url: "https://worshipchords.com/example",
    html: "<title>Practice Tab | Site</title><pre>First &amp; second</pre><pre>Third line</pre>",
    expected: { title: "Practice", artist: "", lyrics: "First & second\n\nThird line" },
  },
];

describe.each([
  { name: "website route", handler: POST },
  { name: "provider service", handler: importSongRequest },
])("$name song importer", ({ handler }) => {
  beforeEach(() => vi.clearAllMocks());

  it.each(fixtures)("imports $format HTML", async ({ url, html, expected }) => {
    vi.mocked(fetchAllowedRemoteHtml).mockResolvedValueOnce({ url: new URL(url), html });

    const response = await handler(new Request("https://example.test/songs/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected);
  });
});
