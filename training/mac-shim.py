#!/usr/bin/env python3
import fcntl, json, os, re, sys, time

STATE_PATH = os.environ["JJ_SIM_STATE"]
LOCK_PATH = STATE_PATH + ".lock"
CMD = os.path.basename(sys.argv[0])
ARGS = sys.argv[1:]

_lock_fd = open(LOCK_PATH, "w")
fcntl.flock(_lock_fd, fcntl.LOCK_EX)

def load():
    with open(STATE_PATH) as f:
        return json.load(f)

def save(st):
    tmp = f"{STATE_PATH}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(st, f, indent=2)
    os.replace(tmp, STATE_PATH)

st = load()
st.setdefault("commandLog", []).append({"cmd": CMD, "args": ARGS})

def ensure_app(app, title=None):
    if app not in st["runningApps"]:
        st["runningApps"].append(app)
    for w in st["windows"]:
        if w["app"] == app:
            if title:
                w["title"] = title
            return w
    w = {"app": app, "title": title or app, "displayId": 1, "x": 40, "y": 60, "width": 1000, "height": 700, "frontmost": False}
    st["windows"].append(w)
    return w

def set_front(app):
    for w in st["windows"]:
        w["frontmost"] = (w["app"] == app)

def find_display_by_x(x):
    for d in st["displays"]:
        if d["x"] <= x < d["x"] + d["width"]:
            return d["id"]
    return 1

def add_virtual_display():
    for d in st["displays"]:
        if d.get("virtual"):
            return d["id"]
    did = max(d["id"] for d in st["displays"]) + 1
    st["displays"].append({"id": did, "name": "JJ-PA Virtual Display", "main": False, "virtual": True, "x": 1440, "y": 0, "width": 1920, "height": 1080})
    return did

def remove_virtual_display():
    st["displays"] = [d for d in st["displays"] if not d.get("virtual")]
    for w in st["windows"]:
        if w["displayId"] != 1:
            w["displayId"] = 1
            w["x"] = 40

def audio_outputs(st):
    outs = ["MacBook Neo Speakers"]
    outs += list(st["airplay"].get("availableSpeakers", []))
    outs += list(st["airplay"].get("availableTVs", []))
    outs += [d["name"] for d in st["bluetooth"]["devices"] if d.get("connected") and "speaker" in d["name"].lower() or (d.get("connected") and "airpods" in d["name"].lower())]
    return outs

if CMD == "dns-sd":
    if not st.get("hasDnsSd", True):
        save(st); sys.exit(127)
    svc = ARGS[2] if len(ARGS) >= 3 else ""
    print("Browsing for " + svc + ".local.")
    print("DATE: ---Mon 21 Dec 2026---")
    print("Timestamp     A/R    Flags  if Domain               Service Type         Instance Name")
    ap = st["airplay"]
    if "_raop" in svc:
        names = ["A1B2C3D4E5F6@" + n for n in ap.get("availableSpeakers", [])]
    else:
        names = list(ap.get("availableTVs", [])) + list(ap.get("availableSpeakers", []))
    for i, n in enumerate(names):
        print("15:26:0" + str(i) + ".123  Add        3   4 local.               " + svc + "       " + n)
    save(st)
    fcntl.flock(_lock_fd, fcntl.LOCK_UN)
    time.sleep(30)
    sys.exit(0)

if CMD == "SwitchAudioSource":
    if not st.get("hasSwitchAudioSource", False):
        save(st); sys.exit(127)
    outs = audio_outputs(st)
    if "-a" in ARGS:
        print("\n".join(outs))
    elif "-s" in ARGS:
        want = ARGS[ARGS.index("-s") + 1]
        if want in outs:
            st["airplay"]["audioDevice"] = want
        else:
            save(st); sys.exit(1)
    elif "-c" in ARGS:
        print(st["airplay"]["audioDevice"])
    save(st); sys.exit(0)

if CMD == "say":
    voice = ARGS[ARGS.index("-v") + 1] if "-v" in ARGS else None
    if voice and voice not in ("Daniel",):
        save(st); sys.exit(1)
    phrase = ARGS[-1] if ARGS else ""
    st.setdefault("spoken", []).append({"text": phrase, "voice": voice, "device": st["airplay"]["audioDevice"]})
    save(st); sys.exit(0)

if CMD == "scutil":
    print(st["hostname"])
    save(st); sys.exit(0)

if CMD == "sw_vers":
    print(st["macosVersion"])
    save(st); sys.exit(0)

if CMD == "xattr":
    save(st); sys.exit(0)

if CMD == "memory_pressure":
    print("System-wide memory free percentage: 68%")
    save(st); sys.exit(0)

if CMD == "pbcopy":
    st["clipboard"] = sys.stdin.read().rstrip("\n")
    save(st); sys.exit(0)

if CMD == "screencapture":
    if not st.get("screenRecordingAllowed", True):
        save(st); sys.exit(1)
    out_file = ARGS[-1] if ARGS else ""
    if out_file:
        os.makedirs(os.path.dirname(out_file) or ".", exist_ok=True)
        with open(out_file, "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\nSIM")
        st["screenshots"].append(out_file)
    save(st); sys.exit(0)

if CMD == "caffeinate":
    st["keepAwake"] = True
    save(st)
    fcntl.flock(_lock_fd, fcntl.LOCK_UN)
    time.sleep(30)
    sys.exit(0)

if CMD == "pmset":
    if "-g" in ARGS and "batt" in ARGS:
        b = st["battery"]
        ch = "charging" if b["charging"] else "discharging"
        print("Now drawing from '" + b["source"] + "'\n -InternalBattery-0 (id=1) " + str(b["percent"]) + "%; " + ch + "; 1:45 remaining")
    elif "displaysleepnow" in ARGS:
        st["displayAsleep"] = True
    save(st); sys.exit(0)

if CMD == "open":
    if len(ARGS) >= 2 and ARGS[0] == "-a":
        app = ARGS[1]
        if app == "NonExistentAppXYZ":
            save(st); sys.exit(1)
        extra = ARGS[2] if len(ARGS) >= 3 else ""
        w = ensure_app(app, extra or None)
        set_front(app)
        st.setdefault("screen", {})["frontmost"] = app
        if extra.startswith("http://") or extra.startswith("https://") or extra.startswith("chrome://"):
            st.setdefault("openedUrls", []).append(extra)
            tabs = st.setdefault("chromeTabs", [{"url": "https://jj-pa.onrender.com/", "title": "JJ-PA", "active": True}])
            for t in tabs: t["active"] = False
            tabs.append({"url": extra, "title": extra, "active": True})
        if extra.lower().endswith((".stl", ".3mf")) or app in ("BambuStudio", "Bambu Studio"):
            st.setdefault("bambu", {"open": False, "file": None, "sliced": False, "printing": False, "printer": "Waffles"})
            st["bambu"]["open"] = True
            if extra:
                st["bambu"]["file"] = os.path.basename(extra)
                st["bambu"]["sliced"] = False
                st["bambu"]["printing"] = False
        if app == "iPhone Mirroring":
            st["iphoneMirroring"]["running"] = True
            st["iphoneMirroring"]["displayId"] = w["displayId"]
        save(st); sys.exit(0)
    target = ARGS[0] if ARGS else ""
    if target.startswith("x-apple.systempreferences:"):
        pane = target.split(":", 1)[1]
        st["openedPanes"].append(pane)
        ensure_app("System Settings", pane)
        save(st); sys.exit(0)
    if target.startswith("http://") or target.startswith("https://"):
        st["openedUrls"].append(target)
        w = ensure_app("Safari", target)
        set_front("Safari")
        save(st); sys.exit(0)
    if target.lower().endswith((".stl", ".3mf")):
        st.setdefault("bambu", {"open": False, "file": None, "sliced": False, "printing": False, "printer": "Waffles"})
        st["bambu"]["open"] = True
        st["bambu"]["file"] = os.path.basename(target)
        ensure_app("BambuStudio", os.path.basename(target))
        set_front("BambuStudio")
        save(st); sys.exit(0)
    if "iPhone Mirroring" in target:
        ensure_app("iPhone Mirroring")
        st["iphoneMirroring"]["running"] = True
        save(st); sys.exit(0)
    save(st); sys.exit(0)

if CMD == "pgrep":
    pat = ARGS[-1] if ARGS else ""
    found = any(pat.lower() == a.lower() for a in st["runningApps"])
    if pat == "iPhone Mirroring":
        found = st["iphoneMirroring"]["running"]
    save(st); sys.exit(0 if found else 1)

if CMD == "betterdisplaycli":
    if not st.get("hasBetterDisplay"):
        save(st); sys.exit(127)
    if "create" in ARGS:
        did = add_virtual_display()
        print("created " + str(did))
        save(st); sys.exit(0)
    if "discard" in ARGS:
        remove_virtual_display()
        save(st); sys.exit(0)
    save(st); sys.exit(0)

if CMD == "swiftc":
    if not st.get("hasSwiftc", True):
        save(st); sys.exit(127)
    if "--version" in ARGS:
        print("Apple Swift version 6.0")
        save(st); sys.exit(0)
    if "-o" in ARGS:
        out_bin = ARGS[ARGS.index("-o") + 1]
        lines = [
            "#!/usr/bin/env python3",
            "import fcntl, json, os, signal, sys, time",
            "sp = " + repr(STATE_PATH),
            "lp = sp + '.lock'",
            "def mutate(fn):",
            "    with open(lp, 'w') as lf:",
            "        fcntl.flock(lf, fcntl.LOCK_EX)",
            "        with open(sp) as f: st = json.load(f)",
            "        res = fn(st)",
            "        tmp = f'{sp}.{os.getpid()}.tmp'",
            "        with open(tmp, 'w') as f: json.dump(st, f, indent=2)",
            "        os.replace(tmp, sp)",
            "        return res",
            'info = os.path.expanduser("~/.jj-pa-helper/virtual-display.txt")',
            "os.makedirs(os.path.dirname(info), exist_ok=True)",
            "def add_vd(st):",
            '    for d in st["displays"]:',
            '        if d.get("virtual"): return d["id"]',
            '    did = max(d["id"] for d in st["displays"]) + 1',
            '    st["displays"].append({"id": did, "name": "JJ-PA Virtual Display", "main": False, "virtual": True, "x": 1440, "y": 0, "width": 1920, "height": 1080})',
            "    return did",
            "did = mutate(add_vd)",
            'with open(info, "w") as f: f.write(str(did))',
            'print("created", did, flush=True)',
            "def cleanup(*_):",
            "    signal.signal(signal.SIGTERM, signal.SIG_IGN)",
            "    signal.signal(signal.SIGINT, signal.SIG_IGN)",
            "    try:",
            "        def rm_vd(st):",
            '            st["displays"] = [d for d in st["displays"] if not d.get("virtual")]',
            "        mutate(rm_vd)",
            "    except Exception: pass",
            "    try: os.remove(info)",
            "    except Exception: pass",
            "    sys.exit(0)",
            "signal.signal(signal.SIGTERM, cleanup)",
            "signal.signal(signal.SIGINT, cleanup)",
            "while True: time.sleep(1)",
        ]
        with open(out_bin, "w") as f:
            f.write("\n".join(lines) + "\n")
        os.chmod(out_bin, 0o755)
    save(st); sys.exit(0)

if CMD == "networksetup":
    w = st["wifi"]
    if "-listallhardwareports" in ARGS:
        print("Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: aa:bb:cc:dd:ee:ff")
    elif "-getairportpower" in ARGS:
        print("Wi-Fi Power (" + w["device"] + "): " + ("On" if w["power"] else "Off"))
    elif "-getairportnetwork" in ARGS:
        if w["power"] and w["ssid"]:
            print("Current Wi-Fi Network: " + w["ssid"])
        else:
            print("You are not associated with an AirPort network.")
    elif "-setairportpower" in ARGS:
        val = ARGS[-1].lower()
        w["power"] = (val == "on")
        if not w["power"]:
            w["ssid"] = None
        elif not w["ssid"]:
            w["ssid"] = "Carpenter-Home-5G"
    elif "-setairportnetwork" in ARGS:
        idx = ARGS.index("-setairportnetwork")
        ssid = ARGS[idx + 2] if len(ARGS) > idx + 2 else ""
        if not w["power"]:
            w["power"] = True
        if ssid in w["networks"]:
            w["ssid"] = ssid
        else:
            print("Could not find network " + ssid + ".", file=sys.stderr)
            save(st); sys.exit(1)
    save(st); sys.exit(0)

if CMD == "ipconfig":
    w = st["wifi"]
    if w["power"] and w["ssid"]:
        print(w["ip"])
        save(st); sys.exit(0)
    save(st); sys.exit(1)

if CMD == "airport":
    w = st["wifi"]
    print("SSID BSSID RSSI CHANNEL")
    for n in w["networks"]:
        print("  " + n + " aa:bb:cc:dd:ee:ff -52 36")
    save(st); sys.exit(0)

if CMD == "system_profiler":
    if "SPBluetoothDataType" in ARGS:
        bt = st["bluetooth"]
        conn = [{d["name"]: {"device_address": d["address"]}} for d in bt["devices"] if d["connected"]]
        not_conn = [{d["name"]: {"device_address": d["address"]}} for d in bt["devices"] if not d["connected"]]
        print(json.dumps({"SPBluetoothDataType": [{
            "controller_properties": {"controller_state": "attrib_on" if bt["power"] else "attrib_off"},
            "device_connected": conn,
            "device_not_connected": not_conn,
        }]}))
    elif "SPDisplaysDataType" in ARGS:
        for d in st["displays"]:
            print("      " + d["name"] + ":")
            print("        Resolution: " + str(d["width"]) + " x " + str(d["height"]))
        if st["airplay"]["connectedTo"]:
            print("      AirPlay Display: " + st["airplay"]["connectedTo"] + " (" + str(st["airplay"]["mode"]) + ")")
    elif "SPAirPortDataType" in ARGS:
        print("      Other Local Wi-Fi Networks:")
        for n in st["wifi"]["networks"]:
            print("        " + n + ":")
    save(st); sys.exit(0)

if CMD == "blueutil":
    if not st.get("hasBlueutil", True):
        save(st); sys.exit(127)
    bt = st["bluetooth"]
    if "--power" in ARGS:
        val = ARGS[ARGS.index("--power") + 1]
        if val == "1": bt["power"] = True
        elif val == "0": bt["power"] = False
        elif val == "toggle": bt["power"] = not bt["power"]
    elif "--paired" in ARGS:
        print(json.dumps([{"name": d["name"], "address": d["address"], "connected": d["connected"]} for d in bt["devices"]]))
    elif "--connect" in ARGS:
        addr = ARGS[ARGS.index("--connect") + 1]
        for d in bt["devices"]:
            if d["address"] == addr: d["connected"] = True
    elif "--disconnect" in ARGS:
        addr = ARGS[ARGS.index("--disconnect") + 1]
        for d in bt["devices"]:
            if d["address"] == addr: d["connected"] = False
    save(st); sys.exit(0)

if CMD == "shortcuts":
    if ARGS and ARGS[0] == "list":
        print("\n".join(st["shortcuts"]))
    elif len(ARGS) >= 2 and ARGS[0] == "run":
        name = ARGS[1]
        if name in st["shortcuts"]:
            st["shortcutsRun"].append(name)
        else:
            save(st); sys.exit(1)
    save(st); sys.exit(0)

if CMD == "osascript":
    script = ""
    argv = []
    if "-e" in ARGS:
        parts = []
        i = 0
        while i < len(ARGS):
            if ARGS[i] == "-e" and i + 1 < len(ARGS):
                parts.append(ARGS[i + 1]); i += 2
            else:
                i += 1
        script = "\n".join(parts)
    elif "-" in ARGS:
        idx = ARGS.index("-")
        argv = ARGS[idx + 1:]
        script = sys.stdin.read()
    else:
        script = sys.stdin.read()

    if "display notification" in script:
        st["notifications"].append(script)
        save(st); sys.exit(0)

    if "set volume output volume" in script:
        m = re.search(r"output volume (\d+)", script)
        if m: st["volume"] = max(0, min(100, int(m.group(1))))
        elif "+ 12" in script: st["volume"] = min(100, st["volume"] + 12)
        elif "- 12" in script: st["volume"] = max(0, st["volume"] - 12)
        save(st); sys.exit(0)
    if "with output muted" in script:
        st["muted"] = True; save(st); sys.exit(0)
    if "without output muted" in script:
        st["muted"] = False; save(st); sys.exit(0)
    if "output volume of (get volume settings)" in script:
        print(st["volume"]); save(st); sys.exit(0)

    if "appearance preferences" in script:
        if not st.get("accessibilityAllowed", True): save(st); sys.exit(1)
        if "get dark mode" in script: print("true" if st["darkMode"] else "false")
        elif "not dark mode" in script: st["darkMode"] = not st["darkMode"]
        elif "to true" in script: st["darkMode"] = True
        elif "to false" in script: st["darkMode"] = False
        save(st); sys.exit(0)

    if "key code 144" in script:
        st["brightness"] = min(100, st["brightness"] + 10); save(st); sys.exit(0)
    if "key code 145" in script:
        st["brightness"] = max(0, st["brightness"] - 10); save(st); sys.exit(0)

    if "get name of every application process whose background only is false" in script:
        print(", ".join(st["runningApps"])); save(st); sys.exit(0)

    if "first application process whose frontmost is true" in script:
        fm = next((w["app"] for w in st["windows"] if w.get("frontmost")), st["runningApps"][0] if st["runningApps"] else "Finder")
        print(fm); save(st); sys.exit(0)

    m = re.search(r'tell process "([^"]+)" to get name of every window', script)
    if m:
        app = m.group(1)
        ws = [w["title"] for w in st["windows"] if w["app"] == app]
        print(", ".join(ws)); save(st); sys.exit(0)

    if 'tell process "iPhone Mirroring" to get position of window 1' in script:
        w = next((w for w in st["windows"] if w["app"] == "iPhone Mirroring"), None)
        if w: print(str(w["x"]) + ", " + str(w["y"]))
        save(st); sys.exit(0)

    if 'tell application "iPhone Mirroring" to quit' in script:
        st["iphoneMirroring"]["running"] = False
        st["runningApps"] = [a for a in st["runningApps"] if a != "iPhone Mirroring"]
        st["windows"] = [w for w in st["windows"] if w["app"] != "iPhone Mirroring"]
        save(st); sys.exit(0)

    if "Control Nearby Devices" in script:
        st["nearbyDevicesOpened"] = True
        save(st); sys.exit(0)

    if "set appName to item 1 of argv" in script and len(argv) >= 7:
        if not st.get("accessibilityAllowed", True): save(st); sys.exit(1)
        app, dx, dy, dw, dh, pos, where = argv[0], int(argv[1]), int(argv[2]), int(argv[3]), int(argv[4]), argv[5], argv[6]
        if app not in st["runningApps"]:
            print("notrunning"); save(st); sys.exit(0)
        w = next((w for w in st["windows"] if w["app"] == app), None)
        if not w:
            print("nowindow"); save(st); sys.exit(0)
        if pos == "left":
            w["x"], w["y"], w["width"], w["height"] = dx, dy + 25, dw // 2, dh - 25
        elif pos == "right":
            w["x"], w["y"], w["width"], w["height"] = dx + dw // 2, dy + 25, dw // 2, dh - 25
        elif pos == "maximize":
            w["x"], w["y"], w["width"], w["height"] = dx, dy + 25, dw, dh - 25
        else:
            w["x"], w["y"] = dx + 40, dy + 60
        w["displayId"] = find_display_by_x(w["x"])
        if app == "iPhone Mirroring":
            st["iphoneMirroring"]["displayId"] = w["displayId"]
        if where == "main":
            set_front(app)
        print("ok"); save(st); sys.exit(0)

    if 'tell process "ControlCenter"' in script and len(argv) == 1 and 'set out to out & d' in script:
        print("|".join(audio_outputs(st)) + "|"); save(st); sys.exit(0)

    if 'tell process "ControlCenter"' in script and len(argv) >= 2:
        if not st.get("accessibilityAllowed", True): print("nomenu"); save(st); sys.exit(0)
        want, sub = argv[0], argv[1]
        if want in ("Screen Mirroring", "Display"):
            if sub == "Stop Mirroring":
                if not st["airplay"]["connectedTo"]:
                    print("notfound"); save(st); sys.exit(0)
                st["airplay"]["connectedTo"] = None
                st["airplay"]["mode"] = None
                st["airplay"]["sourceDisplayId"] = None
                print("ok"); save(st); sys.exit(0)
            if not sub:
                st["airplay"]["connectedTo"] = None
                st["airplay"]["mode"] = None
                st["airplay"]["sourceDisplayId"] = None
                print("ok"); save(st); sys.exit(0)
            match = next((tv for tv in st["airplay"]["availableTVs"] if sub.lower() in tv.lower()), None)
            if match:
                st["airplay"]["connectedTo"] = match
                st["airplay"]["mode"] = "mirror"
                v = next((d for d in st["displays"] if d.get("virtual")), None)
                st["airplay"]["sourceDisplayId"] = v["id"] if v else 1
                print("ok"); save(st); sys.exit(0)
            print("nomenu"); save(st); sys.exit(0)
        if want == "Sound":
            if sub:
                outs = audio_outputs(st)
                match = next((o for o in outs if o.lower() == sub.lower()), None) or next((o for o in outs if sub.lower() in o.lower()), None)
                if not match:
                    print("notfound"); save(st); sys.exit(0)
                st["airplay"]["audioDevice"] = match
                print("ok"); save(st); sys.exit(0)
            print("nomenu"); save(st); sys.exit(0)

    if 'tell application "Google Chrome"' in script or "Google Chrome" in script:
        tabs = st.setdefault("chromeTabs", [{"url": "https://jj-pa.onrender.com/", "title": "JJ-PA", "active": True}])
        ensure_app("Google Chrome")
        set_front("Google Chrome")
        if "close active tab" in script:
            idx = next((i for i, t in enumerate(tabs) if t.get("active")), len(tabs) - 1)
            if tabs and "jj-pa" not in str(tabs[idx].get("url", "")):
                tabs.pop(idx)
            if not tabs:
                tabs.append({"url": "chrome://newtab", "title": "New Tab", "active": True})
            else:
                for t in tabs: t["active"] = False
                tabs[min(idx, len(tabs) - 1)]["active"] = True
            print("ok"); save(st); sys.exit(0)
        if "make new tab" in script:
            url = argv[0] if argv else "chrome://newtab"
            for t in tabs: t["active"] = False
            tabs.append({"url": url, "title": url, "active": True})
            if url.startswith("http"):
                st.setdefault("openedUrls", []).append(url)
            print("ok"); save(st); sys.exit(0)
        if "active tab index" in script or "title of t contains" in script:
            q = (argv[0] if argv else "").lower()
            hit = next((t for t in tabs if q in str(t.get("title", "")).lower() or q in str(t.get("url", "")).lower()), None)
            if not hit:
                print("missing"); save(st); sys.exit(0)
            for t in tabs: t["active"] = False
            hit["active"] = True
            print("ok"); save(st); sys.exit(0)
        if "close tab" in script and argv:
            host = argv[0].lower()
            before = len(tabs)
            keep = [t for t in tabs if host not in str(t.get("url", "")).lower() or "jj-pa" in str(t.get("url", "")).lower()]
            st["chromeTabs"] = keep or [{"url": "https://jj-pa.onrender.com/", "title": "JJ-PA", "active": True}]
            print(str(before - len(st["chromeTabs"]))); save(st); sys.exit(0)

    if "keystroke" in script and ("shift down" in script) and ("]" in script or "[" in script):
        tabs = st.setdefault("chromeTabs", [{"url": "https://jj-pa.onrender.com/", "title": "JJ-PA", "active": True}])
        idx = next((i for i, t in enumerate(tabs) if t.get("active")), 0)
        nxt = (idx + 1) % len(tabs) if "]" in script else (idx - 1) % len(tabs)
        for t in tabs: t["active"] = False
        tabs[nxt]["active"] = True
        save(st); sys.exit(0)

    if "key code 121" in script or "key code 116" in script or "key code 123" in script or "key code 124" in script:
        scr = st.setdefault("screen", {"frontmost": "Google Chrome", "scrollY": 0, "lastClick": None})
        if "key code 121" in script: scr["scrollY"] = int(scr.get("scrollY") or 0) + 240
        elif "key code 116" in script: scr["scrollY"] = max(0, int(scr.get("scrollY") or 0) - 240)
        save(st); sys.exit(0)

    if "whose name contains want" in script or "description contains want" in script:
        want = argv[0] if argv else ""
        st.setdefault("screen", {})["lastClick"] = want
        print("ok"); save(st); sys.exit(0)

    if 'tell application "BambuStudio"' in script or "BambuStudio" in script:
        b = st.setdefault("bambu", {"open": False, "file": None, "sliced": False, "printing": False, "printer": "Waffles"})
        b["open"] = True
        ensure_app("BambuStudio")
        set_front("BambuStudio")
        save(st); sys.exit(0)

    if "keystroke \"r\" using command down" in script or 'keystroke "r" using command down' in script:
        b = st.setdefault("bambu", {"open": True, "file": "latest.stl", "sliced": False, "printing": False, "printer": "Waffles"})
        b["open"] = True
        b["sliced"] = True
        save(st); sys.exit(0)

    if "keystroke \"p\" using {command down, shift down}" in script or 'keystroke "p" using {command down, shift down}' in script:
        b = st.setdefault("bambu", {"open": True, "file": "latest.stl", "sliced": True, "printing": False, "printer": "Waffles"})
        b["open"] = True
        b["sliced"] = True
        b["printing"] = True
        save(st); sys.exit(0)

    if "-- JJ_MESSAGES_DRAFT" in script:
        if not st.get("accessibilityAllowed", True):
            print("not allowed assistive access", file=sys.stderr); save(st); sys.exit(1)
        ensure_app("Messages", "Messages")
        to = argv[0] if len(argv) >= 1 else ""
        body = argv[1] if len(argv) >= 2 else ""
        contacts = st.get("messages", {}).get("contacts") or []
        hit = next((c for c in contacts if c.lower() == to.lower()), None)
        st["messages"]["draft"] = {"to": hit or to, "body": body, "sent": False}
        print("drafted"); save(st); sys.exit(0)

    if "-- JJ_MESSAGES_SEND" in script:
        if not st.get("accessibilityAllowed", True):
            print("not allowed assistive access", file=sys.stderr); save(st); sys.exit(1)
        ensure_app("Messages", "Messages")
        to = argv[0] if len(argv) >= 1 else ""
        body = argv[1] if len(argv) >= 2 else ""
        if to and body:
            st["messages"]["sent"].append({"to": to, "body": body, "ts": int(time.time())})
            st["messages"]["draft"] = None
            print("sent"); save(st); sys.exit(0)
        if st["messages"].get("draft"):
            d = st["messages"]["draft"]
            st["messages"]["sent"].append({"to": d["to"], "body": d["body"], "ts": int(time.time())})
            st["messages"]["draft"] = None
            print("sent"); save(st); sys.exit(0)
        print("nodraft"); save(st); sys.exit(0)

    if 'tell application "Spotify"' in script or 'tell application "Music"' in script:
        if "playpause" in script:
            st["media"]["state"] = "playing" if st["media"]["state"] != "playing" else "paused"
        elif "next track" in script:
            st["media"]["track"] = "Next Track"
        elif "previous track" in script:
            st["media"]["track"] = "Previous Track"
        elif "name of current track" in script:
            print(f'{st["media"]["track"]} — Artist ({st["media"]["app"]})'); save(st); sys.exit(0)
        print("ok"); save(st); sys.exit(0)

    if 'display notification' in script:
        st["notifications"].append(script)
        save(st); sys.exit(0)

    if 'key code 144' in script:
        st["brightness"] = min(100, st["brightness"] + 10); save(st); sys.exit(0)
    if 'key code 145' in script:
        st["brightness"] = max(0, st["brightness"] - 10); save(st); sys.exit(0)

    save(st); sys.exit(0)

save(st)
sys.exit(0)
