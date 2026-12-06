<div align="center">

<img src="icon.svg" width="76" height="76" alt="Digital Earth icon">

# Digital Earth · 数字地球

**Digital Earth is a 3D scene plugin for DeepSeek Harness: it loads, browses, measures and analyses 3D Tiles / 3DGS data, and lets the Agent read and write the current scene.**

Built by the CVEO Research Group, Wuhan University — a 3D component for 3D cities, reality capture and multimodal Earth-observation data

[中文](README.md) · [English](README.en.md) · [Changelog](CHANGELOG.md) · [License](LICENSE)

![version](https://img.shields.io/badge/version-1.8.0-4f8cff)
![license](https://img.shields.io/badge/license-MIT-2ea44f)
![DSH](https://img.shields.io/badge/DSH-plugin-0ea5e9)
[![npm downloads](https://img.shields.io/npm/dm/@cveo/dsh-digital-earth?label=npm%20downloads&color=cb383f)](https://www.npmjs.com/package/@cveo/dsh-digital-earth)

<img src="assets/readme/hero.jpg" alt="Digital Earth panel: the old town and cathedral of Clermont-Ferrand, France (public CRAIG 3D Tiles, dataset centre about 45.7944°N, 3.1676°E)" width="78%">

</div>

After opening Digital Earth in DSH, the 3D scene panel appears beside the conversation. Load local or online 3D Tiles / 3DGS data, then browse, measure and run spatial analysis while continuing the conversation; the Agent can also read and write the scene, add annotations, capture images and export reports.

The 3D engine and UI assets ship with the plugin, so no additional GIS server is required; local layers need not be uploaded, while online imagery and terrain use the selected sources. When you run AI extraction, the current orthophoto is sent to the configured model.

## Quick start

**Easiest install**: open the desktop DeepSeek Harness, click **Plugins** in the top-right corner, enter the full package name `@cveo/dsh-digital-earth` in the plugin market search box, and install "Digital Earth". Then restart DSH as described in step 1.

You can also install from npm or a local `.tgz` in a terminal (`--profile` is required to select which DSH environment receives the plugin under `~/.dsh/profiles/`, `%USERPROFILE%\.dsh\profiles\` on Windows, or `$DSH_HOME/profiles/`; on Windows, if `dsh` is not on `PATH`, run `resources\runtime\cli\bin\dsh.cmd` inside your DSH install directory):

- **Desktop app (most common)**: `--profile desktop` (used by the DeepSeek Harness desktop client)
- **Web service**: `--profile web` (used when booting the browser UI with `dsh web`)
- **Custom profile**: replace `desktop` with your own profile directory name

```bash
# Install into the DSH Desktop app (npm)
dsh plugin --profile desktop add @cveo/dsh-digital-earth

# Install into the DSH Web service (dsh web, npm)
dsh plugin --profile web add @cveo/dsh-digital-earth

# Install from a local tarball (Desktop example; change desktop to web for Web UI)
dsh plugin --profile desktop add ./cveo-dsh-digital-earth-1.8.0.tgz
```

1. Quit and reopen the DSH Desktop app completely, or restart the `dsh web` service (the client bundle registers at startup; a page refresh is not enough).
2. Click the "Digital Earth" card on the start page, or the globe button in the chat header, to open the Digital Earth tab on the right.
3. Data ▾ → open a local folder that contains a `tileset.json`, or paste an online URL / enter coordinates to fly there.

After loading data, send the Agent a direct instruction:

> Load the tileset.json in the folder I just opened, fly to the centre, measure the distance between two buildings, and take a snapshot.

When an unauthorised folder is accessed for the first time, the panel requests authorisation once; after approval the folder loads directly.

## Three-minute tour

No tool names or coordinates are required. After loading the sample data, say any of the following to the Agent, or use the panel directly.

| Say / do this | The plugin does | You see |
| --- | --- | --- |
| "Colour the buildings by height, then take a snapshot." | Applies the elevation-ramp effect and captures a clean image | A coloured scene and the snapshot path with camera metadata |
| "Take a clean snapshot of this view and tell me where the camera is." | Captures the image and reads camera longitude/latitude, height, heading, pitch and visible layers | A clean 3D image plus a JSON sidecar of the same name |
| "Generate a Markdown report of the current scene." | Collects layers, camera, measurements, analyses and captures | A report path with a ready-to-share Markdown / HTML file |
| Click a building or the ground. | Default identification reads the hit layer, coordinates, surface/geometric height and attributes | An identify card and object attributes; "Select around this point" creates a 15 m approximate AOI |
| Tools → Rectangle selection → drag → ask "What buildings and vegetation are in this area?" | Saves the selection image and coordinates, then sends them to the current conversation | A chat answer; the selection can be measured, exported or used for flood analysis |
| Tools → AI extraction → Start extraction | Takes a nadir view, then runs tiled instance segmentation and returns 2D GeoJSON | Requires a DSH vision model that accepts images; dense building areas need manual review |

> For a README screenshot, start with the first row: the elevation-ramp effect is visually obvious and shows both chat and the plugin at work.

## Core capabilities

- **Scene browsing** supports multiple 3D Tiles and 3DGS layers. The single-column console offers Add, Scene, Tools, Place search and More in the toolbar. Results become available after analysis. Select the current destination again to collapse its title and body, or press H to toggle the console.
- **Measurement and identification**: distance, area and height, plus drag-box ground selection that reports area/perimeter/boundary height and exports GeoJSON; the coordinate HUD samples at 5–6 Hz and the identify card reports surface height and an estimated geometric height.
- **Spatial analysis**: 3D profile, flood, sunlight, clip and skyline — one active analysis at a time, drawn in the scene with the height source (3D Tiles surface or terrain) stated in the result.
- **Deliverables**: Clean snapshots (Manual and Agent snapshots keep only the 3D view by default), HTML / Markdown scene reports, evidence packs and per-session scene restore; the snapshot folder keeps the last 50 files, suitable for reports, presentations and archives. Snapshots are canvas-only bitmaps by contract (v1.6.2): DOM overlays and toolbars never enter the image. They also report camera longitude/latitude, height, heading, pitch, time and visible layers, and write a JSON sidecar next to the image.
- **Agent integration**: Seven built-in tools (`earth_scene`, `earth_capture`, `earth_draw`, `earth_measure`, `earth_analyze`, `earth_shader`, `earth_extract`) let the conversation read and write the scene; visual effects are white-listed presets (no custom GLSL), applied per layer with an original-look comparison.
- **Data access**: recursive local folder scan, an absolute local path and `http(s)` URLs; a local path is authorised once and never read outside the granted folders. Vector data can be imported as GeoJSON or Shapefile (`.shp`, optionally with its `.dbf` table; up to 500 features / 20k coordinates), or dropped straight onto the globe, sharing the Agent overlay rendering and clear path.

## Interface and interaction

All screenshots below are from real panel sessions. Sample data: the public Clermont-Ferrand 3D Tiles dataset (France), ready to load: <a href="https://3d.craig.fr/datasets/Clermont/3dtiles/tileset.json">3d.craig.fr/datasets/Clermont/3dtiles/tileset.json</a>. The dataset root region is centred at about **45.7944°N, 3.1676°E (WGS84)**, and every screenshot below falls inside that old town.

<div align="center">

<img src="assets/readme/profile.jpg" alt="3D profile from the cathedral across the old town, with elevation source, relief and cut/fill statistics (public CRAIG Clermont-Ferrand 3D Tiles)" width="32%">
<img src="assets/readme/shader.jpg" alt="Visual-effects workbench: elevation-ramp colouring with adjustable height range (public CRAIG Clermont-Ferrand 3D Tiles)" width="32%">
<img src="assets/readme/tools.jpg" alt="Tools card: point, lasso, rectangle/object selection, send view to AI, profile and sun timeline" width="32%">

<p align="center"><img src="assets/readme/tour.gif" alt="Digital Earth panel demo: identify, selection question, flood analysis, tools card and view tour" width="640"></p>


</div>

**Example conversation** (a real run; the tool calls below come from the same session):

> **You**: Load the Clermont-Ferrand 3D Tiles, measure the distance from the cathedral to Place de Jaude, and take a snapshot.
>
> **Agent**: `earth_scene load` → `earth_measure distance` → `earth_capture`
>
> **Result**: 381.12 m; the snapshot is saved in the snapshot folder with camera metadata and a JSON sidecar, and the measurement stays on the globe.

**Measure and annotate**: measure distance, area and height on the globe, or let the Agent draw points, lines and polygons from GeoJSON; results stay in the panel and can be captured at any time. **Clicking a scene object identifies it by default**: the card shows batch-table attributes (up to 8 when present), hit layer, coordinates, surface/geometric height and confidence — no tool mode to arm first. The card can also create a 15 m approximate AOI around the point (labelled as approximate, never as a building footprint).

**Select** a point, draw an area or select objects. Geographic selections support area, perimeter, GeoJSON export and analysis. Selected objects support batch export and removal.

**Ask about this view or selection.** Review the frozen scene in the panel, select the destination conversation, add a question or remove the image, then send. The native composer keeps its draft. Visualization-only data sources restrict image analysis and derived outputs.

Drag previews use screen coordinates; depth is sampled only on release. Surface picking is not building segmentation: roofs, walls and ground can fold the geographic boundary. Area estimates the horizontal projection. Missing depth or a self-intersecting ring preserves a screen selection for visual questions while disabling area and geometry export; select from above to retry. Flood analysis uses the selection's bounding rectangle, not an exact volume within an arbitrary polygon.

**Elevation profile.** Under Tools → Spatial analysis, open Elevation profile, choose terrain or model surface and draw a line. The chart reports height along the line and identifies the data source.

**Visual effects.** Open Surface style in the scene panel’s terrain group or choose Visual effects in the toolbox. Terrain supports elevation colors, contours, slope, aspect and hillshade. The latter three require vertex normals. Adjust opacity to compare with the imagery below. Imagery also has independent brightness, contrast and saturation controls.

Mesh tilesets support automatic elevation colors, clay, hillshade, scan, ripples and depth colors. Restoring an older scene removes mesh contours and preserves the remaining effects. Feature metadata can be used to highlight a matching value temporarily. Enter a water level, use the midpoint of the elevation range, or copy the current flood analysis level.

**Terrain surface area and cut/fill.** In Spatial analysis, draw a site or reuse a polygon annotation, including its holes. Enter or pick the design ellipsoidal elevation to calculate cut, fill and net cut (cut minus fill). The preview uses orange for cut, blue for fill and gray for missing data. Coverage is area-weighted. Missing triangles are excluded from all estimates. The calculation supports local sites within a 10 km radius and a constant design elevation.

**Sunlight.** Under Tools → Spatial analysis, open Sunlight to set the date, time zone and shadows. End the preview to restore scene lighting.

Profile, skyline and flood tools list elevation sources by layer name. Choose Cesium OSM Buildings or your own global mesh tileset to sample model surfaces. Gaps between buildings may have no data.

Identify reads object attributes and estimates outlines from local geometry by default. Enable address lookup or online building outlines separately in Identify settings. Address lookups use enabled providers with suitable credentials. For online outlines, set `DSH_OSM_FOOTPRINT_URL` before starting DSH to your read-only OSM service, accepting a `bbox` query and returning OSM JSON `elements`.

### Place search

Open the top-level **Place search** button in the menu bar to show its own right-side panel (alongside **Scene** and **Tools**), enter a city, address or landmark, and select a result to fly there. Use the address to distinguish namesakes, or select a region to narrow grouped results. Provider enablement, keys and testing are managed in **Settings → Service connections**.

| Provider | Key | Default | Notes |
| --- | --- | --- | --- |
| Tianditu | Required (server-side tk) | On | Chinese place names, administrative areas and POIs. Get one at <a href="https://cloudcenter.tianditu.gov.cn/">cloudcenter.tianditu.gov.cn</a>; the host environment variable `TIANDITU_TOKEN` overrides the key saved in Settings. |
| Amap | Required (Web service key) | On | Addresses and POIs. Get one at <a href="https://console.amap.com/dev/key/app">console.amap.com/dev/key/app</a>. |
| Photon (OpenStreetMap) | Not required | Off | No key needed; data © OpenStreetMap contributors, licensed under the ODbL, at <a href="https://photon.komoot.io/">photon.komoot.io</a>. |
| OpenStreetMap official (Nominatim) | Not required | Off | No key needed; the public instance policy permits at most one request per second across the entire application, so a self-hosted or proxied instance is recommended (`DSH_NOMINATIM_SEARCH_URL` points at the full search endpoint of a shared rate-limited proxy or your own instance). [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) |

Amap supports input suggestions, address lookup and POI searches around a selected point or within a selected area or district. Suggestions carrying a POI ID resolve to that specific place. Page navigation follows each provider’s search capabilities. Services that return a single set of candidates show the number returned.

Tianditu and Amap are enabled by default but need their own keys before they can query; Photon and Nominatim are disabled by default.

**Settings → Service connections** filters connections by place search, imagery, terrain or 3D Tiles. Choose a preset or add a custom endpoint with its own credentials and proxy. A custom HTTP geocoder supports GET, POST (JSON or form), result coordinate systems and configurable bounding-box order. Amap GCJ-02 coordinates are converted to WGS84. Map sources can share a connection, including one master token for multiple Cesium ion assets. On first use the host migrates existing place and map service settings into `~/.dsh/digital-earth/providers.json` (mode 0600) and retains the original files.

Place search is provided by third-party map and geocoding services. Service availability, data content and terms of use are the responsibility of each provider, not of this plugin's developers; confirm and comply with the applicable provider terms before use (for example, the respective policies of Tianditu, Amap, and OpenStreetMap / Nominatim).

## Data and accuracy

- **3D Tiles**: standard 1.0 / 1.1 (b3dm, glb); the root tile must carry a world placement (`root.transform` or `root.boundingVolume.region`). If an OSGB-converted dataset lacks that transform, run the `georef-osgb` script once in the repository (the npm package does not include the script).
- **3DGS**: `KHR_gaussian_splatting` (including SPZ compression). The panel reads content headers to tell mesh from 3DGS. Splats are great for browsing, identification and annotations, but they do not provide a sampleable surface height: 3D profile / flood / skyline need terrain or a mesh 3D Tiles layer.
- **Basemaps and terrain**: choosing mainland China on first run selects Tianditu imagery, which requires your Tianditu key. Choosing another region selects Esri World Imagery with anonymous access. Users in mainland China can also select Esri manually. Terrain starts off. Choose Tianditu 3D terrain, ArcGIS terrain or Cesium World Terrain (ion asset ID 1) separately. You can add XYZ, WMS, ArcGIS or ion layers that you own or have permission to use. Esri’s layer page lists its terms of use and attribution. [World Imagery layer details](https://www.arcgis.com/home/item.html?id=898f58f2ee824b3c97bae0698563a4b3)
- **Elevation readings** show the active terrain and its height reference under Source and sampling. Tianditu returns empty tiles at some locations and levels. Identify keeps the coordinates and reports missing elevation. Select another terrain to compare the same location.
- **Heights and areas.** Heights use the ellipsoid reference. Measurements distinguish local horizontal projection, triangulated 3D face and ellipsoidal polygon area. In Spatial analysis → Terrain area and earthwork, draw a boundary or reuse an existing annotation polygon, including holes and drawn exclusions. A constant design ellipsoidal height adds a map preview of cut, fill, on-design and missing areas. Results include sampled terrain area, cut/fill volumes, sample spacing and area coverage. Triangles with missing heights are excluded.
- **Large datasets**: reality-capture models of hundreds of MB and tilesets with thousands of tiles load directly; the snapshot and report folders keep the most recent files automatically.

Public sample data: <a href="https://3d.craig.fr/datasets/Clermont/3dtiles/tileset.json">Clermont-Ferrand 3D Tiles</a> (France, published by CRAIG, dataset centre about 45.7944°N, 3.1676°E) — paste the address into the panel to open it.

## AI 2D instance segmentation
Extraction settings let you turn off sending scene images to external models and DSH chats while keeping loopback model endpoints available. AI extraction locates the selected classes in a nadir image, then asks the vision model to trace individual objects in enlarged crops. A review sheet holds up to four crops. Suspected detection boxes can receive a second trace in a rotated view. The catalog covers buildings, water, vegetation, roads, vehicles, sports fields, farmland and other features, with support for custom classes.

Under AI extraction settings, follow the current conversation, choose a DSH model, or enter an OpenAI-compatible API URL, model and optional key. Apply the selection to save it for this local plugin. Switch between general features and sports facilities or add custom classes. Multi-scale search adds overlapping detail windows within the same call limit. Localization can use joint IDs, class names, or a separate search per class. Identical requests can reuse a completed answer in the same session for 15 minutes. Disable reuse to rerun inference.

Click a candidate class name to preview its outline. Adopted features use class colors and show their name on hover or selection. Export writes 2D WGS84 GeoJSON. Each workbench run allows up to 80 model calls and reports unfinished tasks. A completed task can still miss objects.

## Agent tools

Seven tools are registered by the Host; their names and parameters are a stable contract, and the panel and the conversation share the same operations:

| Tool | Purpose |
| --- | --- |
| `earth_scene` | Read or change camera, layers, basemap, terrain and visibility; `load` / `remove` / `visible` / `fly` / `reset` / `pick` / `inspect` / `report` |
| `earth_capture` | Save a snapshot and return its host path plus camera metadata (lon/lat/height/heading/pitch/time/visible layers); a JSON sidecar is written next to the image; optional JPEG / PNG, size and HUD |
| `earth_draw` | Draw points, lines, polygons and labels from GeoJSON; clear previous Agent overlays |
| `earth_measure` | Measure geodesic distance, polygon area and height difference, with values and labels |
| `earth_analyze` | Spatial analysis: `profile` (3D profile) / `flood` / `sunlight` / `clip` / `skyline` / `clear`; one height source (3D surface or terrain) per run |
| `earth_shader` | Apply / reset / list white-listed visual-effect presets; 1–3 presets can be composed |
| `earth_extract` | Nadir AI instance segmentation: given an extent/classes, returns 2D WGS84 GeoJSON and renders it on the globe; ground features only, no heights or 3D outputs |

To pick points from a screenshot, pass the latest `earth_capture` ID as `capture_id` to `earth_scene(action="pick")`, with normalized `u/v` (0/0 at top left) or up to 16 `points`. A changed view returns `stale_capture`. Sampling uses the current surface in the validated view, so streamed terrain or 3D Tiles detail can change. `picked/type` describe object hits. `lon/lat/height` and `hit_source` separately describe WGS84 surface coordinates and their source.

Use `earth_scene` actions `providers/search` for places, `catalog/add_asset` for ion assets, and `get_selection` for current selection and point evidence. Amap supports nearby, selected-area and district searches.

Enable **Agent feature selection** in Digital Earth Settings and save to register the optional `earth_select` tool (off by default). `source="scene"` lists loaded vector layers. Use `layer:<id>` or an approved absolute `.geojson` path to filter by name, exact attribute, ID, or intersection with a bounding box. A single ID can request its small geometry. `places` lists enabled place providers. `place` or `place:<alias>` searches by name using the existing Place Search providers and credentials. Amap coordinates are converted to WGS84 by the host. Queries return compact candidates and preserve your panel selection.

Besides the tools, `/earth` commands in the conversation can read status, capture, write a report or clear annotations.

## Citation and papers

Digital Earth is part of the CVEO Research Group's long-term research. If it helps your research, teaching or project, a citation is welcome — these two papers are the most relevant to 3D city modelling and reconstruction:

[1] CHENG J X, HUANG X R, CHEN G Z, et al. FACTS: training-free zero-shot diffusion framework for facade texture restoration in 3D urban models[J]. Advanced Engineering Informatics, 2026, 71: 104385. DOI: 10.1016/j.aei.2026.104385.

[2] WANG J Q, CHEN G Z, ZHANG X D, et al. Utilizing geometric primitives for depicting planar building roof structure from high-resolution remote sensing imagery[J]. International Journal of Applied Earth Observation and Geoinformation, 2025, 141: 104630. DOI: 10.1016/j.jag.2025.104630.

More publications: <a href="https://www.whu-cveo.com/research/">whu-cveo.com/research</a>.

## Team and business collaboration

**Official channels**: npm (`@cveo/dsh-digital-earth`), the DSH plugin market (publisher CVEO) and the group website <a href="https://www.whu-cveo.com/">whu-cveo.com</a>. For questions, data-compatibility reports or feature requests, contact us through the group website.

The plugin is released under MIT and is free to use commercially. The group also offers team-oriented services:

- **Private deployment**: on-premises / private-cloud deployment, offline tiles and terrain, upgrades and maintenance, plus large-scale spatio-temporal data governance and domestic Xinchuang hardware deployment.
- **Team access control**: multi-user and role permissions, project and data isolation, audit logs, single sign-on.
- **Multimodal Earth-observation intelligence**: perception, understanding and analysis for SAR, multispectral, hyperspectral and point-cloud data — not just 8-bit RGB.
- **Jingwei Guanshu spatio-temporal agents**: industry collaborations, custom development and integration, training and technical support.

Contact: collaboration page <a href="https://www.whu-cveo.com/collaboration/">whu-cveo.com/collaboration</a> · WeChat official accounts "CVEO课题组" and "珞珈经纬".

### License and credits

Released under MIT; see [LICENSE](LICENSE) for the full text and [THIRD-PARTY.md](THIRD-PARTY.md) / [NOTICE](NOTICE) for third-party components and data. The 3D engine CesiumJS is distributed under Apache-2.0 and self-hosted with the plugin; online imagery and terrain use the selected service at runtime and remain the property of their providers; the loading animation uses the public-domain Natural Earth II data shipped with CesiumJS. The screenshots use the publicly released Clermont-Ferrand 3D Tiles dataset published by CRAIG.

Maintained by the **CVEO Research Group, Wuhan University** · <a href="https://www.whu-cveo.com/">www.whu-cveo.com</a>
