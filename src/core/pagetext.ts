const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"]);
const BLOCK = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "HEADER",
  "FOOTER",
  "NAV",
  "ASIDE",
  "FORM",
  "UL",
  "OL",
  "BLOCKQUOTE",
  "PRE",
  "FIELDSET",
  "TABLE",
  "TBODY",
  "THEAD",
]);

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

function hidden(el: Element): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return true;
  const st = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !!st && (st.display === "none" || st.visibility === "hidden");
}

function walk(node: Node, lines: string[]): void {
  if (node.nodeType === 3) {
    const t = squash(node.textContent ?? "");
    if (t) lines.push(t);
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  if (SKIP.has(el.tagName.toUpperCase()) || hidden(el)) return;
  const tag = el.tagName.toUpperCase();
  if (/^H[1-6]$/.test(tag)) {
    const t = squash(el.textContent);
    if (t) lines.push(`${"#".repeat(Number(tag[1]))} ${t}`);
    return;
  }
  if (tag === "TR") {
    const cells = Array.from(el.children).map((c) => squash(c.textContent));
    if (cells.some(Boolean)) lines.push(cells.join(" | "));
    return;
  }
  if (tag === "LI") {
    const t = squash(el.textContent);
    if (t) lines.push(`- ${t}`);
    return;
  }
  const shadow = (el as HTMLElement).shadowRoot;
  const before = lines.length;
  for (const child of Array.from(el.childNodes)) walk(child, lines);
  if (shadow) for (const child of Array.from(shadow.childNodes)) walk(child, lines);
  if (BLOCK.has(tag) && lines.length === before) return;
}

/** The whole document as compact text (headings, lists, table rows), capped so one page cannot flood the prompt. */
export function pageText(doc: Document, maxChars = 12000): { text: string; truncated: boolean } {
  const lines: string[] = [];
  if (doc.body) walk(doc.body, lines);
  const text = lines.join("\n");
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: `${text.slice(0, maxChars)}\n[truncated: ${text.length - maxChars} more characters]`,
    truncated: true,
  };
}
