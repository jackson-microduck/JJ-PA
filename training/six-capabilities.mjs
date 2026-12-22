/** Focused training for the six JJ-PA speed/accuracy capabilities. */

import { parseComputerCommands, validateCommand } from "../src/helper.js";
import { parseMessagesCommands, detectGuardedRequest } from "../src/mac-commands.js";
import { isVisionTrigger } from "../src/transcript.js";
import { MacReplica } from "./mac-replica.js";
import { parseTinkercadRequest, buildAndVerifyDesign } from "../src/tinkercad.js";
import { createVision } from "../src/vision.js";

export async function runSixCapabilityTraining() {
  const results = [];
  const check = (name, cond, msg) => results.push({ name, ok: Boolean(cond), error: cond ? null : (msg || "failed") });

  // 1. Camera vision triggers
  for (const t of ["Hey JJ, look at this", "what am I holding", "look through my camera", "check my camera"]) {
    check("vision trigger: " + t, isVisionTrigger(t), t);
  }
  const vision = createVision({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "A green circuit board." } }] }),
    }),
  });
  const described = await vision.describe("What do you see?", "data:image/jpeg;base64,/9j/AAAA", { voice: true });
  check("vision describe returns text", described.ok && /circuit board/i.test(described.reply), described.reply);

  // 2. Chrome tabs
  check("close this tab", parseComputerCommands("close this tab")[0]?.args?.op === "close");
  check("next tab", parseComputerCommands("next tab")[0]?.args?.op === "next");
  check("previous tab", parseComputerCommands("previous tab")[0]?.args?.op === "prev");
  check("switch to YouTube tab", parseComputerCommands("switch to the YouTube tab")[0]?.args?.query === "YouTube");
  check("open YouTube in a new tab", parseComputerCommands("open YouTube in a new tab")[0]?.args?.mode === "tab");
  check("close youtube still close_url", parseComputerCommands("close youtube")[0]?.action === "close_url");

  const mac = new MacReplica();
  mac.execute(validateCommand({ action: "open_url", args: { url: "https://www.youtube.com/", mode: "tab", browser: "chrome" } }));
  mac.execute(validateCommand({ action: "chrome_tab", args: { op: "switch", query: "youtube" } }));
  check("replica switched to youtube tab", mac.chrome.windows[0].tabs.some((t) => t.active && /youtube/.test(t.url)));
  mac.execute(validateCommand({ action: "chrome_tab", args: { op: "close" } }));
  check("replica closed youtube tab", !mac.chrome.windows[0].tabs.some((t) => /youtube/.test(t.url)));
  check("JJ tab intact after close", mac.jjTabIntact());

  // 3. Tinkercad
  const clip = buildAndVerifyDesign(parseTinkercadRequest("design a cable clip"));
  check("tinkercad cable clip", clip.maxErrorMm <= 0.05 && clip.stlCheck.valid, "err=" + clip.maxErrorMm);

  // 4. Bambu / Waffles
  check("open stl in bambu", parseComputerCommands("open the latest STL in Bambu Studio")[0]?.action === "bambu");
  check("slice", parseComputerCommands("slice it in Bambu Studio")[0]?.args?.op === "slice");
  check("print on Waffles", parseComputerCommands("start a print on Waffles")[0]?.args?.op === "print");
  check("print requires confirm", validateCommand({ action: "bambu", args: { op: "print" } }) === null);
  mac.execute(validateCommand({ action: "bambu", args: { op: "open_file", file: "jj_box_40x40x20mm.stl" } }));
  mac.execute(validateCommand({ action: "bambu", args: { op: "slice" } }));
  mac.execute(validateCommand({ action: "bambu", args: { op: "print", confirm: true } }));
  check("replica print started on Waffles", mac.bambu.printing === true && mac.bambu.printer === "Waffles");

  // 5. Screen roaming
  check("switch to Chrome", parseComputerCommands("switch to Chrome")[0]?.args?.app === "Google Chrome");
  check("scroll down", parseComputerCommands("scroll down")[0]?.args?.direction === "down");
  check("click Allow", parseComputerCommands("click Allow")[0]?.args?.target === "Allow");
  check("go to YouTube is not a screen switch", parseComputerCommands("go to YouTube")[0]?.action === "open_url");
  mac.execute(validateCommand({ action: "screen", args: { op: "switch", app: "Messages" } }));
  check("replica switched to Messages", mac.frontmostApp === "Messages");
  mac.execute(validateCommand({ action: "screen", args: { op: "scroll", direction: "down", amount: 3 } }));
  check("replica scrolled", mac.scroll.y > 0);

  // 6. iMessage
  const draft = parseMessagesCommands("draft a text to Mom saying I'm home");
  check("draft a text to Mom saying drafts", draft?.[0]?.args?.op === "draft" && draft[0].args.to === "Mom" && draft[0].args.body === "I'm home");
  check("vague send still guarded", detectGuardedRequest("send a message to mom") === "send");
  check("click send still explicit", parseComputerCommands("click send")[0]?.args?.explicit_send === true);
  mac.execute(validateCommand({ action: "messages", args: { op: "draft", to: "Mom", body: "I'm home" } }));
  check("replica drafted Mom", mac.messagesState.currentDraft?.to === "Mom" && mac.messagesState.sentMessages.length === 0);
  mac.execute(validateCommand({ action: "messages", args: { op: "send", explicit_send: true } }));
  check("replica sent after click send", mac.messagesState.sentMessages.length === 1);

  const failed = results.filter((r) => !r.ok);
  return { total: results.length, passed: results.length - failed.length, failed };
}
