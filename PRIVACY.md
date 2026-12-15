## iD+ Privacy Policy

iD+ is an unofficial OpenStreetMap editor built on [iD](https://github.com/openstreetmap/iD). It is run by the maintainer of [gangerang/id-plus](https://github.com/gangerang/id-plus), not by the iD team or the OpenStreetMap Foundation (OSMF). You don't need iD+ to edit OpenStreetMap.

### What stays in your browser

iD+ keeps your preferences, unsaved edits and their rolling backups, saved custom backgrounds, and your OpenStreetMap sign-in in your browser's local storage. They are not sent to the iD+ site. Clearing your browser's site data removes them.

### Signing in and uploading

To edit, you sign in to your OpenStreetMap account. iD+ sends your edits to the OpenStreetMap API, under the [OSMF Privacy Policy](https://osmfoundation.org/wiki/Privacy_Policy). Each changeset is tagged with `created_by=iD+ <version> (iD <version>)`, the imagery and datasets you used (`imagery_used`, `source`), and the other tags iD adds, as described in iD's [modules/ui/commit.js](https://github.com/openstreetmap/iD/blob/develop/modules/ui/commit.js).

### The Strava heatmap

When you turn on a Strava heatmap overlay, iD+ sends your OpenStreetMap access token once to the iD+ heatmap server (heat.al3x.au). The server uses it to ask the OpenStreetMap API for your user ID, changeset count and block status, then discards it. It never stores or logs the token. If you qualify, it returns a pass that lasts 12 hours. The server records your OpenStreetMap user ID with each pass it grants or refuses and with the tiles it fetches for you, to limit and monitor use.

### Third-party servers

Your browser fetches map tiles, imagery and data directly from third parties. Each one's own privacy policy applies, and each sees your IP address and the area you're viewing. They include:

- OpenStreetMap (the API, map tiles and vector tiles)
- bushwalkingmaps.com (the Bushwalkers Topo, contours, hillshade and terrain)
- NSW Spatial Services and Esri ArcGIS (NSW imagery and maps)
- Imagery providers in the [Editor Layer Index](https://github.com/osmlab/editor-layer-index), and any custom source you add
- Strava, through the heatmap server
- Services iD uses, such as Mapillary, Panoramax, KartaView, Bing Streetside, Nominatim, taginfo and Wikidata, when you use those features
- The [jsDelivr](https://www.jsdelivr.com/terms/privacy-policy-jsdelivr-net) CDN, for tagging presets and other data

If you don't want to contact one of these, don't turn on the feature that uses it.

### Hosting

The iD+ website is hosted on a server that keeps standard web server logs (IP address, time and page requested) for operations and security.

### Contact

Ask questions about this policy in [the iD+ issue tracker](https://github.com/gangerang/id-plus/issues).
