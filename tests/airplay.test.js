import test from "node:test";
import assert from "node:assert/strict";
import { parseComputerCommands, validateCommand } from "../src/helper.js";
import { runAirPlayBluetoothTraining } from "../training/airplay-bluetooth-training.mjs";

test("AirPlay discovery, clean disconnect, and speak-and-return parsing + validation", () => {
  for (const p of ["list airplay devices", "find airplay speakers", "what airplay devices are on wifi", "discover airplay"]) {
    assert.deepEqual(parseComputerCommands(p), [{ action: "airplay", args: { op: "list_devices" } }], p);
  }
  assert.deepEqual(parseComputerCommands("jump to Office HomePod, say JJ here, and come back"),
    [{ action: "airplay", args: { op: "announce", device: "Office HomePod", text: "JJ here" } }]);
  assert.deepEqual(parseComputerCommands("say JJ here on Bambu Speaker over bluetooth and come back"),
    [{ action: "bluetooth", args: { op: "announce", device: "Bambu Speaker", text: "JJ here" } }]);
  assert.deepEqual(validateCommand({ action: "airplay", args: { op: "announce", device: "Kitchen Speaker" } }).args.text, "JJ here");
  assert.equal(validateCommand({ action: "airplay", args: { op: "announce" } }), null);
  assert.equal(validateCommand({ action: "bluetooth", args: { op: "announce", device: "Bad;name" } }), null);
  assert.ok(validateCommand({ action: "airplay", args: { op: "disconnect" } }));
  assert.ok(validateCommand({ action: "airplay", args: { op: "list_devices" } }));
});

for (const sas of [false, true]) {
  test(`AirPlay + Bluetooth end-to-end training (${sas ? "SwitchAudioSource" : "Control Center"} audio routing)`, async () => {
    const res = await runAirPlayBluetoothTraining({ switchAudioSource: sas });
    const failed = res.filter((r) => !r.ok);
    assert.ok(res.length >= 23, "scenarios=" + res.length);
    assert.deepEqual(failed, [], JSON.stringify(failed));
  });
}
