/** Wave 3 Voice Recognition Training Suite: 85 noisy/misheard transcripts, preservation guards & alternative-scoring tests. */

import fs from "node:fs";
import vm from "node:vm";
import { cleanTranscript, pickBestAlternative } from "../src/transcript.js";
import { parseComputerCommands } from "../src/helper.js";

function loadClientJJVoice() {
  const code = fs.readFileSync(new URL("../public/jjvoice.js", import.meta.url), "utf8");
  const sandbox = { window: {}, globalThis: {} };
  sandbox.self = sandbox.window;
  vm.runInNewContext(code, sandbox);
  return sandbox.window.JJVoice;
}

export function runVoiceRecognitionSuite() {
  const client = loadClientJJVoice();
  const failed = [];
  let total = 0;

  // 1. 65 noisy / misheard real-world transcripts (tested on BOTH server src/transcript.js AND client public/jjvoice.js)
  const misheard = [
    // Wake & assistant names
    ["hey jay jay open Safari", /Hey JJ open Safari/],
    ["hey j.j. check battery", /Hey JJ check battery/],
    ["hey dj turn on dark mode", /Hey JJ turn on dark mode/],
    ["hey gg volume up", /Hey JJ volume up/],
    ["hey jeje open Finder", /Hey JJ open Finder/],
    ["jay-jay what time is it", /JJ what time is it/],
    ["j. j. open Notes", /JJ open Notes/],
    ["j j open Calculator", /JJ open Calculator/],
    ["switch to Garvis", /J.A.R.V.I.S./],
    ["make Jarves sound smooth", /J.A.R.V.I.S./],
    ["use Jarviss voice", /J.A.R.V.I.S./],
    ["switch to Keplar", /Kepler/],
    ["use Keppler voice", /Kepler/],
    ["ask grock bot about this", /Grok Bot/],
    ["tell grokbot thanks", /Grok Bot/],
    ["hey rock bot", /Grok Bot/],

    // Todd's exact apps & tools
    ["open message is", /open messages/i, "open_app"],
    ["launch messengers", /launch messages/i, "open_app"],
    ["pull up mess ages", /pull up messages/i, "open_app"],
    ["check massages", /check messages/i],
    ["draft a massage to Mom saying hi", /draft a message to Mom saying hi/i, "messages"],
    ["draft an i message to Dad saying ready", /draft an iMessage to Dad saying ready/i, "messages"],
    ["draft an eye message to Alex saying home soon", /draft an iMessage to Alex saying home soon/i, "messages"],
    ["open face time", /open FaceTime/i, "open_app"],
    ["launch facetime", /launch FaceTime/i, "open_app"],
    ["open row blocks", /open Roblox/i, "open_app"],
    ["launch roadblocks", /launch Roblox/i, "open_app"],
    ["start rowlocks", /start Roblox/i, "open_app"],
    ["open row box", /open Roblox/i, "open_app"],
    ["open bamboo studio", /open Bambu Studio/i, "open_app"],
    ["launch bambu studio", /launch Bambu Studio/i, "open_app"],
    ["open bamboo slicer", /open Bambu Studio/i, "open_app"],
    ["open bambu", /open Bambu Studio/i, "open_app"],
    ["launch bamboo", /launch Bambu Studio/i, "open_app"],
    ["open tinker cad", /open Tinkercad/i, "open_app"],
    ["launch tinkercad", /launch Tinkercad/i, "open_app"],
    ["open you tube", /open YouTube/i, "open_url"],
    ["open youtube", /open YouTube/i, "open_url"],
    ["open spot if i", /open Spotify/i, "open_app"],
    ["launch spot a fly", /launch Spotify/i, "open_app"],
    ["open sa fari", /open Safari/i, "open_app"],
    ["launch saffari", /launch Safari/i, "open_app"],
    ["open cal cu lator", /open Calculator/i, "open_app"],
    ["launch calc u lator", /launch Calculator/i, "open_app"],
    ["open mine craft", /open Minecraft/i, "open_app"],
    ["open what's app", /open WhatsApp/i, "open_app"],

    // Mac controls
    ["air play to Living Room TV", /AirPlay to Living Room TV/i, "airplay"],
    ["airplane it to the Living Room TV", /AirPlay it to the Living Room TV/i, "airplay"],
    ["airplane to Bedroom Apple TV", /AirPlay to Bedroom Apple TV/i, "airplay"],
    ["switch air play audio to Living Room TV", /switch AirPlay audio to Living Room TV/i, "airplay"],
    ["turn on blue tooth", /turn on Bluetooth/i, "bluetooth"],
    ["turn off blue tooth", /turn off Bluetooth/i, "bluetooth"],
    ["list blue tooth devices", /list Bluetooth devices/i, "bluetooth"],
    ["turn on wi fi", /turn on Wi-Fi/i, "wifi"],
    ["turn off why fi", /turn off Wi-Fi/i, "wifi"],
    ["scan nearby wife i networks", /scan nearby Wi-Fi networks/i, "wifi"],
    ["connect to why fi School-WiFi", /connect to Wi-Fi School-WiFi/i, "wifi"],
    ["open eye phone mirroring", /open iPhone mirroring/i, "iphone_mirroring"],
    ["open i phone mirroring in the background", /open iPhone mirroring in the background/i, "iphone_mirroring"],
    ["open control near by devices", /open Control Nearby Devices/i, "nearby_devices"],
    ["show near by devices", /show Nearby Devices/i, "nearby_devices"],
    ["list my short cuts", /list my shortcuts/i, "shortcuts"],
    ["run Good Morning short cut", /run Good Morning shortcut/i, "shortcuts"],
    ["turn bright ness up", /turn brightness up/i, "appearance"],
    ["take a screen shot", /take a screenshot/i, "screenshot"],
  ];

  for (const [raw, expectRe, expectAction] of misheard) {
    total++;
    const sOut = cleanTranscript(raw);
    const cOut = client.cleanTranscript(raw);
    if (!expectRe.test(sOut) || sOut !== cOut) {
      failed.push({ name: "misheard: " + raw, error: "server=" + JSON.stringify(sOut) + " client=" + JSON.stringify(cOut) });
      continue;
    }
    if (expectAction) {
      const cmds = parseComputerCommands(sOut);
      if (!cmds.length || cmds[0].action !== expectAction) {
        failed.push({ name: "parse after clean: " + raw, error: "cleaned=" + JSON.stringify(sOut) + " cmds=" + JSON.stringify(cmds) });
      }
    }
  }

  // 2. 10 Natural-English preservation guards (must NOT corrupt unrelated phrases)
  const preserve = [
    ["turn on airplane mode", /airplane mode/i],
    ["book an airplane ticket to New York", /airplane ticket/i],
    ["the airplane landed safely", /airplane landed/i],
    ["my bamboo plant is growing fast", /bamboo plant/i],
    ["School-WiFi", /^School-WiFi$/],
    ["Carpenter-Home-5G", /^Carpenter-Home-5G$/],
    ["how many days until summer", /^how many days until summer$/],
    ["I love 3D printing", /^I love 3D printing$/],
    ["draft a message to Mom saying I'm on my way", /I'm on my way/],
    ["hello world", /^hello world$/],
  ];
  for (const [raw, expectRe] of preserve) {
    total++;
    const sOut = cleanTranscript(raw);
    const cOut = client.cleanTranscript(raw);
    if (!expectRe.test(sOut) || sOut !== cOut) {
      failed.push({ name: "preserve: " + raw, error: "server=" + JSON.stringify(sOut) + " client=" + JSON.stringify(cOut) });
    }
  }

  // 3. 10 SpeechRecognition multi-alternative scoring tests (server + client)
  const altCases = [
    [[{ transcript: "open message is", confidence: 0.85 }, { transcript: "open Messages", confidence: 0.82 }], /open Messages/i],
    [[{ transcript: "airplane to Living Room TV", confidence: 0.86 }, { transcript: "AirPlay to Living Room TV", confidence: 0.83 }], /AirPlay to Living Room TV/i],
    [[{ transcript: "open bamboo studio", confidence: 0.84 }, { transcript: "open Bambu Studio", confidence: 0.81 }], /open Bambu Studio/i],
    [[{ transcript: "open row blocks", confidence: 0.82 }, { transcript: "open Roblox", confidence: 0.80 }], /open Roblox/i],
    [[{ transcript: "turn on blue tooth", confidence: 0.83 }, { transcript: "turn on Bluetooth", confidence: 0.80 }], /turn on Bluetooth/i],
    [[{ transcript: "turn on why fi", confidence: 0.81 }, { transcript: "turn on Wi-Fi", confidence: 0.79 }], /turn on Wi-Fi/i],
    [[{ transcript: "open eye phone mirroring", confidence: 0.82 }, { transcript: "open iPhone Mirroring", confidence: 0.78 }], /open iPhone Mirroring/i],
    [[{ transcript: "open tinker cad", confidence: 0.83 }, { transcript: "open Tinkercad", confidence: 0.81 }], /open Tinkercad/i],
    [[{ transcript: "hey dj open you tube", confidence: 0.80 }, { transcript: "Hey JJ open YouTube", confidence: 0.78 }], /Hey JJ open YouTube/i],
    [[{ transcript: "draft a text to Mom saying hi and click send", confidence: 0.90 }, { transcript: "draft a text to Mom saying high", confidence: 0.70 }], /click send/i],
  ];
  for (const [alts, expectRe] of altCases) {
    total++;
    const sPick = pickBestAlternative(alts);
    const cPick = client.pickBestAlternative(alts);
    if (!expectRe.test(sPick) || sPick !== cPick) {
      failed.push({ name: "alt: " + alts[0].transcript, error: "server=" + JSON.stringify(sPick) + " client=" + JSON.stringify(cPick) });
    }
  }

  return { total, passed: total - failed.length, failed };
}

if (import.meta.url === "file://" + process.argv[1]) {
  const res = runVoiceRecognitionSuite();
  console.log("VOICE RECOGNITION SUITE:", res.passed + "/" + res.total, "passed,", res.failed.length, "failed");
  for (const f of res.failed) console.log("  VR-FAIL:", f.name, "=>", f.error);
  process.exit(res.failed.length ? 1 : 0);
}
