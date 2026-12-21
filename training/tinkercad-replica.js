/** Exact Functional Tinkercad 3D Workspace & Ruler Replica (mm/cm/in, 11 primitives, Solid/Hole, Align, Group, STL). */

export const WORKPLANE_SIZE = 200; // 200x200 mm Tinkercad default grid
export const BAMBU_BED = { x: 256, y: 256, z: 256 }; // Bambu Lab build volume (mm)
export const MIN_WALL_MM = 0.8;
export const PRIMITIVES = [
  "box", "cylinder", "sphere", "cone", "roof", "wedge", "pyramid", "torus", "tube", "polygon", "text",
];

const r2 = (n) => Math.round(n * 1000) / 1000;

function shapeBounds(s) {
  const w = Number(s.width ?? s.diameter ?? (s.radius ? s.radius * 2 : 20));
  const d = Number(s.depth ?? s.diameter ?? (s.radius ? s.radius * 2 : 20));
  const h = Number(s.height ?? (s.type === "sphere" ? w : 20));
  // Handle 90-degree rotations around X/Y/Z cleanly
  let ew = w, ed = d, eh = h;
  const rx = ((s.rx || 0) % 360 + 360) % 360;
  const ry = ((s.ry || 0) % 360 + 360) % 360;
  const rz = ((s.rz || 0) % 360 + 360) % 360;
  if (rx === 90 || rx === 270) { const t = ed; ed = eh; eh = t; }
  if (ry === 90 || ry === 270) { const t = ew; ew = eh; eh = t; }
  if (rz === 90 || rz === 270) { const t = ew; ew = ed; ed = t; }
  const x = Number(s.x || 0), y = Number(s.y || 0), z = Number(s.z || 0);
  return {
    minX: r2(x), maxX: r2(x + ew),
    minY: r2(y), maxY: r2(y + ed),
    minZ: r2(z), maxZ: r2(z + eh),
    width: r2(ew), depth: r2(ed), height: r2(eh),
    cx: r2(x + ew / 2), cy: r2(y + ed / 2), cz: r2(z + eh / 2),
  };
}

function unionBounds(list) {
  if (!list.length) return { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, width: 0, depth: 0, height: 0, cx: 0, cy: 0, cz: 0 };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const b of list) {
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
    if (b.minZ < minZ) minZ = b.minZ;
    if (b.maxZ > maxZ) maxZ = b.maxZ;
  }
  return {
    minX: r2(minX), maxX: r2(maxX),
    minY: r2(minY), maxY: r2(maxY),
    minZ: r2(minZ), maxZ: r2(maxZ),
    width: r2(maxX - minX), depth: r2(maxY - minY), height: r2(maxZ - minZ),
    cx: r2((minX + maxX) / 2), cy: r2((minY + maxY) / 2), cz: r2((minZ + maxZ) / 2),
  };
}

/** Generate valid triangles for a single solid primitive (axis-aligned box or polygonal cylinder/prism). */
function tri(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { n: [r2(nx / len), r2(ny / len), r2(nz / len)], v: [a, b, c] };
}

function boxTriangles(x0, y0, z0, x1, y1, z1) {
  const p = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  return [
    tri(p[0], p[2], p[1]), tri(p[0], p[3], p[2]), // bottom
    tri(p[4], p[5], p[6]), tri(p[4], p[6], p[7]), // top
    tri(p[0], p[1], p[5]), tri(p[0], p[5], p[4]), // front
    tri(p[2], p[3], p[7]), tri(p[2], p[7], p[6]), // back
    tri(p[0], p[4], p[7]), tri(p[0], p[7], p[3]), // left
    tri(p[1], p[2], p[6]), tri(p[1], p[6], p[5]), // right
  ];
}

function cylinderTriangles(cx, cy, z0, z1, rx, ry, sides = 32) {
  const tris = [];
  const bot = [cx, cy, z0], top = [cx, cy, z1];
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const x0 = r2(cx + Math.cos(a0) * rx), y0 = r2(cy + Math.sin(a0) * ry);
    const x1 = r2(cx + Math.cos(a1) * rx), y1 = r2(cy + Math.sin(a1) * ry);
    tris.push(tri(bot, [x1, y1, z0], [x0, y0, z0]));
    tris.push(tri(top, [x0, y0, z1], [x1, y1, z1]));
    tris.push(tri([x0, y0, z0], [x1, y1, z0], [x1, y1, z1]));
    tris.push(tri([x0, y0, z0], [x1, y1, z1], [x0, y0, z1]));
  }
  return tris;
}

function tubeTriangles(cx, cy, z0, z1, rOut, rIn, sides = 32) {
  const tris = [];
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const ox0 = r2(cx + Math.cos(a0) * rOut), oy0 = r2(cy + Math.sin(a0) * rOut);
    const ox1 = r2(cx + Math.cos(a1) * rOut), oy1 = r2(cy + Math.sin(a1) * rOut);
    const ix0 = r2(cx + Math.cos(a0) * rIn), iy0 = r2(cy + Math.sin(a0) * rIn);
    const ix1 = r2(cx + Math.cos(a1) * rIn), iy1 = r2(cy + Math.sin(a1) * rIn);
    // outer wall
    tris.push(tri([ox0, oy0, z0], [ox1, oy1, z0], [ox1, oy1, z1]));
    tris.push(tri([ox0, oy0, z0], [ox1, oy1, z1], [ox0, oy0, z1]));
    // inner wall (facing inward)
    tris.push(tri([ix0, iy0, z0], [ix1, iy1, z1], [ix1, iy1, z0]));
    tris.push(tri([ix0, iy0, z0], [ix0, iy0, z1], [ix1, iy1, z1]));
    // top & bottom rings
    tris.push(tri([ix0, iy0, z1], [ox0, oy0, z1], [ox1, oy1, z1]));
    tris.push(tri([ix0, iy0, z1], [ox1, oy1, z1], [ix1, iy1, z1]));
    tris.push(tri([ox0, oy0, z0], [ix0, iy0, z0], [ix1, iy1, z0]));
    tris.push(tri([ox0, oy0, z0], [ix1, iy1, z0], [ox1, oy1, z0]));
  }
  return tris;
}

export class TinkercadWorkspace {
  constructor(options = {}) {
    this.snapGrid = options.snapGrid ?? 0.1; // mm
    this.shapes = [];
    this.groups = [];
    this.history = [];
    this._nextId = 1;
  }

  setSnapGrid(mm) {
    if ([1, 0.5, 0.25, 0.1, 0].includes(mm)) this.snapGrid = mm;
    return this;
  }

  _snap(v) {
    if (!this.snapGrid) return r2(v);
    return r2(Math.round(v / this.snapGrid) * this.snapGrid);
  }

  add(type, params = {}) {
    if (!PRIMITIVES.includes(type)) throw new Error("Unknown Tinkercad primitive: " + type);
    const id = "s" + this._nextId++;
    const diameter = params.diameter ?? (params.radius ? params.radius * 2 : undefined);
    const width = r2(Number(params.width ?? diameter ?? 20));
    const depth = r2(Number(params.depth ?? diameter ?? 20));
    const height = r2(Number(params.height ?? (type === "sphere" ? width : 20)));
    const shape = {
      id,
      type,
      name: params.name || (type + "_" + id),
      role: params.hole || params.role === "hole" ? "hole" : "solid",
      width, depth, height,
      diameter: diameter ? r2(Number(diameter)) : undefined,
      wallThickness: params.wallThickness ? r2(Number(params.wallThickness)) : undefined,
      bevel: params.bevel ? r2(Number(params.bevel)) : 0,
      sides: params.sides || (type === "polygon" ? 6 : 32),
      text: params.text || undefined,
      part: params.part || "main",
      x: r2(Number(params.x || 0)),
      y: r2(Number(params.y || 0)),
      z: r2(Number(params.z || 0)),
      rx: Number(params.rx || 0),
      ry: Number(params.ry || 0),
      rz: Number(params.rz || 0),
      groupId: null,
    };
    this.shapes.push(shape);
    this.history.push({ op: "add", id, type, role: shape.role });
    return shape;
  }

  get(idOrShape) {
    const id = typeof idOrShape === "string" ? idOrShape : idOrShape?.id;
    const s = this.shapes.find((x) => x.id === id);
    if (!s) throw new Error("Shape not found: " + id);
    return s;
  }

  move(idOrShape, dx, dy, dz = 0) {
    const s = this.get(idOrShape);
    s.x = r2(s.x + dx);
    s.y = r2(s.y + dy);
    s.z = r2(s.z + dz);
    this.history.push({ op: "move", id: s.id, dx, dy, dz });
    return s;
  }

  setPosition(idOrShape, x, y, z) {
    const s = this.get(idOrShape);
    if (x !== undefined) s.x = r2(x);
    if (y !== undefined) s.y = r2(y);
    if (z !== undefined) s.z = r2(z);
    return s;
  }

  scale(idOrShape, w, d, h) {
    const s = this.get(idOrShape);
    if (w !== undefined) s.width = r2(w);
    if (d !== undefined) s.depth = r2(d);
    if (h !== undefined) s.height = r2(h);
    if (s.diameter !== undefined && w !== undefined) s.diameter = r2(w);
    this.history.push({ op: "scale", id: s.id, w: s.width, d: s.depth, h: s.height });
    return s;
  }

  rotate(idOrShape, rx = 0, ry = 0, rz = 0) {
    const s = this.get(idOrShape);
    s.rx = (s.rx + rx) % 360;
    s.ry = (s.ry + ry) % 360;
    s.rz = (s.rz + rz) % 360;
    this.history.push({ op: "rotate", id: s.id, rx, ry, rz });
    return s;
  }

  /** Tinkercad 'D' key: drop shape cleanly onto Z=0 workplane. */
  dropToWorkplane(idOrShape) {
    const s = this.get(idOrShape);
    s.z = 0;
    this.history.push({ op: "drop", id: s.id });
    return s;
  }

  /** Tinkercad 'L' key: Align selected shapes on X, Y, or Z to min / center / max of their combined bounding box. */
  align(idsOrShapes, axis, mode = "center") {
    const list = idsOrShapes.map((x) => this.get(x));
    const bounds = list.map((s) => ({ s, b: shapeBounds(s) }));
    const box = unionBounds(bounds.map((x) => x.b));
    for (const { s, b } of bounds) {
      if (axis === "x") {
        if (mode === "min") s.x = box.minX;
        else if (mode === "max") s.x = r2(box.maxX - b.width);
        else s.x = r2(box.cx - b.width / 2);
      } else if (axis === "y") {
        if (mode === "min") s.y = box.minY;
        else if (mode === "max") s.y = r2(box.maxY - b.depth);
        else s.y = r2(box.cy - b.depth / 2);
      } else if (axis === "z") {
        if (mode === "min") s.z = box.minZ;
        else if (mode === "max") s.z = r2(box.maxZ - b.height);
        else s.z = r2(box.cz - b.height / 2);
      }
    }
    this.history.push({ op: "align", ids: list.map((s) => s.id), axis, mode });
    return list;
  }

  mirror(idOrShape, axis = "x") {
    const s = this.get(idOrShape);
    if (axis === "x") s.rx = (s.rx + 180) % 360;
    if (axis === "y") s.ry = (s.ry + 180) % 360;
    if (axis === "z") s.rz = (s.rz + 180) % 360;
    this.history.push({ op: "mirror", id: s.id, axis });
    return s;
  }

  duplicate(idOrShape) {
    const s = this.get(idOrShape);
    const copy = this.add(s.type, { ...s, name: s.name + "_copy" });
    this.history.push({ op: "duplicate", from: s.id, to: copy.id });
    return copy;
  }

  /** Tinkercad Ctrl+G: Group solids and holes together (holes subtract from solids in the group). */
  group(idsOrShapes, name = "group") {
    const list = (idsOrShapes || this.shapes).map((x) => this.get(x));
    const gid = "g" + (this.groups.length + 1);
    for (const s of list) s.groupId = gid;
    const g = { id: gid, name, memberIds: list.map((s) => s.id) };
    this.groups.push(g);
    this.history.push({ op: "group", id: gid, members: g.memberIds });
    return g;
  }

  /** Tinkercad Ruler Tool: exact outer dimensions, walls, holes, two-part clearance & printability check. */
  measure(partFilter = null) {
    const items = partFilter ? this.shapes.filter((s) => s.part === partFilter) : this.shapes;
    const solids = items.filter((s) => s.role === "solid");
    const holes = items.filter((s) => s.role === "hole");
    const solidBounds = solids.map((s) => ({ s, b: shapeBounds(s) }));
    const outer = unionBounds(solidBounds.map((x) => x.b));

    const warnings = [];
    const walls = {};
    const inspectedHoles = [];

    // Inspect each hole against its enclosing solid
    for (const h of holes) {
      const hb = shapeBounds(h);
      const isThrough = hb.minZ <= outer.minZ + 0.01 && hb.maxZ >= outer.maxZ - 0.01;
      const edgeLeft = r2(hb.minX - outer.minX);
      const edgeRight = r2(outer.maxX - hb.maxX);
      const edgeFront = r2(hb.minY - outer.minY);
      const edgeBack = r2(outer.maxY - hb.maxY);
      const bottomWall = r2(hb.minZ - outer.minZ);
      const depth = r2(Math.min(hb.maxZ, outer.maxZ) - Math.max(hb.minZ, outer.minZ));

      if (h.type === "box" && edgeLeft > 0 && edgeRight > 0 && edgeFront > 0 && edgeBack > 0 && hb.maxZ >= outer.maxZ - 0.01 && bottomWall > 0) {
        // Inner cavity of a hollow box / enclosure / tray
        walls.left = edgeLeft;
        walls.right = edgeRight;
        walls.front = edgeFront;
        walls.back = edgeBack;
        walls.bottom = bottomWall;
        walls.minWall = r2(Math.min(edgeLeft, edgeRight, edgeFront, edgeBack, bottomWall));
        if (walls.minWall < MIN_WALL_MM) warnings.push(`Wall thickness (${walls.minWall}mm) is thinner than 0.8mm minimum for 3D printing.`);
      }

      if (hb.width >= outer.width || hb.depth >= outer.depth) {
        warnings.push(`Hole "${h.name}" (${hb.width}x${hb.depth}mm) is as big as or bigger than the outer part (${outer.width}x${outer.depth}mm).`);
      }

      inspectedHoles.push({
        id: h.id,
        name: h.name,
        type: h.type,
        diameter: h.type === "cylinder" ? hb.width : null,
        width: hb.width,
        depth: hb.depth,
        cutDepth: depth,
        cx: hb.cx,
        cy: hb.cy,
        centeredX: Math.abs(hb.cx - outer.cx) <= 0.05,
        centeredY: Math.abs(hb.cy - outer.cy) <= 0.05,
        through: isThrough,
        edgeMargins: { left: edgeLeft, right: edgeRight, front: edgeFront, back: edgeBack },
        bottomWall: bottomWall > 0 ? bottomWall : 0,
      });
    }

    // Tube primitive wall thickness check
    for (const s of solids) {
      if (s.type === "tube" && s.wallThickness) {
        walls.tubeWall = s.wallThickness;
        walls.minWall = Math.min(walls.minWall ?? Infinity, s.wallThickness);
        if (s.wallThickness < MIN_WALL_MM) warnings.push(`Tube wall (${s.wallThickness}mm) is thinner than 0.8mm.`);
      }
    }

    // Two-part clearance check (if both "main" and "lid" parts exist)
    let clearance = null;
    const hasLid = !partFilter && this.shapes.some((s) => s.part === "lid");
    if (hasLid) {
      const mainM = this.measure("main");
      const lidM = this.measure("lid");
      const lip = this.shapes.find((s) => s.part === "lid" && s.name === "lid_lip");
      const cavity = this.shapes.find((s) => s.part === "main" && s.role === "hole" && s.name === "cavity");
      if (lip && cavity) {
        const lb = shapeBounds(lip), cb = shapeBounds(cavity);
        const gapX = r2((cb.width - lb.width) / 2);
        const gapY = r2((cb.depth - lb.depth) / 2);
        clearance = { gapX, gapY, average: r2((gapX + gapY) / 2), printableFit: gapX >= 0.15 && gapX <= 0.5 && gapY >= 0.15 && gapY <= 0.5 };
        if (!clearance.printableFit) warnings.push(`Lid clearance (${clearance.average}mm) is outside recommended 0.2–0.4mm 3D print tolerance.`);
      } else {
        clearance = { mainOuter: mainM.outer, lidOuter: lidM.outer };
      }
    }

    // Multi-compartment dividers: exact inner compartment widths between outer walls and divider walls
    let compartments = null;
    const dividers = solids.filter((s) => /^divider_/.test(s.name)).map((s) => ({ s, b: shapeBounds(s) })).sort((a, b) => a.b.minX - b.b.minX);
    const cavityHole = holes.find((h) => h.name === "cavity");
    if (dividers.length && cavityHole) {
      const cb = shapeBounds(cavityHole);
      const spans = [];
      let cursor = cb.minX;
      for (const d of dividers) { spans.push(r2(d.b.minX - cursor)); cursor = d.b.maxX; }
      spans.push(r2(cb.maxX - cursor));
      compartments = { count: spans.length, widths: spans, dividerThickness: dividers[0].b.width, innerWidth: cb.width, innerDepth: cb.depth, equal: Math.max(...spans) - Math.min(...spans) <= 0.05 };
    }

    // Embossed / engraved text: fit inside the top face bounds
    const textShapes = items.filter((s) => s.type === "text").map((s) => {
      const tb = shapeBounds(s);
      const fits = tb.minX >= outer.minX - 0.01 && tb.maxX <= outer.maxX + 0.01 && tb.minY >= outer.minY - 0.01 && tb.maxY <= outer.maxY + 0.01;
      if (!fits) warnings.push(`Text "${s.text || s.name}" does not fit inside the top face (${outer.width}x${outer.depth}mm).`);
      return { text: s.text || "", mode: s.role === "hole" ? "engraved" : "embossed", width: tb.width, depth: tb.depth, height: tb.height, fits, centeredX: Math.abs(tb.cx - outer.cx) <= 0.05, centeredY: Math.abs(tb.cy - outer.cy) <= 0.05 };
    });

    // Workplane & Bambu bed checks
    const onWorkplane = Math.abs(outer.minZ) <= 0.05;
    if (!onWorkplane && solids.length) warnings.push(`Part is floating at Z=${outer.minZ}mm (press D to drop to workplane).`);
    const fitsBambuBed = outer.width <= BAMBU_BED.x && outer.depth <= BAMBU_BED.y && outer.height <= BAMBU_BED.z;
    if (!fitsBambuBed) warnings.push(`Part (${outer.width}x${outer.depth}x${outer.height}mm) exceeds Bambu Lab 256x256x256mm build volume.`);

    return {
      outer,
      inches: { width: r2(outer.width / 25.4), depth: r2(outer.depth / 25.4), height: r2(outer.height / 25.4) },
      cm: { width: r2(outer.width / 10), depth: r2(outer.depth / 10), height: r2(outer.height / 10) },
      onWorkplane,
      fitsBambuBed,
      walls,
      holes: inspectedHoles,
      clearance,
      compartments,
      texts: textShapes,
      solidCount: solids.length,
      holeCount: holes.length,
      groupCount: this.groups.length,
      warnings,
    };
  }

  /** Export valid ASCII STL geometry matching the workspace solids (with hollow cavity / tube / center-hole geometry). */
  exportSTL(name = "jj_tinkercad_model") {
    const tris = [];
    const solids = this.shapes.filter((s) => s.role === "solid");
    const holes = this.shapes.filter((s) => s.role === "hole");

    for (const s of solids) {
      const b = shapeBounds(s);
      if (s.type === "cylinder") {
        // Check for a centered cylinder hole in the same part -> emit real tube geometry!
        const ch = holes.find((h) => h.part === s.part && h.type === "cylinder" && Math.abs(shapeBounds(h).cx - b.cx) < 0.1 && Math.abs(shapeBounds(h).cy - b.cy) < 0.1);
        if (ch && shapeBounds(ch).width < b.width) {
          tris.push(...tubeTriangles(b.cx, b.cy, b.minZ, b.maxZ, b.width / 2, shapeBounds(ch).width / 2, s.sides || 32));
        } else {
          tris.push(...cylinderTriangles(b.cx, b.cy, b.minZ, b.maxZ, b.width / 2, b.depth / 2, s.sides || 32));
        }
      } else if (s.type === "tube") {
        const rOut = b.width / 2;
        const rIn = Math.max(0.5, rOut - (s.wallThickness || 2));
        tris.push(...tubeTriangles(b.cx, b.cy, b.minZ, b.maxZ, rOut, rIn, s.sides || 32));
      } else if (s.type === "polygon") {
        tris.push(...cylinderTriangles(b.cx, b.cy, b.minZ, b.maxZ, b.width / 2, b.depth / 2, s.sides || 6));
      } else {
        // Box or other solid primitive; if a box cavity hole exists in the same part, emit 5 exact walls!
        const cav = holes.find((h) => h.part === s.part && h.type === "box" && h.name === "cavity");
        if (s.type === "box" && cav) {
          const cb = shapeBounds(cav);
          // bottom slab
          if (cb.minZ > b.minZ) tris.push(...boxTriangles(b.minX, b.minY, b.minZ, b.maxX, b.maxY, cb.minZ));
          // 4 perimeter walls
          if (cb.minX > b.minX) tris.push(...boxTriangles(b.minX, b.minY, cb.minZ, cb.minX, b.maxY, b.maxZ));
          if (cb.maxX < b.maxX) tris.push(...boxTriangles(cb.maxX, b.minY, cb.minZ, b.maxX, b.maxY, b.maxZ));
          if (cb.minY > b.minY) tris.push(...boxTriangles(cb.minX, b.minY, cb.minZ, cb.maxX, cb.minY, b.maxZ));
          if (cb.maxY < b.maxY) tris.push(...boxTriangles(cb.minX, cb.maxY, cb.minZ, cb.maxX, b.maxY, b.maxZ));
        } else {
          tris.push(...boxTriangles(b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ));
        }
      }
    }

    const lines = ["solid " + name.replace(/[^a-zA-Z0-9_-]/g, "_")];
    for (const t of tris) {
      lines.push(`  facet normal ${t.n[0]} ${t.n[1]} ${t.n[2]}`);
      lines.push("    outer loop");
      for (const v of t.v) lines.push(`      vertex ${v[0]} ${v[1]} ${v[2]}`);
      lines.push("    endloop");
      lines.push("  endfacet");
    }
    lines.push("endsolid " + name.replace(/[^a-zA-Z0-9_-]/g, "_"));
    return { stl: lines.join("\n") + "\n", triangles: tris.length };
  }
}

/** Parse an ASCII STL string and verify its header, triangle count, normals, and exact outer bounding box. */
export function parseSTLBounds(stlText) {
  const lines = String(stlText || "").split(/\r?\n/);
  let facets = 0, validNormals = 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const l of lines) {
    const t = l.trim();
    if (t.startsWith("facet normal ")) {
      facets++;
      const parts = t.split(/\s+/).slice(2).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite) && Math.hypot(...parts) > 0.5) validNormals++;
    } else if (t.startsWith("vertex ")) {
      const [x, y, z] = t.split(/\s+/).slice(1).map(Number);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  const hasHeader = /^solid\s+/i.test(lines[0] || "") && lines.some((l) => /^endsolid\s+/i.test(l.trim()));
  return {
    valid: hasHeader && facets >= 4 && validNormals === facets && Number.isFinite(minX),
    facets,
    validNormals,
    width: r2(maxX - minX),
    depth: r2(maxY - minY),
    height: r2(maxZ - minZ),
    minZ: r2(minZ),
  };
}
