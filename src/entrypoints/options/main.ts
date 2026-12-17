import { loadSettings, saveSettings } from "../../ext.ts";
import { plainKey, type Settings, sealKey } from "../../keys.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const val = (id: string): string => ($(id) as HTMLInputElement).value;
const set = (id: string, v: string): void => {
  ($(id) as HTMLInputElement).value = v;
};

async function show(): Promise<void> {
  const s = await loadSettings();
  set("kind", s.kind);
  set("baseUrl", s.baseUrl);
  set("model", s.model);
  set("headers", Object.keys(s.headers).length ? JSON.stringify(s.headers) : "");
  set("mode", s.mode);
  set("rules", s.rules);
  set("apiKey", typeof s.apiKey === "string" ? s.apiKey : "");
  if (typeof s.apiKey !== "string")
    $("status").textContent = "The key is locked; enter a new key to replace it.";
}

$("save").addEventListener("click", async () => {
  try {
    const prev = await loadSettings();
    let headers: Record<string, string> = {};
    if (val("headers").trim()) headers = JSON.parse(val("headers"));
    let apiKey: Settings["apiKey"] = val("apiKey") ? val("apiKey") : prev.apiKey;
    if (val("pass") && typeof apiKey === "string") apiKey = await sealKey(apiKey, val("pass"));
    else if (val("pass") && typeof apiKey !== "string")
      apiKey = await sealKey(await plainKey(prev, val("pass")), val("pass"));
    await saveSettings({
      kind: val("kind") as Settings["kind"],
      baseUrl: val("baseUrl").trim(),
      model: val("model").trim(),
      headers,
      apiKey,
      mode: val("mode") as Settings["mode"],
      rules: val("rules"),
    });
    set("apiKey", "");
    set("pass", "");
    $("status").textContent = "Saved.";
  } catch (error) {
    $("status").textContent = `Not saved: ${(error as Error).message}`;
  }
});
void show();
