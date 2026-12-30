# Protocole

A browser CAD for speculative architectural objects that can actually be built. You sculpt an organic envelope; a machinic *protocol* turns it into parts; the fabrication engine checks every part against what a workshop can make and exports the files to make it.

Loosely after the machinic protocols of François Roche / R&Sie(n), *I've heard about* (2005), *Olzweg* (2006), *Une architecture des humeurs* (2010), with one rule added: nothing leaves the screen unless it can be cut, printed, stacked and assembled.

**Live:** https://protocole-cad.vercel.app (redeploys on every push to `main`)

## Protocols

| Workspace | What it makes | Fabrication route | Checks |
|---|---|---|---|
| **Secretion** | Stochastic rod lattice grown from ground seeds, fused and braced | Straight rods + 3D-printed PETG socket hubs (or welded nodes) | Load path to ground, socket length, stock length, socket angles, hub fits printer, member clearance, 3D frame analysis (stress, Euler buckling, socket capacity), deflection, centre of mass |
| **Pilosity** | Hollow laminated core sprouting thousands of combed fibre hairs | CNC-cut stacked sheet core; cut GFRP/steel/rattan rods set in drilled sockets | Embedment depth, root stress, droop under self-weight, tip clearance, stock length, plus every Strata check for the core |
| **Tube stack** | Hex-packed tubes cut to the envelope and carved by tunnels | Stock glass / acrylic / card / PVC tube cut square | Row-by-row cradle check, unsupported tubes pruned, adhesive where needed, centre of mass |
| **Strata** | Envelope sliced at sheet thickness | Sheet laminations split to sheet size with staggered joints, dowel-registered, nested onto sheets | Bearing on the layer below, overlap, piece fits sheet and cutter, registration dowels, centre of mass, sheet use |

## Outputs

The **Fabrication package** (.zip) contains, depending on the protocol:

- `members.csv`, `nodes.csv`, `rod_cutting_plan.csv`, `hubs/N0001.stl …` (one printable hub per node)
- `sheets/sheet_01.svg …` at 1:1 mm: red = cut, blue = engrave (piece ID + arrow to model +X)
- `stacking.svg`: every layer in plan with piece IDs and dowels
- `tubes.csv`, `tube_cutting_plan.csv`, `section_map.svg`
- `hairs.csv`: drill map (entry point, azimuth, elevation, depth) and hair cut list
- `model.stl`: the whole object, 1:1 in mm
- `dossier.md`: checks, bill of materials with rough costs, assembly sequence
- `project.json`: reopen with **Open**

## Interface

Title bar with workspace switcher, ribbon (Envelope · Protocol · View · Display · Output), Model/Protocol browser, ViewCube and axis triad, Properties + Checks / Materials / Export, command line with cursor coordinates. Keys: `⌘Z` / `⇧⌘Z` undo/redo, `F` fit, `1–4` workspace, `Del` delete primitive, `Esc` deselect.

## Run locally

No build step.

```bash
python3 -m http.server 4350
```

then open http://localhost:4350.

## Code

- `js/core.js`: SDF envelope (smooth union, fbm humours, tunnels), surface nets, sliced marching squares, polygon tools, nesting, material library
- `js/protocols.js`: the four generators
- `js/fab.js`: 3D frame solver (banded Cholesky, RCM ordering), checks, BOM, STL/SVG/CSV writers
- `js/app.js`: three.js viewport, sculpting gizmo, CAD chrome, exports

## Limits

Structural results come from a linear-elastic frame model with simplified buckling and joint rules. Have a structural engineer review anything people will enter, climb or sit under. Prices are budget placeholders.
