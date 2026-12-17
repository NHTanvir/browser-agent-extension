import { collect, nameOf, normalise, type Registry, roleOf } from "./snapshot.ts";

export interface Ladder {
  testid?: string;
  role: string;
  name: string;
  id?: string;
  css: string;
}

export interface Step {
  kind: "click" | "type" | "select" | "scroll" | "navigate";
  target?: Ladder;
  text?: string;
  clear?: boolean;
  value?: string;
  direction?: "up" | "down" | "top" | "bottom";
  url?: string;
}

export interface Script {
  version: 1;
  task: string;
  created: string;
  steps: Step[];
}

export function cssPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && cur.tagName !== "HTML") {
    const tag = cur.tagName.toLowerCase();
    const parent: Element | null = cur.parentElement;
    if (!parent) break;
    const same = Array.from(parent.children).filter((c) => c.tagName === cur?.tagName);
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
    cur = parent;
  }
  return parts.join(" > ");
}

/** Selectors from most to least stable: data-testid, role + name, id, CSS path. */
export function buildLadder(el: Element): Ladder {
  const testid = el.getAttribute("data-testid") ?? undefined;
  const id = el.getAttribute("id") ?? undefined;
  return {
    ...(testid ? { testid } : {}),
    role: roleOf(el),
    name: nameOf(el),
    ...(id ? { id } : {}),
    css: cssPath(el),
  };
}

export type Resolved = { ok: true; el: Element; via: string } | { ok: false; error: string };

const same = (a: string, b: string): boolean => normalise(a).toLowerCase() === normalise(b).toLowerCase();

/** Find the element, then check that its role and name are still what was recorded. A mismatch stops the replay. */
export function resolveLadder(doc: Document, ladder: Ladder, _reg?: Registry): Resolved {
  const tries: [string, () => Element | null][] = [];
  if (ladder.testid)
    tries.push([
      "data-testid",
      () => doc.querySelector(`[data-testid="${CSS.escape(ladder.testid as string)}"]`),
    ]);
  tries.push([
    "role+name",
    () => {
      const hits = collect(doc).filter((e) => roleOf(e) === ladder.role && same(nameOf(e), ladder.name));
      return hits.length === 1 ? (hits[0] as Element) : null;
    },
  ]);
  if (ladder.id) tries.push(["id", () => doc.getElementById(ladder.id as string)]);
  tries.push([
    "css",
    () => {
      try {
        return doc.querySelector(ladder.css);
      } catch {
        return null;
      }
    },
  ]);
  let lastMismatch = "";
  for (const [via, find] of tries) {
    const el = find();
    if (!el) continue;
    if (roleOf(el) === ladder.role && same(nameOf(el), ladder.name)) return { ok: true, el, via };
    lastMismatch = `found ${roleOf(el)} "${nameOf(el)}" via ${via}, expected ${ladder.role} "${ladder.name}"`;
  }
  return {
    ok: false,
    error: lastMismatch
      ? `the target changed: ${lastMismatch}`
      : `the target ${ladder.role} "${ladder.name}" was not found`,
  };
}

export function parseScript(text: string): Script {
  const raw = JSON.parse(text) as Partial<Script>;
  if (raw.version !== 1 || typeof raw.task !== "string" || !Array.isArray(raw.steps))
    throw new Error("not a replay script (expected version 1, task and steps)");
  for (const [i, s] of raw.steps.entries()) {
    if (!["click", "type", "select", "scroll", "navigate"].includes(s.kind))
      throw new Error(`step ${i + 1}: unknown kind "${s.kind}"`);
    if (["click", "type", "select"].includes(s.kind) && !s.target)
      throw new Error(`step ${i + 1}: ${s.kind} needs a target`);
    if (s.kind === "navigate" && !/^https?:\/\//.test(s.url ?? ""))
      throw new Error(`step ${i + 1}: navigate needs an http(s) url`);
  }
  return raw as Script;
}

export const exportScript = (task: string, steps: Step[], now = new Date()): string =>
  JSON.stringify({ version: 1, task, created: now.toISOString(), steps } satisfies Script, null, 2);
