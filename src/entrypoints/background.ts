import type { Llm, Provider } from "../core/llm.ts";
import { complete } from "../core/llm.ts";
import type { ActResult, Observation, PageAction, PageApi } from "../core/loop.ts";
import { runAgent } from "../core/loop.ts";
import { parseRules } from "../core/policy.ts";
import { parseScript, type Script } from "../core/replay.ts";
import { ext, loadSettings } from "../ext.ts";
import { plainKey } from "../keys.ts";

type In =
  | { type: "run"; task: string; tabId: number; passphrase?: string }
  | { type: "replay"; script: string; tabId: number }
  | { type: "stop" }
  | { type: "answer"; id: number; ok: boolean };

ext.runtime.onInstalled.addListener(() => {
  (
    ext as unknown as {
      sidePanel?: { setPanelBehavior(o: { openPanelOnActionClick: boolean }): Promise<void> };
    }
  ).sidePanel?.setPanelBehavior({ openPanelOnActionClick: true });
});
(ext.action as unknown as { onClicked: chrome.events.Event<() => void> }).onClicked.addListener(() => {
  (
    globalThis as unknown as { browser?: { sidebarAction?: { open(): Promise<void> } } }
  ).browser?.sidebarAction?.open();
});

async function inject(tabId: number): Promise<void> {
  await ext.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
}

async function send<T>(tabId: number, msg: unknown): Promise<T> {
  try {
    return (await ext.tabs.sendMessage(tabId, msg)) as T;
  } catch {
    await inject(tabId);
    return (await ext.tabs.sendMessage(tabId, msg)) as T;
  }
}

function waitForLoad(tabId: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      ext.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id: number, info: { status?: string }): void => {
      if (id === tabId && info.status === "complete") done();
    };
    ext.tabs.onUpdated.addListener(listener);
    setTimeout(done, 15000);
  });
}

function pageApi(tabId: number): PageApi {
  return {
    observe: () => send<Observation>(tabId, { type: "observe" }),
    act: (a: PageAction) => send<ActResult>(tabId, { type: "act", action: a }),
    navigate: async (url: string) => {
      const loaded = waitForLoad(tabId);
      await ext.tabs.update(tabId, { url });
      await loaded;
    },
  };
}

ext.runtime.onConnect.addListener((port) => {
  let abort: AbortController | null = null;
  let nextId = 1;
  const waiting = new Map<number, (ok: boolean) => void>();
  const post = (m: unknown): void => {
    try {
      port.postMessage(m);
    } catch {
      // the panel was closed
    }
  };
  const ask = (type: "confirm" | "handoff", message: string): Promise<boolean> =>
    new Promise((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      post({ type, id, message });
    });
  port.onDisconnect.addListener(() => abort?.abort());
  port.onMessage.addListener(async (raw: In) => {
    if (raw.type === "stop") return void abort?.abort();
    if (raw.type === "answer") return void waiting.get(raw.id)?.(raw.ok);
    abort = new AbortController();
    try {
      const settings = await loadSettings();
      const policy = { mode: settings.mode, rules: parseRules(settings.rules) };
      const hooks = {
        confirm: (m: string) => ask("confirm", m),
        handoff: async (m: string) => void (await ask("handoff", m)),
        onStep: (e: unknown) => post({ type: "step", ...(e as object) }),
      };
      const page = pageApi(raw.tabId);
      if (raw.type === "replay") {
        const script: Script = parseScript(raw.script);
        for (const [i, s] of script.steps.entries()) {
          if (abort.signal.aborted)
            return void post({ type: "done", ok: false, summary: "stopped by the user" });
          if (s.kind === "navigate") await page.navigate(s.url ?? "");
          else {
            const r = await send<{ ok: boolean; message: string }>(raw.tabId, {
              type: "replay-step",
              step: s,
            });
            post({ type: "step", step: i + 1, kind: s.kind, detail: r.message });
            if (!r.ok)
              return void post({
                type: "done",
                ok: false,
                summary: `replay stopped at step ${i + 1}: ${r.message}`,
              });
          }
        }
        return void post({
          type: "done",
          ok: true,
          summary: `replayed ${script.steps.length} steps without the model`,
          recorded: [],
        });
      }
      const provider: Provider = {
        kind: settings.kind,
        baseUrl: settings.baseUrl,
        model: settings.model,
        headers: settings.headers,
        apiKey: await plainKey(settings, raw.passphrase),
      };
      const llm: Llm = (messages, tools, signal) => complete(provider, messages, tools, { signal });
      const result = await runAgent({ task: raw.task, llm, page, policy, hooks, signal: abort.signal });
      post({ type: "done", ...result });
    } catch (error) {
      post({ type: "done", ok: false, summary: (error as Error).message, recorded: [] });
    }
  });
});
