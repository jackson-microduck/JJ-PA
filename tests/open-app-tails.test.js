import test from "node:test";
import assert from "node:assert/strict";
import { parseComputerCommands, parseComputerCommand, sanitizeAppName, validateCommand } from "../src/helper.js";

const app = (name) => [{ action: "open_app", args: { app: name } }];

test("open_app strips trailing location/device/politeness phrases", () => {
  const cases = {
    "open Messages on my laptop": "Messages",
    "open Chrome on my MacBook for me": "Google Chrome",
    "launch Calculator on my computer please": "Calculator",
    "open Notes app on my screen right now": "Notes",
    "open messages on my mac": "Messages",
    "open Messages app on my laptop for me please": "Messages",
    "JJ, can you open Messages on my laptop?": "Messages",
    "open Messages on my laptop for me, please": "Messages",
    "open messages on my macbook now": "Messages",
    "open Chrome on the laptop": "Google Chrome",
    "open Notes on this mac": "Notes",
    "open Safari on mac": "Safari",
    "open Messages on laptop": "Messages",
    "open System Settings on my mac": "System Settings",
    "open Notes on my main screen": "Notes",
    "open Messages on my mac screen": "Messages",
    "open Notes on my Mac screen for me right now": "Notes",
    "open Spotify on my Windows screen": "Spotify",
    "open Calculator on my computer screen": "Calculator",
    "open FaceTime on my desktop": "FaceTime",
    "open Terminal on my pc": "Terminal",
    "open the app store on my mac": "App Store",
    "open vs code on my laptop please": "Visual Studio Code",
    "open Activity Monitor on my laptop": "Activity Monitor",
    "open Finder on my computer": "Finder",
    "open Safari program on my laptop": "Safari",
    "open Notes window on my mac": "Notes",
  };
  for (const [msg, name] of Object.entries(cases)) {
    assert.deepEqual(parseComputerCommands(msg), app(name), msg);
    assert.deepEqual(parseComputerCommand(msg), app(name)[0], msg);
  }
});

test("chained commands keep clean app names", () => {
  assert.deepEqual(parseComputerCommands("open Safari on my laptop and set volume to 30%"),
    [{ action: "open_app", args: { app: "Safari" } }, { action: "volume", args: { mode: "set", level: 30 } }]);
  assert.deepEqual(parseComputerCommands("open Messages on my laptop and then open Safari"),
    [{ action: "open_app", args: { app: "Messages" } }, { action: "open_app", args: { app: "Safari" } }]);
});

test("app names passed straight to the helper queue are cleaned too", () => {
  assert.deepEqual(validateCommand({ action: "open_app", args: { app: "Messages on my laptop" } }),
    { action: "open_app", args: { app: "Messages" } });
  assert.equal(sanitizeAppName('Safari"; rm -rf ~'), null);
  assert.equal(sanitizeAppName("Calculator; touch x"), null);
});

test("existing app and display behaviour is unchanged", () => {
  assert.deepEqual(parseComputerCommands("open Messages"), app("Messages"));
  assert.deepEqual(parseComputerCommands("JJ, open Safari please"), app("Safari"));
  assert.deepEqual(parseComputerCommands("open the Messages app"), app("Messages"));
  assert.deepEqual(parseComputerCommands("open Activity Monitor"), app("Activity Monitor"));
  assert.deepEqual(parseComputerCommands("open Window"), app("Window"));
  assert.deepEqual(parseComputerCommands("open Notes on the invisible screen"), [
    { action: "virtual_display", args: { op: "create" } },
    { action: "open_app", args: { app: "Notes" } },
    { action: "move_window_to_display", args: { app: "Notes", display: "virtual" } },
  ]);
  assert.deepEqual(parseComputerCommands("move Safari to the virtual display"),
    [{ action: "move_window_to_display", args: { app: "Safari", display: "virtual" } }]);
  assert.deepEqual(parseComputerCommands("slide Notes to the main display"),
    [{ action: "slide_window_to_main", args: { app: "Notes" } }]);
  assert.deepEqual(parseComputerCommands("lock my laptop"), [{ action: "lock_screen", args: {} }]);
  // display-specific tail intentionally left alone
  assert.deepEqual(parseComputerCommands("open Safari on my second monitor"), app("Safari On My Second Monitor"));
});
