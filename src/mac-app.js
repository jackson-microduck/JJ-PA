/** Downloadable JJ-PA Mac Dock app: zip a real .app bundle pre-paired with the live server and helper token. */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { APP_VERSION, PUBLIC_DIR } from "./config.js";

const UNSAFE_CLT = /(?:^|[\s;|&`$(){}])(?:python3?|git|xcode-select|clang\+?\+?|gcc|g\+\+|make|swiftc?|xcrun|\/usr\/bin\/python3?|\/usr\/bin\/git)(?:$|[\s;|&`$(){}])/;

export function sanitizeMacAppServer(server) {
  return String(server || "").replace(/[^A-Za-z0-9:/._\-\[\]]/g, "");
}

export function sanitizeMacAppToken(token) {
  return String(token || "").replace(/[^A-Za-z0-9_-]/g, "");
}

function crc32(buf) {
  if (typeof zlib.crc32 === "function") return Number(zlib.crc32(buf)) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d = new Date()) {
  const year = Math.max(1980, d.getFullYear());
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { date, time };
}

/** Minimal ZIP writer (deflate) that preserves Unix modes so the .app executable bit survives download. */
export function buildZip(entries) {
  const { date, time } = dosDateTime();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), "utf8");
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const mode = entry.mode == null ? (entry.name.endsWith("/") ? 0o040755 : 0o100644) : entry.mode;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const localFull = Buffer.concat([local, name, compressed]);
    locals.push(localFull);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((mode >>> 0) * 0x10000) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    offset += localFull.length;
  }
  const centralDir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralDir, end]);
}

function icnsChunk(type, data) {
  const header = Buffer.alloc(8);
  header.write(type, 0, 4, "ascii");
  header.writeUInt32BE(8 + data.length, 4);
  return Buffer.concat([header, data]);
}

/** Pack existing JJ PNG icons into a macOS .icns without iconutil (which can require Command Line Tools). */
export function buildIcns(pngs) {
  const chunks = [];
  if (pngs.icon192) {
    chunks.push(icnsChunk("ic08", pngs.icon192));
    chunks.push(icnsChunk("ic13", pngs.icon192));
  }
  if (pngs.icon512) {
    chunks.push(icnsChunk("ic09", pngs.icon512));
    chunks.push(icnsChunk("ic14", pngs.icon512));
    chunks.push(icnsChunk("ic10", pngs.icon512));
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write("icns", 0, 4, "ascii");
  header.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

function loadIcons() {
  const icon192 = fs.readFileSync(path.join(PUBLIC_DIR, "icon-192.png"));
  const icon512 = fs.readFileSync(path.join(PUBLIC_DIR, "icon-512.png"));
  return { icon192, icon512, icns: buildIcns({ icon192, icon512 }) };
}

export function macAppInfoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>JJ-PA</string>
  <key>CFBundleExecutable</key>
  <string>JJ-PA</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.jjpa.mac</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>JJ-PA</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${APP_VERSION}</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppleEventsUsageDescription</key>
  <string>JJ-PA opens a dedicated window and can place it on the built-in MacBook screen.</string>
</dict>
</plist>
`;
}

export function macAppLauncherScript(server, token) {
  const safeServer = sanitizeMacAppServer(server);
  const safeToken = sanitizeMacAppToken(token);
  return `#!/bin/bash
# JJ-PA Mac Dock app. Uses built-in macOS tools only.
SERVER='${safeServer}'
TOKEN='${safeToken}'
APP_NAME="JJ-PA"
DEST="/Applications/JJ-PA.app"
JJDIR="$HOME/.jj-pa-helper"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE="$(cd "$HERE/../.." && pwd)"
RES="$HERE/../Resources"

export PATH="/usr/bin:/bin:/usr/sbin:/sbin"

strip_quarantine() {
  /usr/bin/xattr -dr com.apple.quarantine "\$1" >/dev/null 2>&1 || true
}

install_app() {
  local target="\$DEST"
  if [ ! -d "/Applications" ] || [ ! -w "/Applications" ]; then
    mkdir -p "\$HOME/Applications" 2>/dev/null || true
    target="\$HOME/Applications/JJ-PA.app"
  fi
  if [ "\$BUNDLE" != "\$target" ]; then
    if [ -d "\$target" ]; then
      /bin/rm -rf "\$target"
    fi
    /usr/bin/ditto "\$BUNDLE" "\$target"
    strip_quarantine "\$target"
    /usr/bin/open "\$target"
    exit 0
  fi
  strip_quarantine "\$BUNDLE"
  DEST="\$target"
}

sync_and_start_helper() {
  mkdir -p "\$JJDIR" 2>/dev/null || true
  if [ -n "\$TOKEN" ]; then
    printf '%s' "\$TOKEN" > "\$JJDIR/.token"
    /bin/chmod 600 "\$JJDIR/.token" 2>/dev/null || true
  elif [ -s "\$JJDIR/.token" ]; then
    TOKEN="\$(/usr/bin/tr -dc 'A-Za-z0-9_-' < "\$JJDIR/.token")"
  fi
  printf '%s' "\$SERVER" > "\$JJDIR/.server"
  local helper="\$JJDIR/JJ-PA-Helper.command"
  local tmp="\$JJDIR/JJ-PA-Helper.command.download"
  if [ -n "\$SERVER" ] && [ -n "\$TOKEN" ]; then
    if /usr/bin/curl -fsSL -m 30 "\$SERVER/api/helper/download?os=mac&token=\$TOKEN" -o "\$tmp" 2>/dev/null; then
      /bin/mv "\$tmp" "\$helper"
    else
      /bin/rm -f "\$tmp" 2>/dev/null || true
    fi
  fi
  if [ -f "\$helper" ]; then
    /bin/chmod 755 "\$helper" 2>/dev/null || true
    strip_quarantine "\$helper"
  fi
  local running=0
  if [ -s "\$JJDIR/helper.pid" ]; then
    local pid
    pid="\$(/bin/cat "\$JJDIR/helper.pid" 2>/dev/null || true)"
    if [ -n "\$pid" ] && /bin/kill -0 "\$pid" >/dev/null 2>&1; then
      running=1
    fi
  fi
  if [ "\$running" -eq 0 ] && /usr/bin/pgrep -f "JJ-PA-Helper.command" >/dev/null 2>&1; then
    running=1
  fi
  if [ "\$running" -eq 0 ] && [ -f "\$helper" ]; then
    JJ_HELPER_NO_PYTHON=1 JJ_PA_HELPER_TOKEN="\$TOKEN" /usr/bin/nohup /bin/bash "\$helper" >>"\$JJDIR/helper.log" 2>&1 </dev/null &
    echo \$! > "\$JJDIR/helper.pid"
  fi
}

dock_url_for() {
  printf 'file://%s/' "\$1"
}

pin_single_dock_icon() {
  local app="\$DEST"
  [ -d "\$app" ] || app="\$BUNDLE"
  local plist="\$HOME/Library/Preferences/com.apple.dock.plist"
  local pb="/usr/libexec/PlistBuddy"
  [ -x "\$pb" ] || return 0
  [ -f "\$plist" ] || return 0
  local i=0
  local matches=""
  while "\$pb" -c "Print :persistent-apps:\$i" "\$plist" >/dev/null 2>&1; do
    local url label
    url="\$("\$pb" -c "Print :persistent-apps:\$i:tile-data:file-data:_CFURLString" "\$plist" 2>/dev/null || true)"
    label="\$("\$pb" -c "Print :persistent-apps:\$i:tile-data:file-label" "\$plist" 2>/dev/null || true)"
    case "\$url \$label" in
      *JJ-PA.app*|*JJ-PA%20*|*JJ-PA.Helper*|*JJ-PA-Helper*)
        matches="\$i \$matches"
        ;;
      *)
        if [ "\$label" = "JJ-PA" ] || [ "\$label" = "JJ-PA Helper" ]; then
          matches="\$i \$matches"
        fi
        ;;
    esac
    i=\$((i+1))
  done
  for idx in \$matches; do
    "\$pb" -c "Delete :persistent-apps:\$idx" "\$plist" >/dev/null 2>&1 || true
  done
  local url
  url="\$(dock_url_for "\$app")"
  "\$pb" -c "Add :persistent-apps: dict" "\$plist" >/dev/null 2>&1 || true
  local last=0
  i=0
  while "\$pb" -c "Print :persistent-apps:\$i" "\$plist" >/dev/null 2>&1; do
    last=\$i
    i=\$((i+1))
  done
  "\$pb" -c "Add :persistent-apps:\$last:tile-type string file-tile" "\$plist" >/dev/null 2>&1 || true
  "\$pb" -c "Add :persistent-apps:\$last:tile-data dict" "\$plist" >/dev/null 2>&1 || true
  "\$pb" -c "Add :persistent-apps:\$last:tile-data:file-label string JJ-PA" "\$plist" >/dev/null 2>&1 || true
  "\$pb" -c "Add :persistent-apps:\$last:tile-data:file-type integer 41" "\$plist" >/dev/null 2>&1 || true
  "\$pb" -c "Add :persistent-apps:\$last:tile-data:file-data dict" "\$plist" >/dev/null 2>&1 || true
  "\$pb" -c "Add :persistent-apps:\$last:tile-data:file-data:_CFURLString string \$url" "\$plist" >/dev/null 2>&1 || true
  "\$pb" -c "Add :persistent-apps:\$last:tile-data:file-data:_CFURLStringType integer 15" "\$plist" >/dev/null 2>&1 || true
  /usr/bin/killall Dock >/dev/null 2>&1 || true
}

builtin_window_geometry() {
  /usr/bin/osascript -l JavaScript <<'JXA' 2>/dev/null || true
ObjC.import("AppKit");
ObjC.import("CoreGraphics");
function run() {
  var screens = $.NSScreen.screens;
  var n = screens.count;
  var primaryH = 0;
  var chosen = null;
  var fallback = $.NSScreen.mainScreen;
  for (var i = 0; i < n; i++) {
    var s = screens.objectAtIndex(i);
    var f = s.frame;
    if (f.origin.x === 0 && f.origin.y === 0) primaryH = f.size.height;
    try {
      var num = s.deviceDescription.objectForKey("NSScreenNumber");
      if (num && $.CGDisplayIsBuiltin(num.intValue)) chosen = s;
    } catch (e) {}
    try {
      var name = ObjC.unwrap(s.localizedName) || "";
      if (!chosen && /built-?in|macbook|liquid retina|color lcd/i.test(name)) chosen = s;
    } catch (e2) {}
  }
  if (!chosen) chosen = fallback;
  if (!primaryH) primaryH = chosen.frame.size.height;
  var vf = chosen.visibleFrame;
  var w = vf.size.width, h = vf.size.height;
  var winW = Math.min(1280, Math.max(900, w - 80));
  var winH = Math.min(840, Math.max(640, h - 80));
  if (winW > w - 24) winW = Math.max(720, w - 24);
  if (winH > h - 24) winH = Math.max(520, h - 24);
  var winX = Math.round(vf.origin.x + (w - winW) / 2);
  var cocoaTop = vf.origin.y + h;
  var winY = Math.round(primaryH - cocoaTop + (h - winH) / 2);
  return winX + "," + winY + "," + Math.round(winW) + "," + Math.round(winH);
}
JXA
}

place_window() {
  local geom="\$1" appName="\$2"
  local x y w h
  IFS=',' read -r x y w h <<EOF
\$geom
EOF
  [ -n "\$x" ] && [ -n "\$w" ] || return 0
  /usr/bin/osascript >/dev/null 2>&1 <<OSA || true
tell application "System Events"
  if exists process "\$appName" then
    tell process "\$appName"
      if (count of windows) > 0 then
        try
          set value of attribute "AXFullScreen" of window 1 to false
        end try
        try
          set position of window 1 to {\$x, \$y}
          set size of window 1 to {\$w, \$h}
        end try
      end if
    end tell
  end if
end tell
OSA
}

open_jj_window() {
  local geom x y w h
  geom="\$(builtin_window_geometry)"
  IFS=',' read -r x y w h <<EOF
\$geom
EOF
  [ -n "\$w" ] || w=1200
  [ -n "\$h" ] || h=800
  [ -n "\$x" ] || x=80
  [ -n "\$y" ] || y=60
  local url="\$SERVER/"
  local chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  local opened=""
  if [ -x "\$chrome" ]; then
    /usr/bin/nohup "\$chrome" --app="\$url" --window-size="\$w,\$h" --window-position="\$x,\$y" >/dev/null 2>&1 &
    opened="Google Chrome"
  elif [ -d "/Applications/Microsoft Edge.app" ]; then
    /usr/bin/open -na "Microsoft Edge" --args --app="\$url" --window-size="\$w,\$h" --window-position="\$x,\$y"
    opened="Microsoft Edge"
  elif [ -d "/Applications/Brave Browser.app" ]; then
    /usr/bin/open -na "Brave Browser" --args --app="\$url" --window-size="\$w,\$h" --window-position="\$x,\$y"
    opened="Brave Browser"
  else
    /usr/bin/open -a Safari "\$url"
    opened="Safari"
  fi
  /bin/sleep 1
  place_window "\$x,\$y,\$w,\$h" "\$opened"
}

install_app
sync_and_start_helper
pin_single_dock_icon
open_jj_window
exit 0
`;
}

export function macAppReadme() {
  return `JJ-PA for Mac

1. Double-click JJ-PA.app.
2. If macOS asks, right-click JJ-PA.app and choose Open.
3. JJ-PA installs to /Applications/JJ-PA.app, keeps a single Dock icon, opens in a window on the built-in MacBook screen, and connects Mac control.

This download is already paired with your JJ-PA session.
`;
}

export function macAppBundleEntries(server, token) {
  const icons = loadIcons();
  const launcher = macAppLauncherScript(server, token);
  if (UNSAFE_CLT.test(launcher) || /python3|\bgit\b|xcode-select/.test(launcher)) {
    throw new Error("Mac app launcher must not invoke Command Line Tools shims");
  }
  const pairing = `SERVER=${sanitizeMacAppServer(server)}\nTOKEN=${sanitizeMacAppToken(token)}\n`;
  return [
    { name: "JJ-PA.app/", data: "", mode: 0o040755 },
    { name: "JJ-PA.app/Contents/", data: "", mode: 0o040755 },
    { name: "JJ-PA.app/Contents/MacOS/", data: "", mode: 0o040755 },
    { name: "JJ-PA.app/Contents/Resources/", data: "", mode: 0o040755 },
    { name: "JJ-PA.app/Contents/Info.plist", data: macAppInfoPlist(), mode: 0o100644 },
    { name: "JJ-PA.app/Contents/PkgInfo", data: "APPL????", mode: 0o100644 },
    { name: "JJ-PA.app/Contents/MacOS/JJ-PA", data: launcher, mode: 0o100755 },
    { name: "JJ-PA.app/Contents/Resources/AppIcon.icns", data: icons.icns, mode: 0o100644 },
    { name: "JJ-PA.app/Contents/Resources/jj-icon.png", data: icons.icon512, mode: 0o100644 },
    { name: "JJ-PA.app/Contents/Resources/pairing.txt", data: pairing, mode: 0o100600 },
    { name: "Open JJ-PA.txt", data: macAppReadme(), mode: 0o100644 },
  ];
}

export function buildMacAppZip(server, token) {
  const entries = macAppBundleEntries(server, token);
  return {
    body: buildZip(entries),
    filename: "JJ-PA-Mac.zip",
    type: "application/zip",
    entries,
  };
}

export function macAppPayloadText(server, token) {
  return macAppBundleEntries(server, token)
    .filter((e) => !e.name.endsWith(".icns") && !e.name.endsWith(".png") && !e.name.endsWith("/"))
    .map((e) => `===== ${e.name} =====\n${Buffer.isBuffer(e.data) ? e.data.toString("utf8") : e.data}`)
    .join("\n");
}
