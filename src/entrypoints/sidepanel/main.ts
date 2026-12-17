import type { Step } from "../../core/replay.ts";
import { exportScript } from "../../core/replay.ts";
import { ext, loadSettings } from "../../ext.ts";
import { needsPassphrase } from "../../keys.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
let port: chrome.runtime.Port | null = null;
let lastTask = "";
let lastSteps: Step[] = [];
let asking: { id: number; kind: "confirm" | "handoff" } | null = null;

const log = (text: string, cls = ""): void => {
  const d = document.createElement("div");
  d.textContent = text;
  d.className = cls;
  $("log").prepend(d);
};

async function activeTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("no active tab");
  return tab;
}

/** Called from a click, so the browser can show its own permission prompt for the site. */
async function grantSite(tab: chrome.tabs.Tab): Promise<void> {
  let origins = ["https://*/*", "http://localhost/*"];
  try {
    if (tab.url) origins = [`${new URL(tab.url).origin}/*`];
  } catch {
    // keep the broad optional grants the user is asked about
  }
  if (!(await ext.permissions.contains({ origins }))) await ext.permissions.request({ origins });
}

function connect(): chrome.runtime.Port {
  const p = ext.runtime.connect({ name: "agent" });
  p.onMessage.addListener(
    (m: {
      type: string;
      id?: number;
      message?: string;
      step?: number;
      kind?: string;
      detail?: string;
      ok?: boolean;
      summary?: string;
      recorded?: Step[];
    }) => {
      if (m.type === "step") log(`${m.step}. ${m.detail}`);
      else if (m.type === "confirm" || m.type === "handoff") {
        asking = { id: m.id as number, kind: m.type };
        $("askText").textContent = m.message ?? "";
        $("ask").hidden = false;
        $("yes").hidden = $("no").hidden = m.type === "handoff";
        $("handed").hidden = m.type === "confirm";
      } else if (m.type === "done") {
        log(m.summary ?? "", m.ok ? "good" : "bad");
        lastSteps = m.recorded ?? [];
        ($("run") as HTMLButtonElement).disabled = false;
        ($("stop") as HTMLButtonElement).disabled = true;
        ($("save") as HTMLButtonElement).disabled = lastSteps.length === 0;
      }
    },
  );
  return p;
}

const answer = (ok: boolean): void => {
  if (!asking) return;
  port?.postMessage({ type: "answer", id: asking.id, ok });
  asking = null;
  $("ask").hidden = true;
};

async function start(kind: "run" | "replay", script?: string): Promise<void> {
  try {
    const tab = await activeTab();
    await grantSite(tab);
    const settings = await loadSettings();
    if (kind === "run" && needsPassphrase(settings) && !($("pass") as HTMLInputElement).value)
      return log("Enter your passphrase to unlock the API key.", "bad");
    port = connect();
    ($("run") as HTMLButtonElement).disabled = true;
    ($("stop") as HTMLButtonElement).disabled = false;
    lastTask = ($("task") as HTMLTextAreaElement).value.trim();
    if (kind === "run")
      port.postMessage({
        type: "run",
        task: lastTask,
        tabId: tab.id,
        passphrase: ($("pass") as HTMLInputElement).value,
      });
    else port.postMessage({ type: "replay", script, tabId: tab.id });
  } catch (error) {
    log((error as Error).message, "bad");
  }
}

$("run").addEventListener("click", () => {
  if (($("task") as HTMLTextAreaElement).value.trim()) void start("run");
});
$("stop").addEventListener("click", () => port?.postMessage({ type: "stop" }));
$("yes").addEventListener("click", () => answer(true));
$("no").addEventListener("click", () => answer(false));
$("handed").addEventListener("click", () => answer(true));
$("options").addEventListener("click", () => void ext.runtime.openOptionsPage());
$("replay").addEventListener("click", () => $("load").click());
$("load").addEventListener("change", async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) void start("replay", await file.text());
});
$("save").addEventListener("click", () => {
  const url = URL.createObjectURL(
    new Blob([exportScript(lastTask, lastSteps)], { type: "application/json" }),
  );
  const a = Object.assign(document.createElement("a"), { href: url, download: "browser-agent-replay.json" });
  a.click();
  URL.revokeObjectURL(url);
});
