# iD+

iD+ is the [iD](https://github.com/openstreetmap/iD) editor for [OpenStreetMap](https://www.openstreetmap.org/) with extra tools for mapping tracks, paths and streams. Most of the extra tools work in New South Wales, Australia, for now.

Use it at **https://id-plus.al3x.au**. Sign in with your OpenStreetMap account, as you would in iD.

iD+ is unofficial. It isn't made or supported by the iD team or the OpenStreetMap Foundation. Report problems with iD+ in [this repository's issues](https://github.com/gangerang/id-plus/issues), not to iD.

## What iD+ adds

These work anywhere:

- Backgrounds and overlays drawn with MapLibre GL: raster imagery, PMTiles, vector tiles, `style.json` maps and terrain, including your own saved custom sources
- OpenStreetMap vector overlays for water, tracks and paths, and walking features
- Colour features by your edits, by age, by recent edits from others or by last editor, with a legend
- A list of unsaved edits in the Map Data pane, where you can discard some or all of them
- Rolling backups of unsaved edits, with a warning when a tab's edits aren't being saved
- The imagery and datasets you used, listed on the upload screen and recorded in `imagery_used` and `source`
- The Strava heatmap, for signed-in mappers with 10 or more changesets, and Align to heatmap (Shift+H) to move a road, track or path onto its brightest line

These work in New South Wales, using the [Bushwalkers Topo](https://bushwalkingmaps.com) and NSW Spatial Services data:

- **Trace** (4): click streams on the topo to add them, joined to the waterways already mapped
- **Follow** (5): draw a stream or track by moving along it, keeping to the topo, the valley floor or the heatmap
- **Align to topo** (K): move a stream, track or path onto the topo's line for it, or just the stretch between two selected points

The full list, release by release, is in [IDPLUS_CHANGELOG.md](IDPLUS_CHANGELOG.md).

### Keyboard changes from iD

| Key | iD+ | iD |
| --- | --- | --- |
| Shift+O | Show or hide OpenStreetMap data | Option+W |
| 4, 5 | Trace, Follow | — |
| K | Align to topo | — |
| Shift+H | Align to heatmap; in Follow, switch between NSW tracks and the heatmap | — |

## Edits made with iD+

Changesets are tagged `created_by=iD+ <version> (iD <version>)`, so they can be told apart from stock iD. Data traced from the topo or the heatmap is recorded in the changeset's `source` or `imagery_used`. Please check traced and aligned lines against imagery before you upload, as you would any tracing.

## Running it yourself

You need Node.js 22 or newer and git.

```bash
git clone https://github.com/gangerang/id-plus.git
cd id-plus
npm install
npm run all      # build into dist/
npm start        # serve on http://127.0.0.1:8080, rebuilding as you edit
npm test         # lint, build, type check and run the tests
```

Edits from a local build go to the live OpenStreetMap database unless you point it at the test server with the variables below, so use the [OSM dev server](https://master.apis.dev.openstreetmap.org) while you try things out.

The `Dockerfile` builds iD+ and serves it with nginx. Build variables:

| Variable | What it's for |
| --- | --- |
| `ID_API_CONNECTION_CLIENT_ID` | Your own OSM OAuth 2 app's client ID. Register one at openstreetmap.org (My Settings, OAuth 2 applications) with the redirect URL `https://<your host>/land.html` and the scopes `read_prefs write_prefs write_api read_gpx write_notes`. |
| `ID_API_CONNECTION_URL`, `ID_API_CONNECTION_API_URL` | The OSM website and API, for a test server |
| `ID_STRAVA_HEAT_URL` | The Strava heatmap server. Leave it empty to build without the heatmap. |

Releases come from `npm run release -- <major|minor|patch>`, which turns the Unreleased notes in `IDPLUS_CHANGELOG.md` into a version and deploys.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up, test and send a change, and [SECURITY.md](SECURITY.md) for reporting security problems privately.

## Licence and credits

iD+ is available under the [ISC License](LICENSE.md), like iD, which it is built on. iD's own README, with the open source software it bundles, is in [docs/iD-README.md](docs/iD-README.md). iD+ also bundles [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) (BSD-3-Clause) and [PMTiles](https://github.com/protomaps/PMTiles) (BSD-3-Clause).

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). NSW topographic data © State of New South Wales (Spatial Services, DCS), CC BY 4.0. Heatmap © Strava.
