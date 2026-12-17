import type { ActionResult } from "./actions.ts";
import type { ChatMessage, Llm, ToolCall, ToolDef } from "./llm.ts";
import { type Decision, decide, type Policy } from "./policy.ts";
import type { Ladder, Step } from "./replay.ts";
import { describe, type ElementInfo, type Snapshot } from "./snapshot.ts";

export type PageAction =
  | {
      kind: "click" | "type" | "select";
      id: number;
      generation: number;
      text?: string;
      value?: string;
      clear?: boolean;
    }
  | { kind: "scroll"; direction: "up" | "down" | "top" | "bottom" };

export interface Observation {
  snapshot: Snapshot;
  text: string;
}

export interface ActResult extends ActionResult {
  ladder?: Ladder;
}

export interface PageApi {
  observe(): Promise<Observation>;
  act(a: PageAction): Promise<ActResult>;
  navigate(url: string): Promise<void>;
}

export interface Hooks {
  confirm(message: string): Promise<boolean>;
  handoff(message: string): Promise<void>;
  onStep?(event: { step: number; kind: string; detail: string }): void;
}

export const TOOLS: ToolDef[] = [
  {
    name: "click",
    description: "Click an element from the latest observation.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
  },
  {
    name: "type",
    description: "Type text into an input or textarea (replaces the current value unless clear is false).",
    parameters: {
      type: "object",
      properties: { id: { type: "integer" }, text: { type: "string" }, clear: { type: "boolean" } },
      required: ["id", "text"],
    },
  },
  {
    name: "select",
    description: "Choose an option of a <select> by its value or visible text.",
    parameters: {
      type: "object",
      properties: { id: { type: "integer" }, value: { type: "string" } },
      required: ["id", "value"],
    },
  },
  {
    name: "scroll",
    description:
      "Scroll the page. Only needed for lazy-loaded content: the whole page text is already in the observation.",
    parameters: {
      type: "object",
      properties: { direction: { enum: ["up", "down", "top", "bottom"] } },
      required: ["direction"],
    },
  },
  {
    name: "navigate",
    description: "Open a URL in the current tab.",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  },
  {
    name: "done",
    description: "Finish the task and report the result to the user.",
    parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
  },
];

export const SYSTEM = `You control a web browser for the user. Each turn you get the page URL, its interactive elements as [id] role "name", and the full page text.
Use only ids from the latest observation. Do one thing at a time and check the result in the next observation.
Never guess passwords, payment details or one-time codes: those fields are handed to the user.
When the task is complete, or cannot be completed, call done with a short summary.`;

export interface RunOptions {
  task: string;
  llm: Llm;
  page: PageApi;
  policy: Policy;
  hooks: Hooks;
  maxSteps?: number;
  signal?: AbortSignal;
}

export interface RunResult {
  ok: boolean;
  summary: string;
  steps: number;
  recorded: Step[];
}

const observationText = (o: Observation): string =>
  `URL: ${o.snapshot.url}\nTitle: ${o.snapshot.title}\n\nInteractive elements:\n${describe(o.snapshot) || "(none)"}${o.snapshot.truncated ? "\n(list truncated)" : ""}\n\nPage text:\n${o.text}`;

function trimHistory(messages: ChatMessage[]): void {
  const idx = messages
    .map((m, i) => (m.role === "user" && m.content.startsWith("URL:") ? i : -1))
    .filter((i) => i >= 0);
  for (const i of idx.slice(0, -2)) (messages[i] as ChatMessage).content = "[earlier observation omitted]";
}

function needStr(c: ToolCall, key: string): string | null {
  const v = c.arguments[key];
  return typeof v === "string" ? v : null;
}

export async function runAgent(o: RunOptions): Promise<RunResult> {
  const max = o.maxSteps ?? 25;
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Task: ${o.task}` },
  ];
  const recorded: Step[] = [];
  for (let step = 1; step <= max; step++) {
    if (o.signal?.aborted) return { ok: false, summary: "stopped by the user", steps: step - 1, recorded };
    const obs = await o.page.observe();
    messages.push({ role: "user", content: observationText(obs) });
    trimHistory(messages);
    const reply = await o.llm(messages, TOOLS, o.signal);
    messages.push({ role: "assistant", content: reply.text, toolCalls: reply.toolCalls });
    if (reply.toolCalls.length === 0) {
      messages.push({ role: "user", content: "Call a tool, or call done if the task is finished." });
      continue;
    }
    for (const call of reply.toolCalls) {
      if (call.name === "done")
        return { ok: true, summary: String(call.arguments.summary ?? reply.text), steps: step, recorded };
      const result = await execute(call, obs, o, recorded, step);
      messages.push({ role: "tool", toolCallId: call.id, content: result });
    }
  }
  return { ok: false, summary: `stopped after ${max} steps without finishing`, steps: max, recorded };
}

async function execute(
  call: ToolCall,
  obs: Observation,
  o: RunOptions,
  recorded: Step[],
  step: number,
): Promise<string> {
  const say = (detail: string): void => o.hooks.onStep?.({ step, kind: call.name, detail });
  if (call.name === "navigate") {
    const url = needStr(call, "url");
    if (!url || !/^https?:\/\//.test(url)) return "error: navigate needs an http(s) url";
    const d = decide(o.policy, obs.snapshot.url, { type: "navigate", url });
    const blocked = await gate(d, o, `Open ${url}?`);
    if (blocked) return blocked;
    await o.page.navigate(url);
    recorded.push({ kind: "navigate", url });
    say(`navigate ${url}`);
    return `navigated to ${url}`;
  }
  if (call.name === "scroll") {
    const direction = call.arguments.direction as "up" | "down" | "top" | "bottom";
    const r = await o.page.act({ kind: "scroll", direction });
    recorded.push({ kind: "scroll", direction });
    say(`scroll ${direction}`);
    return r.message;
  }
  if (call.name !== "click" && call.name !== "type" && call.name !== "select")
    return `error: unknown tool ${call.name}`;
  const id = Number(call.arguments.id);
  const el: ElementInfo | undefined = obs.snapshot.elements.find((e) => e.id === id);
  if (!el) return `error: no element with id ${id}; use an id from the latest observation`;
  const text = needStr(call, "text") ?? undefined;
  const value = needStr(call, "value") ?? undefined;
  const d = decide(o.policy, obs.snapshot.url, { type: call.name, target: el, text });
  const blocked = await gate(d, o, `${call.name} ${el.role} "${el.name}"${text ? ` with "${text}"` : ""}?`);
  if (blocked) return blocked;
  const r = await o.page.act({
    kind: call.name,
    id,
    generation: obs.snapshot.generation,
    text,
    value,
    clear: call.arguments.clear !== false,
  });
  say(`${call.name} [${id}] ${el.role} "${el.name}": ${r.message}`);
  if (!r.ok) return `error: ${r.message}`;
  if (r.ladder)
    recorded.push({
      kind: call.name,
      target: r.ladder,
      ...(text !== undefined ? { text, clear: call.arguments.clear !== false } : {}),
      ...(value !== undefined ? { value } : {}),
    });
  return r.message;
}

/** null = go ahead; otherwise the text to tell the model. */
async function gate(d: Decision, o: RunOptions, question: string): Promise<string | null> {
  if (d.kind === "allow") return null;
  if (d.kind === "block") return `refused: ${d.reason}`;
  if (d.kind === "handoff") {
    await o.hooks.handoff(d.reason);
    return `handed to the user: ${d.reason}. They have completed it; observe the page again.`;
  }
  return (await o.hooks.confirm(`${question} (${d.reason})`)) ? null : "the user declined this action";
}
