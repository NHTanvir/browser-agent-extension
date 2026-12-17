import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const common = {
  name: "Browser Agent",
  version: "0.1.0",
  description:
    "An open-source AI browser agent with per-site permissions, replayable scripts and no telemetry.",
  manifest_version: 3,
  action: { default_title: "Browser Agent" },
  options_ui: { page: "options.html", open_in_tab: true },
};
const targets = {
  chrome: {
    ...common,
    minimum_chrome_version: "114",
    permissions: ["activeTab", "scripting", "storage", "sidePanel"],
    optional_permissions: ["downloads", "tabs"],
    optional_host_permissions: ["https://*/*", "http://localhost/*"],
    background: { service_worker: "background.js" },
    side_panel: { default_path: "sidepanel.html" },
  },
  firefox: {
    ...common,
    permissions: ["activeTab", "scripting", "storage"],
    optional_permissions: ["downloads", "tabs"],
    optional_host_permissions: ["https://*/*", "http://localhost/*"],
    background: { scripts: ["background.js"] },
    sidebar_action: { default_panel: "sidepanel.html", default_title: "Browser Agent" },
    browser_specific_settings: {
      gecko: { id: "browser-agent-extension@nhtanvir.dev", strict_min_version: "128.0" },
    },
  },
};
const entries = {
  background: "src/entrypoints/background.ts",
  content: "src/entrypoints/content.ts",
  sidepanel: "src/entrypoints/sidepanel/main.ts",
  options: "src/entrypoints/options/main.ts",
};

for (const [target, manifest] of Object.entries(targets)) {
  const out = `dist/${target}`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const [name, entry] of Object.entries(entries))
    await build({
      entryPoints: [entry],
      outfile: `${out}/${name}.js`,
      bundle: true,
      platform: "browser",
      format: "iife",
      target: "es2022",
      legalComments: "none",
      minify: true,
    });
  copyFileSync("src/entrypoints/sidepanel/index.html", `${out}/sidepanel.html`);
  copyFileSync("src/entrypoints/options/index.html", `${out}/options.html`);
  writeFileSync(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
}
