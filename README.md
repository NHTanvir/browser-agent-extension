# browser-agent-extension: an open-source AI browser agent for Chrome and Firefox

A side-panel agent that reads the page, clicks, types and selects with your own model and API key. One codebase builds Chrome/Edge/Brave (`dist/chrome`, side panel) and Firefox (`dist/firefox`, sidebar).

```
npm ci && npm run build     # dist/chrome and dist/firefox
# Chrome: chrome://extensions -> Developer mode -> Load unpacked -> dist/chrome
# Firefox: about:debugging -> This Firefox -> Load Temporary Add-on -> dist/firefox/manifest.json
```

- **Minimal permissions.** `activeTab`, `scripting`, `storage` (and `sidePanel` on Chrome). Site access is an optional grant requested when you press Run; no `debugger`, no `<all_urls>`, no host permission by default.
- **Record once, replay free.** After a task, *Save as replay* writes a JSON script with a selector ladder per step (`data-testid`, role + name, id, CSS path). *Replay a script…* runs it without the model and checks each target's role and name first; a changed page stops the replay with the reason.
- **No scrolling to read.** The observation lists interactive elements on and off screen (with their page position, shadow roots and same-origin frames included) plus the full page text, size-capped. Element ids belong to one observation; an old id is rejected with a message, never guessed.
- **You stay in control.** Ask mode confirms submit/send/delete-like clicks; per-site rules `allow | ask | block`; password, payment-card and one-time-code fields are always handed to you.
- **No telemetry.** Nothing is sent except to the model endpoint you configure (OpenAI-compatible with custom base URL and headers, or Anthropic). API keys live in `storage.local`, optionally sealed with a passphrase (PBKDF2 200k rounds + AES-GCM).
- Zero runtime dependencies; plain TypeScript UI.

**Trade-off:** actions are DOM events from a content script (`isTrusted` is false). Sites that reject synthetic input are unsupported rather than worked around. CAPTCHAs and login walls are not bypassed.

## Limits

- Built with esbuild and a small manifest generator instead of WXT. Not loaded into Chrome or Firefox yet, and `web-ext lint` was not run; the Firefox manifest keys are unverified.
- The Chrome service worker can be stopped by the browser during a very long model call.
- No MCP client, knowledge store, local in-browser models, voice or scheduled runs.

MIT licensed.
