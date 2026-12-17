export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ElementInfo {
  id: number;
  tag: string;
  role: string;
  name: string;
  type?: string;
  value?: string;
  checked?: boolean;
  disabled: boolean;
  sensitive: boolean;
  /** Position in the whole document, so off-screen elements are included. */
  rect: Rect;
  inViewport: boolean;
}

export interface Snapshot {
  generation: number;
  url: string;
  title: string;
  elements: ElementInfo[];
  truncated: boolean;
}

const SELECTOR =
  "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [contenteditable=''], [contenteditable=true], [tabindex]:not([tabindex='-1'])";
const SENSITIVE_AUTOCOMPLETE = /(^|\s)(cc-[a-z-]+|one-time-code|new-password|current-password)(\s|$)/;
const SENSITIVE_NAME = /otp|cvv|cvc|card.?number|passcode|security.?code/i;

export const normalise = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();

export function roleOf(el: Element): string {
  const explicit = el.getAttribute("role");
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === "a") return "link";
  if (tag === "button" || tag === "summary") return "button";
  if (tag === "select") return "combobox";
  if (tag === "textarea") return "textbox";
  if (tag === "input") {
    const t = (el.getAttribute("type") ?? "text").toLowerCase();
    if (t === "checkbox" || t === "radio") return t;
    if (t === "submit" || t === "button" || t === "reset" || t === "image") return "button";
    if (t === "range") return "slider";
    return "textbox";
  }
  if (el.hasAttribute("contenteditable")) return "textbox";
  return "generic";
}

export function nameOf(el: Element): string {
  const aria = normalise(el.getAttribute("aria-label"));
  if (aria) return aria;
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const text = by
      .split(/\s+/)
      .map((id) => normalise(el.ownerDocument.getElementById(id)?.textContent))
      .filter(Boolean)
      .join(" ");
    if (text) return text;
  }
  const id = el.getAttribute("id");
  if (id) {
    for (const label of Array.from(el.ownerDocument.querySelectorAll("label")))
      if (label.getAttribute("for") === id) {
        const t = normalise(label.textContent);
        if (t) return t;
      }
  }
  const wrap = el.closest("label");
  if (wrap && wrap !== el) {
    const t = normalise(wrap.textContent);
    if (t) return t;
  }
  const alt = normalise(el.getAttribute("alt"));
  if (alt) return alt;
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") ?? "").toLowerCase();
  if (tag === "input" && (type === "submit" || type === "button" || type === "reset"))
    return normalise(el.getAttribute("value")) || type;
  const ph = normalise(el.getAttribute("placeholder"));
  if (ph) return ph;
  const title = normalise(el.getAttribute("title"));
  if (title) return title;
  return normalise(el.textContent).slice(0, 80);
}

export function isSensitive(el: Element): boolean {
  const type = (el.getAttribute("type") ?? "").toLowerCase();
  if (el.tagName.toLowerCase() === "input" && type === "password") return true;
  if (SENSITIVE_AUTOCOMPLETE.test((el.getAttribute("autocomplete") ?? "").toLowerCase())) return true;
  return SENSITIVE_NAME.test(`${el.getAttribute("name") ?? ""} ${el.getAttribute("id") ?? ""}`);
}

export const signature = (el: Element): string => `${el.tagName.toLowerCase()}|${roleOf(el)}|${nameOf(el)}`;

/** Remembers which element each id of the latest snapshot stands for. An older id is rejected, never guessed. */
export class Registry {
  generation = 0;
  private map = new Map<number, { el: Element; sig: string }>();

  reset(): number {
    this.generation++;
    this.map.clear();
    return this.generation;
  }

  set(id: number, el: Element): void {
    this.map.set(id, { el, sig: signature(el) });
  }

  lookup(id: number, generation: number): { ok: true; el: Element } | { ok: false; reason: string } {
    if (generation !== this.generation)
      return {
        ok: false,
        reason: `element ${id} is stale: the page was observed again since (use ids from the latest observation)`,
      };
    const hit = this.map.get(id);
    if (!hit) return { ok: false, reason: `no element with id ${id}` };
    if (!hit.el.isConnected)
      return { ok: false, reason: `element ${id} is stale: it was removed from the page` };
    if (signature(hit.el) !== hit.sig)
      return {
        ok: false,
        reason: `element ${id} is stale: it changed from "${hit.sig}" to "${signature(hit.el)}"`,
      };
    return { ok: true, el: hit.el };
  }
}

function hidden(el: Element): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return true;
  const win = el.ownerDocument.defaultView;
  const st = win?.getComputedStyle(el);
  return !!st && (st.display === "none" || st.visibility === "hidden");
}

/** Interactive elements in the document, shadow roots and same-origin frames included. */
export function collect(root: Document | ShadowRoot | Element, out: Element[] = [], cap = 400): Element[] {
  const all = Array.from(root.querySelectorAll("*"));
  for (const el of all) {
    if (out.length >= cap) break;
    if (el.matches(SELECTOR) && !hidden(el)) out.push(el);
    const shadow = (el as HTMLElement).shadowRoot;
    if (shadow) collect(shadow, out, cap);
    if (el.tagName === "IFRAME") {
      try {
        const doc = (el as HTMLIFrameElement).contentDocument;
        if (doc) collect(doc, out, cap);
      } catch {
        // cross-origin frame: not reachable
      }
    }
  }
  return out;
}

export function infoOf(el: Element, id: number): ElementInfo {
  const win = el.ownerDocument.defaultView;
  const r = el.getBoundingClientRect();
  const sx = win?.scrollX ?? 0;
  const sy = win?.scrollY ?? 0;
  const vh = win?.innerHeight ?? 0;
  const input = el as HTMLInputElement;
  const sensitive = isSensitive(el);
  const tag = el.tagName.toLowerCase();
  return {
    id,
    tag,
    role: roleOf(el),
    name: nameOf(el),
    type: tag === "input" ? (el.getAttribute("type") ?? "text").toLowerCase() : undefined,
    value: sensitive
      ? undefined
      : "value" in input && typeof input.value === "string" && input.value !== ""
        ? input.value.slice(0, 80)
        : undefined,
    checked:
      tag === "input" && ["checkbox", "radio"].includes((el.getAttribute("type") ?? "").toLowerCase())
        ? input.checked
        : undefined,
    disabled: (el as HTMLButtonElement).disabled === true,
    sensitive,
    rect: {
      x: Math.round(r.left + sx),
      y: Math.round(r.top + sy),
      w: Math.round(r.width),
      h: Math.round(r.height),
    },
    inViewport: r.bottom > 0 && r.top < vh && r.right > 0,
  };
}

export function takeSnapshot(doc: Document, reg: Registry, cap = 400): Snapshot {
  const generation = reg.reset();
  const els = collect(doc, [], cap + 1);
  const truncated = els.length > cap;
  const elements = els.slice(0, cap).map((el, i) => {
    reg.set(i + 1, el);
    return infoOf(el, i + 1);
  });
  return { generation, url: doc.location?.href ?? "", title: doc.title, elements, truncated };
}

/** One line per element for the model: `[3] button "Save" (off-screen, y=1840)`. */
export function describe(s: Snapshot): string {
  return s.elements
    .map(
      (e) =>
        `[${e.id}] ${e.role} "${e.name}"${e.type && e.type !== "text" ? ` type=${e.type}` : ""}${e.value !== undefined ? ` value="${e.value}"` : ""}${e.checked !== undefined ? (e.checked ? " checked" : " unchecked") : ""}${e.disabled ? " disabled" : ""}${e.sensitive ? " SENSITIVE" : ""}${e.inViewport ? "" : ` (off-screen, y=${e.rect.y})`}`,
    )
    .join("\n");
}
