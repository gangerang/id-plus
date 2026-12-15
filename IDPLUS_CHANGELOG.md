# iD+ changelog

Changes in iD+ itself. Add a line under Unreleased when a change people will notice is finished; `npm run release` turns
Unreleased into the new version's section.

## Unreleased

## 0.7.0 (2026-12-16), based on iD 2.43.0-dev

- Trace and Follow are greyed out outside New South Wales, where the topo they follow has no data, and say why
- iD+ has its own name, welcome text, privacy policy and bug report links, pointing at the iD+ repository rather than iD's

## 0.6.0 (2026-12-16), based on iD 2.43.0-dev

- The Strava heatmap is for signed-in OpenStreetMap mappers with 10 or more changesets, and says why when it can't show

## 0.5.1 (2026-12-13), based on iD 2.43.0-dev

- Follow remembers whether you were drawing streams or tracks, and the NSW tracks or the heatmap, after a reload

## 0.5.0 (2026-12-13), based on iD 2.43.0-dev

- Align to heatmap (Shift+H): move a road, track or path, or the stretch between two selected points, onto the brightest line of the Strava heatmap overlay
- Follow draws tracks too: Tab switches between streams and tracks, and Shift+H switches tracks between the NSW tracks and the Strava heatmap, even partway along a line
- Trace stays on after adding a stream, without opening the sidebar, until you press 4 or Esc or click its button
- Trace ends a stream where it comes alongside the one it joins, instead of running beside it to where the topo lines finally meet

## 0.4.0 (2026-12-13), based on iD 2.43.0-dev

- Align to topo (K) works on tracks and paths too, moving them onto the NSW track in the Bushwalkers Topo
- Align only part of a stream or track by selecting two of its points, with or without the way

## 0.3.0 (2026-12-09), based on iD 2.43.0-dev

- What's new: click the iD+ version in the footer to see this list, and a gift icon there marks an update you haven't seen

## 0.2.0 (2026-12-09), based on iD 2.43.0-dev

- The Locator Overlay no longer turns on at every load

## 0.1.0 (2026-12-09), based on iD 2.43.0-dev

The first release of iD+, everything added to iD so far.

### Tracing waterways

- Trace streams from the Bushwalkers Topo into OSM, and align existing ones to it
- Follow mode (key 5): draw a waterway by following the cursor along a topo stream or the valley floor, extending or realigning a waterway it starts on
- Smooth traced streams to the accuracy of the topo mapping, with about half the nodes
- Split topo headwaters that the tiles merge through the start of the stream they form

### Backgrounds and overlays

- Draw raster imagery, PMTiles, vector tiles, style.json maps and terrain with MapLibre GL
- Bushwalkers Topo basemap and lines-and-labels overlay, hillshade, contours and terrain
- DCS NSW Imagery (new) and a fast DCS NSW Topographic Map
- Strava heatmap overlays, with a choice of sport and colour
- OpenStreetMap water, tracks and paths, and walking features overlays
- Saved custom backgrounds and overlays, including vector PMTiles drawn in a chosen colour
- Keep loaded tiles visible while new ones load, and keep the basemap lined up when the map area resizes

### Editing

- Colour features by my edits, age, recent edits by others or last editor, with a legend
- List unsaved edits in the Map Data pane, and discard the changes to some or all of them
- Rolling backups of unsaved edits, with a warning when a tab's edits aren't being saved
- A Map Data setting for the zoom from which OSM data loads and can be edited
- Track access, grade and bridge styling
- Toggle OpenStreetMap data with Shift+O

### Uploading

- List the imagery and datasets used on the upload screen, with datasets recorded in `source` and imagery in `imagery_used`
- Uploads are tagged `created_by=iD+ <version> (iD <version>)`
