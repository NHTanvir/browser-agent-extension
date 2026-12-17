export interface Provider {
  kind: "openai" | "anthropic";
  baseUrl: string;
  apiKey: string;
  model: string;
  headers?: Record<string, string>;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

export interface Reply {
  text: string;
  toolCalls: ToolCall[];
}

export type Llm = (messages: ChatMessage[], tools: ToolDef[], signal?: AbortSignal) => Promise<Reply>;

export interface Request {
  url: string;
  init: { method: "POST"; headers: Record<string, string>; body: string };
}

const trimSlash = (s: string): string => s.replace(/\/+$/, "");

function openaiMessages(messages: ChatMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length)
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.arguments) },
        })),
      };
    return { role: m.role, content: m.content };
  });
}

function anthropicMessages(messages: ChatMessage[]): { system: string; messages: unknown[] } {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const out: { role: "user" | "assistant"; content: unknown[] }[] = [];
  const push = (role: "user" | "assistant", block: unknown): void => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(block);
    else out.push({ role, content: [block] });
  };
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "tool")
      push("user", { type: "tool_result", tool_use_id: m.toolCallId, content: m.content });
    else if (m.role === "user") push("user", { type: "text", text: m.content });
    else {
      if (m.content) push("assistant", { type: "text", text: m.content });
      for (const c of m.toolCalls ?? [])
        push("assistant", { type: "tool_use", id: c.id, name: c.name, input: c.arguments });
    }
  }
  return { system, messages: out };
}

/** The HTTP request for a provider: custom base URL and headers for OpenAI-compatible servers, tool_use for Anthropic. */
export function buildRequest(
  p: Provider,
  messages: ChatMessage[],
  tools: ToolDef[],
  stream = false,
): Request {
  if (p.kind === "anthropic") {
    const a = anthropicMessages(messages);
    return {
      url: `${trimSlash(p.baseUrl || "https://api.anthropic.com")}/v1/messages`,
      init: {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": p.apiKey,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
          ...p.headers,
        },
        body: JSON.stringify({
          model: p.model,
          max_tokens: 4096,
          system: a.system,
          messages: a.messages,
          tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
          stream,
        }),
      },
    };
  }
  return {
    url: `${trimSlash(p.baseUrl || "https://api.openai.com/v1")}/chat/completions`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}),
        ...p.headers,
      },
      body: JSON.stringify({
        model: p.model,
        messages: openaiMessages(messages),
        tools: tools.map((t) => ({ type: "function", function: t })),
        stream,
      }),
    },
  };
}

type Obj = Record<string, unknown>;

export function parseOpenAI(json: Obj): Reply {
  const msg = (((json.choices as Obj[] | undefined)?.[0] ?? {}) as Obj).message as Obj | undefined;
  const calls = ((msg?.tool_calls as Obj[] | undefined) ?? []).map((c) => {
    const fn = c.function as Obj;
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(String(fn.arguments ?? "{}"));
    } catch {
      args = { _raw: fn.arguments };
    }
    return { id: String(c.id), name: String(fn.name), arguments: args };
  });
  return { text: typeof msg?.content === "string" ? msg.content : "", toolCalls: calls };
}

export function parseAnthropic(json: Obj): Reply {
  const blocks = (json.content as Obj[] | undefined) ?? [];
  return {
    text: blocks
      .filter((b) => b.type === "text")
      .map((b) => String(b.text))
      .join(""),
    toolCalls: blocks
      .filter((b) => b.type === "tool_use")
      .map((b) => ({
        id: String(b.id),
        name: String(b.name),
        arguments: (b.input as Record<string, unknown>) ?? {},
      })),
  };
}

function sseEvents(text: string): Obj[] {
  const out: Obj[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const d = line.slice(5).trim();
    if (!d || d === "[DONE]") continue;
    try {
      out.push(JSON.parse(d) as Obj);
    } catch {
      // a half line is ignored
    }
  }
  return out;
}

export function parseAnthropicStream(text: string): Reply {
  let out = "";
  const calls = new Map<number, { id: string; name: string; json: string }>();
  for (const ev of sseEvents(text)) {
    const index = Number(ev.index ?? 0);
    if (ev.type === "content_block_start" && (ev.content_block as Obj).type === "tool_use")
      calls.set(index, {
        id: String((ev.content_block as Obj).id),
        name: String((ev.content_block as Obj).name),
        json: "",
      });
    else if (ev.type === "content_block_delta") {
      const d = ev.delta as Obj;
      if (d.type === "text_delta") out += String(d.text);
      else if (d.type === "input_json_delta") {
        const c = calls.get(index);
        if (c) c.json += String(d.partial_json);
      }
    }
  }
  return {
    text: out,
    toolCalls: [...calls.values()].map((c) => ({
      id: c.id,
      name: c.name,
      arguments: c.json ? (JSON.parse(c.json) as Record<string, unknown>) : {},
    })),
  };
}

export function parseOpenAIStream(text: string): Reply {
  let out = "";
  const calls = new Map<number, { id: string; name: string; args: string }>();
  for (const ev of sseEvents(text)) {
    const delta = ((((ev.choices as Obj[] | undefined) ?? [])[0] ?? {}) as Obj).delta as Obj | undefined;
    if (!delta) continue;
    if (typeof delta.content === "string") out += delta.content;
    for (const c of (delta.tool_calls as Obj[] | undefined) ?? []) {
      const i = Number(c.index ?? 0);
      const cur = calls.get(i) ?? { id: "", name: "", args: "" };
      if (c.id) cur.id = String(c.id);
      const fn = (c.function ?? {}) as Obj;
      if (fn.name) cur.name = String(fn.name);
      if (fn.arguments) cur.args += String(fn.arguments);
      calls.set(i, cur);
    }
  }
  return {
    text: out,
    toolCalls: [...calls.values()].map((c) => ({
      id: c.id,
      name: c.name,
      arguments: c.args ? (JSON.parse(c.args) as Record<string, unknown>) : {},
    })),
  };
}

export interface CompleteOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  stream?: boolean;
  onText?: (chunk: string) => void;
}

export async function complete(
  p: Provider,
  messages: ChatMessage[],
  tools: ToolDef[],
  o: CompleteOptions = {},
): Promise<Reply> {
  const req = buildRequest(p, messages, tools, o.stream === true);
  const res = await (o.fetchImpl ?? fetch)(req.url, { ...req.init, signal: o.signal });
  if (!res.ok)
    throw new Error(`${p.kind} server returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  if (o.stream) {
    const text = await res.text();
    const reply = p.kind === "anthropic" ? parseAnthropicStream(text) : parseOpenAIStream(text);
    if (reply.text) o.onText?.(reply.text);
    return reply;
  }
  const json = (await res.json()) as Obj;
  return p.kind === "anthropic" ? parseAnthropic(json) : parseOpenAI(json);
}
