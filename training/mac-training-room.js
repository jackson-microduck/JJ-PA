/** Stateful Mac Neo Training Room: realistic macOS command shims + Quartz mock backed by a JSON state file. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHIM_SRC = path.join(HERE, "mac-shim.py");
const QUARTZ_SRC = path.join(HERE, "quartz-mock.py");

export function defaultMacState(overrides = {}) {
  return {
    hostname: "Todd's Mac Neo",
    macosVersion: "15.4",
    arch: "arm64",
    displays: [
      { id: 1, name: "Built-in Retina Display", main: true, virtual: false, x: 0, y: 0, width: 1440, height: 900 },
    ],
    windows: [
      { app: "Google Chrome", title: "YouTube - Main", displayId: 1, x: 40, y: 60, width: 1200, height: 780, frontmost: true },
      { app: "Finder", title: "Desktop", displayId: 1, x: 80, y: 90, width: 900, height: 600, frontmost: false },
    ],
    runningApps: ["Google Chrome", "Finder"],
    messages: {
      contacts: ["Mom", "Dad", "Alex", "Sam", "Jordan"],
      draft: null,
      sent: [],
    },
    airplay: {
      availableTVs: ["Living Room TV", "Bedroom Apple TV"],
      connectedTo: null,
      mode: null,
      sourceDisplayId: null,
      audioDevice: "MacBook Neo Speakers",
      availableSpeakers: ["Living Room HomePod", "Kitchen Speaker", "Office HomePod"],
    },
    wifi: {
      device: "en0",
      power: true,
      ssid: "Carpenter-Home-5G",
      ip: "192.168.1.42",
      router: "192.168.1.1",
      networks: ["Carpenter-Home-5G", "Carpenter-Guest", "School-WiFi", "iPhone Hotspot"],
    },
    bluetooth: {
      power: true,
      devices: [
        { name: "AirPods Pro", address: "aa-bb-cc-dd-ee-01", connected: true },
        { name: "Magic Mouse", address: "aa-bb-cc-dd-ee-02", connected: true },
        { name: "Bambu Speaker", address: "aa-bb-cc-dd-ee-03", connected: false },
      ],
    },
    iphoneMirroring: { running: false, displayId: 1 },
    darkMode: true,
    brightness: 70,
    volume: 50,
    muted: false,
    media: { app: "Spotify", state: "paused", track: "Lo-Fi Beats" },
    battery: { percent: 84, charging: true, source: "AC Power" },
    keepAwake: false,
    clipboard: "",
    notifications: [],
    screenshots: [],
    openedUrls: [],
    chromeTabs: [{ url: "https://jj-pa.onrender.com/", title: "JJ-PA", active: true }],
    bambu: { open: false, file: null, sliced: false, printing: false, printer: "Waffles" },
    screen: { frontmost: "Google Chrome", scrollY: 0, lastClick: null },
    openedPanes: [],
    shortcuts: ["Good Morning", "Do Not Disturb", "School Focus", "3D Print Ready"],
    shortcutsRun: [],
    nearbyDevicesOpened: false,
    accessibilityAllowed: true,
    screenRecordingAllowed: true,
    hasBetterDisplay: false,
    hasSwiftc: true,
    hasBlueutil: true,
    commandLog: [],
    ...overrides,
  };
}

const SHIM_CMDS = [
  "osascript", "open", "networksetup", "system_profiler", "pmset", "shortcuts",
  "blueutil", "betterdisplaycli", "swiftc", "caffeinate", "screencapture",
  "pbcopy", "scutil", "dns-sd", "SwitchAudioSource", "say", "sw_vers", "pgrep", "ipconfig", "airport", "memory_pressure", "xattr",
];

export function createMacTrainingRoom(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jj-mac-sim-"));
  const binDir = path.join(dir, "bin");
  const pyDir = path.join(dir, "py");
  const homeDir = path.join(dir, "home");
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(pyDir, { recursive: true });
  fs.mkdirSync(path.join(homeDir, "Desktop"), { recursive: true });
  fs.mkdirSync(path.join(homeDir, "Downloads"), { recursive: true });
  fs.writeFileSync(path.join(homeDir, "Downloads", "jj_box_40x40x20mm.stl"), "solid jj\\nendsolid jj\\n");
  const statePath = path.join(dir, "state.json");
  fs.writeFileSync(statePath, JSON.stringify(defaultMacState(overrides), null, 2));
  fs.copyFileSync(QUARTZ_SRC, path.join(pyDir, "Quartz.py"));

  const shimPath = path.join(binDir, "_shim.py");
  fs.copyFileSync(SHIM_SRC, shimPath);
  fs.chmodSync(shimPath, 0o755);
  for (const c of SHIM_CMDS) {
    fs.symlinkSync(shimPath, path.join(binDir, c));
  }

  return {
    dir, binDir, pyDir, homeDir, statePath,
    env() {
      return {
        ...process.env,
        HOME: homeDir,
        JJ_SIM_STATE: statePath,
        PATH: binDir + ":" + process.env.PATH,
        PYTHONPATH: pyDir + (process.env.PYTHONPATH ? ":" + process.env.PYTHONPATH : ""),
      };
    },
    readState() {
      return JSON.parse(fs.readFileSync(statePath, "utf8"));
    },
    updateState(fn) {
      const st = this.readState();
      fn(st);
      fs.writeFileSync(statePath, JSON.stringify(st, null, 2));
      return st;
    },
    cleanup() {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}
