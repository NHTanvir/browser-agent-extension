export interface ActionResult {
  ok: boolean;
  message: string;
}

const ok = (message: string): ActionResult => ({ ok: true, message });
const fail = (message: string): ActionResult => ({ ok: false, message });

function fire(el: Element, type: string, init: EventInit = {}): void {
  el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...init }));
}

export function click(el: Element): ActionResult {
  const h = el as HTMLElement;
  if ((h as HTMLButtonElement).disabled) return fail("the element is disabled");
  h.scrollIntoView?.({ block: "center" });
  h.focus?.();
  const win = el.ownerDocument.defaultView;
  const MouseEv = win?.MouseEvent ?? MouseEvent;
  for (const t of ["mousedown", "mouseup"])
    el.dispatchEvent(new MouseEv(t, { bubbles: true, cancelable: true }));
  h.click();
  return ok("clicked");
}

/** Sets the value through the prototype's native setter, so frameworks that track `value` see the change. */
export function type(el: Element, text: string, clear = true): ActionResult {
  const h = el as HTMLInputElement;
  if (h.disabled) return fail("the element is disabled");
  h.focus?.();
  if (el.hasAttribute("contenteditable")) {
    el.textContent = (clear ? "" : (el.textContent ?? "")) + text;
    fire(el, "input");
    return ok(`typed ${text.length} characters`);
  }
  if (!("value" in h)) return fail("the element does not take text");
  const proto =
    el.tagName === "TEXTAREA"
      ? el.ownerDocument.defaultView?.HTMLTextAreaElement.prototype
      : el.ownerDocument.defaultView?.HTMLInputElement.prototype;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
  const next = (clear ? "" : h.value) + text;
  if (setter) setter.call(h, next);
  else h.value = next;
  fire(el, "input");
  fire(el, "change");
  return ok(`typed ${text.length} characters`);
}

export function select(el: Element, value: string): ActionResult {
  if (el.tagName !== "SELECT") return fail("the element is not a <select>");
  const s = el as HTMLSelectElement;
  const opt = Array.from(s.options).find(
    (o) => o.value === value || (o.textContent ?? "").trim().toLowerCase() === value.trim().toLowerCase(),
  );
  if (!opt)
    return fail(
      `no option "${value}"; options: ${Array.from(s.options)
        .map((o) => (o.textContent ?? "").trim())
        .join(", ")}`,
    );
  s.value = opt.value;
  fire(el, "input");
  fire(el, "change");
  return ok(`selected ${(opt.textContent ?? "").trim()}`);
}

export function scroll(win: Window, direction: "up" | "down" | "top" | "bottom"): ActionResult {
  if (direction === "top") win.scrollTo(0, 0);
  else if (direction === "bottom") win.scrollTo(0, win.document.documentElement.scrollHeight);
  else win.scrollBy(0, (direction === "down" ? 1 : -1) * Math.round(win.innerHeight * 0.8));
  return ok(`scrolled ${direction}`);
}

export function extractTable(el: Element): ActionResult {
  const table = el.closest("table") ?? el.querySelector("table");
  if (!table) return fail("no table here");
  return ok(
    Array.from(table.querySelectorAll("tr"))
      .map((r) =>
        Array.from(r.children)
          .map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim())
          .join(" | "),
      )
      .join("\n"),
  );
}
