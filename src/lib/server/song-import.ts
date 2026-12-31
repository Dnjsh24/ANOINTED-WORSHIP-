import "server-only";
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from "parse5";
import { fetchAllowedRemoteHtml } from "@/lib/server/safe-remote-html";
import { readBoundedJson, RequestBodyError } from "@/lib/server/request-body";

type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

function* walkHtml(root: HtmlNode): Generator<HtmlNode> {
  const pending = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    yield node;
    if ("content" in node) pending.push(node.content);
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--) {
        pending.push(node.childNodes[index]);
      }
    }
  }
}

function textContent(element: HtmlElement) {
  const text: string[] = [];
  for (const node of walkHtml(element)) {
    if (defaultTreeAdapter.isTextNode(node)) text.push(node.value);
  }
  return text.join("");
}

function attribute(element: HtmlElement, name: string) {
  return element.attrs.find((entry) => entry.name === name)?.value;
}

function hasClass(element: HtmlElement, className: string) {
  return attribute(element, "class")?.split(/[\t\n\f\r ]+/).includes(className) ?? false;
}

export async function importSongRequest(req: Request) {
  try {
    const payload = await readBoundedJson(req, 4_096);
    const url = payload && typeof payload === "object" && "url" in payload
      ? (payload as { url?: unknown }).url
      : undefined;
    const { url: validatedUrl, html } = await fetchAllowedRemoteHtml(url);
    const elements = [...walkHtml(parse(html))].filter(defaultTreeAdapter.isElementNode);

    let chordsText = "";
    let title = "";
    let artist = "";

    if (validatedUrl.hostname.endsWith("worshipchords.com")) {
      for (const element of elements) {
        if (hasClass(element, "worship-chords-container")) chordsText += textContent(element) + "\n";
      }
      title = elements
        .filter((element) => element.tagName === "h1" && hasClass(element, "entry-title"))
        .map(textContent).join("").replace("Chords", "").trim();
    } else if (validatedUrl.hostname.endsWith("ultimate-guitar.com")) {
      const store = elements.find((element) => hasClass(element, "js-store"));
      const jsStore = store && attribute(store, "data-content");
      if (jsStore) {
        try {
          const data = JSON.parse(jsStore);
          const tabContent = data?.store?.page?.data?.tab_view?.wiki_tab?.content;
          if (tabContent) {
            chordsText = tabContent.replace(/\[ch\]/g, "").replace(/\[\/ch\]/g, "").replace(/\[tab\]/g, "").replace(/\[\/tab\]/g, "");
          }
          const tabMeta = data?.store?.page?.data?.tab;
          if (tabMeta) {
            title = tabMeta.song_name || "";
            artist = tabMeta.artist_name || "";
          }
        } catch {
          // Fall back to the preformatted page text when the store data is invalid.
        }
      }
    }

    if (!chordsText) {
      for (const element of elements) {
        if (element.tagName === "pre") chordsText += textContent(element) + "\n\n";
      }
    }

    const pageTitle = elements.filter((element) => element.tagName === "title").map(textContent).join("");
    if (!title) {
      title = pageTitle.split("|")[0].replace("Chords", "").replace("Tab", "").trim();
    }

    if (!chordsText.trim()) {
      return Response.json({ error: `Could not find chords text on that page. (Title: ${pageTitle})` }, { status: 404 });
    }

    return Response.json({ title, artist, lyrics: chordsText.trim() });
  } catch (err) {
    if (err instanceof RequestBodyError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : "Import failed.";
    const status = err instanceof DOMException && err.name === "TimeoutError" ? 504 : 400;
    return Response.json({ error: message }, { status });
  }
}
