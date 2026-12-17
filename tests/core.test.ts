// biome-ignore-all lint/style/noNonNullAssertion: tests assert on elements they just created
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRequest, parseAnthropicStream } from "../src/core/llm.ts";
import { decide, parseRules } from "../src/core/policy.ts";
import { buildLadder, resolveLadder } from "../src/core/replay.ts";
import { Registry, takeSnapshot } from "../src/core/snapshot.ts";
import { openKey, sealKey } from "../src/keys.ts";

const page = (html: string): Document => {
  document.body.innerHTML = html;
  return document;
};

describe("snapshot", () => {
  it("lists inputs, buttons, links, off-screen elements and shadow roots", () => {
    const d = page(
      '<label for="e">Email</label><input id="e"><button>Save</button><a href="/x">Pricing</a><div id="h"></div>',
    );
    (d.getElementById("h") as HTMLElement).attachShadow({ mode: "open" }).innerHTML =
      "<button>In shadow</button>";
    const s = takeSnapshot(d, new Registry());
    expect(s.elements.map((e) => `${e.role}:${e.name}`)).toEqual([
      "textbox:Email",
      "button:Save",
      "link:Pricing",
      "button:In shadow",
    ]);
  });

  it("rejects a stale id after the DOM changes", () => {
    const d = page("<button>Go</button>");
    const reg = new Registry();
    const s = takeSnapshot(d, reg);
    expect(reg.lookup(1, s.generation).ok).toBe(true);
    d.querySelector("button")?.remove();
    expect(reg.lookup(1, s.generation).ok).toBe(false);
    takeSnapshot(d, reg);
    expect(reg.lookup(1, s.generation).ok).toBe(false);
  });
});

describe("policy", () => {
  const el = (name: string, extra = {}) => ({
    id: 1,
    tag: "button",
    role: "button",
    name,
    disabled: false,
    sensitive: false,
    rect: { x: 0, y: 0, w: 1, h: 1 },
    inViewport: true,
    ...extra,
  });
  it("hands password fields to the user, confirms risky clicks in ask mode, blocks sites", () => {
    const ask = { mode: "ask" as const, rules: parseRules("evil.com=block\n*.bank.test=ask") };
    expect(
      decide(ask, "https://a.test", { type: "type", target: el("Password", { sensitive: true }) }).kind,
    ).toBe("handoff");
    expect(decide(ask, "https://a.test", { type: "click", target: el("Delete account") }).kind).toBe(
      "confirm",
    );
    expect(
      decide({ mode: "auto", rules: {} }, "https://a.test", { type: "click", target: el("Delete account") })
        .kind,
    ).toBe("allow");
    expect(decide(ask, "https://evil.com/x", { type: "click", target: el("Ok") }).kind).toBe("block");
    expect(decide(ask, "https://my.bank.test", { type: "click", target: el("Ok") }).kind).toBe("confirm");
  });
});

describe("replay", () => {
  it("verifies role and name before acting", () => {
    const d = page('<button data-testid="save">Save</button>');
    const ladder = buildLadder(d.querySelector("button") as Element);
    expect(resolveLadder(d, ladder).ok).toBe(true);
    d.querySelector("button")!.textContent = "Delete";
    const r = resolveLadder(d, ladder);
    expect(r.ok).toBe(false);
  });
});

describe("llm and keys", () => {
  it("builds an OpenAI-compatible request with a custom base URL and headers", () => {
    const r = buildRequest(
      {
        kind: "openai",
        baseUrl: "http://localhost:11434/v1/",
        apiKey: "k",
        model: "m",
        headers: { "x-org": "1" },
      },
      [{ role: "user", content: "hi" }],
      [],
    );
    expect(r.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(r.init.headers).toMatchObject({ authorization: "Bearer k", "x-org": "1" });
  });
  it("parses an Anthropic tool_use stream", () => {
    const sse = [
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"click"}}',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"id\\":"}}',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"3}"}}',
    ].join("\n");
    expect(parseAnthropicStream(sse).toolCalls[0]).toEqual({ id: "t1", name: "click", arguments: { id: 3 } });
  });
  it("needs the passphrase to open a sealed key", async () => {
    const s = await sealKey("sk-secret", "pass");
    expect(JSON.stringify(s)).not.toContain("sk-secret");
    expect(await openKey(s, "pass")).toBe("sk-secret");
    await expect(openKey(s, "nope")).rejects.toThrow("wrong passphrase");
  });
});

describe("manifests", () => {
  it("never ask for debugger or all_urls", () => {
    for (const t of ["chrome", "firefox"]) {
      const text = readFileSync(`dist/${t}/manifest.json`, "utf8");
      expect(text).not.toMatch(/debugger|<all_urls>/);
    }
  });
});
