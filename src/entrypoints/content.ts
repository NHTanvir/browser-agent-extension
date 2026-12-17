import * as actions from "../core/actions.ts";
import type { PageAction } from "../core/loop.ts";
import { pageText } from "../core/pagetext.ts";
import { buildLadder, resolveLadder, type Step } from "../core/replay.ts";
import { Registry, takeSnapshot } from "../core/snapshot.ts";
import { ext } from "../ext.ts";

type Msg =
  | { type: "observe" }
  | { type: "act"; action: PageAction }
  | { type: "replay-step"; step: Step }
  | { type: "location" };
const g = globalThis as unknown as { __baeInstalled?: boolean };

const reg = new Registry();

function act(a: PageAction): { ok: boolean; message: string; ladder?: ReturnType<typeof buildLadder> } {
  if (a.kind === "scroll") return actions.scroll(window, a.direction);
  const found = reg.lookup(a.id, a.generation);
  if (!found.ok) return { ok: false, message: found.reason };
  const ladder = buildLadder(found.el);
  const r =
    a.kind === "click"
      ? actions.click(found.el)
      : a.kind === "type"
        ? actions.type(found.el, a.text ?? "", a.clear !== false)
        : actions.select(found.el, a.value ?? "");
  return { ...r, ladder };
}

function replayStep(s: Step): { ok: boolean; message: string } {
  if (s.kind === "scroll") return actions.scroll(window, s.direction ?? "down");
  if (!s.target) return { ok: false, message: "the step has no target" };
  const r = resolveLadder(document, s.target);
  if (!r.ok) return { ok: false, message: r.error };
  if (s.kind === "click") return actions.click(r.el);
  if (s.kind === "type") return actions.type(r.el, s.text ?? "", s.clear !== false);
  return actions.select(r.el, s.value ?? "");
}

if (!g.__baeInstalled) {
  g.__baeInstalled = true;
  ext.runtime.onMessage.addListener((raw: unknown, _sender: unknown, send: (r: unknown) => void) => {
    const msg = raw as Msg;
    if (msg.type === "observe")
      send({ snapshot: takeSnapshot(document, reg), text: pageText(document).text });
    else if (msg.type === "act") send(act(msg.action));
    else if (msg.type === "replay-step") send(replayStep(msg.step));
    else if (msg.type === "location") send(location.href);
    return false;
  });
}
