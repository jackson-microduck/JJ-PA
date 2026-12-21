import json, os
STATE = os.environ.get("JJ_SIM_STATE", "")
def _load():
    with open(STATE) as f: return json.load(f)
class _Pt:
    def __init__(self, x, y): self.x = x; self.y = y
class _Sz:
    def __init__(self, w, h): self.width = w; self.height = h
class _Rect:
    def __init__(self, x, y, w, h): self.origin = _Pt(x, y); self.size = _Sz(w, h)
def CGGetActiveDisplayList(max_n, a, b):
    ds = _load()["displays"]
    ids = [d["id"] for d in ds]
    return (0, ids, len(ids))
def CGMainDisplayID():
    for d in _load()["displays"]:
        if d.get("main"): return d["id"]
    return 1
def CGDisplayIsMain(did):
    for d in _load()["displays"]:
        if d["id"] == did: return bool(d.get("main"))
    return False
def CGDisplayIsBuiltin(did):
    return 1 if did == 1 else 0
def CGDisplayBounds(did):
    for d in _load()["displays"]:
        if d["id"] == did: return _Rect(d["x"], d["y"], d["width"], d["height"])
    return _Rect(0, 0, 1440, 900)
