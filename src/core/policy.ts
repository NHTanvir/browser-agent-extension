import type { ElementInfo } from "./snapshot.ts";

export type Mode = "ask" | "auto";
export type SiteRule = "allow" | "ask" | "block";

export interface Policy {
  mode: Mode;
  /** host or *.host -> rule */
  rules: Record<string, SiteRule>;
}

export type Decision =
  | { kind: "allow" }
  | { kind: "confirm"; reason: string }
  | { kind: "handoff"; reason: string }
  | { kind: "block"; reason: string };

export interface ActionRequest {
  type: "click" | "type" | "select" | "scroll" | "navigate";
  target?: ElementInfo;
  text?: string;
  url?: string;
}

const RISKY =
  /\b(submit|send|delete|remove|buy|pay|purchase|order|checkout|confirm|post|publish|transfer|sign ?out|log ?out|unsubscribe)\b/i;

export function ruleFor(policy: Policy, url: string): SiteRule | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const exact = policy.rules[host];
  if (exact) return exact;
  for (const [pattern, rule] of Object.entries(policy.rules))
    if (pattern.startsWith("*.") && (host === pattern.slice(2) || host.endsWith(pattern.slice(1))))
      return rule;
  return null;
}

/** Passwords, payment and one-time-code fields always go back to the user; risky buttons need a yes in Ask mode. */
export function decide(policy: Policy, pageUrl: string, a: ActionRequest): Decision {
  const rule = ruleFor(policy, a.type === "navigate" && a.url ? a.url : pageUrl);
  if (rule === "block") return { kind: "block", reason: "this site is blocked in your site rules" };
  if (a.target?.sensitive && (a.type === "type" || a.type === "click" || a.type === "select"))
    return {
      kind: "handoff",
      reason: `"${a.target.name}" is a password, payment or one-time-code field: please fill it in yourself`,
    };
  const risky =
    a.target !== undefined && a.type === "click" && (a.target.type === "submit" || RISKY.test(a.target.name));
  if (rule === "ask" && a.type !== "scroll")
    return { kind: "confirm", reason: `site rule: ask before acting on this site` };
  if (rule === "allow") return { kind: "allow" };
  if (policy.mode === "ask" && risky)
    return { kind: "confirm", reason: `"${a.target?.name}" may submit, send or delete something` };
  return { kind: "allow" };
}

export function parseRules(text: string): Record<string, SiteRule> {
  const out: Record<string, SiteRule> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([*A-Za-z0-9.-]+)\s*[=:]\s*(allow|ask|block)\s*$/i.exec(line);
    if (m) out[(m[1] as string).toLowerCase()] = (m[2] as string).toLowerCase() as SiteRule;
  }
  return out;
}
