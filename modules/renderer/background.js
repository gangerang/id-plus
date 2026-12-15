import { dispatch as d3_dispatch } from 'd3-dispatch';
import { interpolateNumber as d3_interpolateNumber } from 'd3-interpolate';
import { select as d3_select } from 'd3-selection';
import turf_bboxClip from '@turf/bbox-clip';
import turf_bbox from '@turf/bbox';

import whichPolygon from 'which-polygon';

import { prefs } from '../core/preferences';
import { fileFetcher } from '../core/file_fetcher';
import { geoMetersToOffset, geoOffsetToMeters, geoExtent } from '../geo';
import { rendererBackgroundSource } from './background_source';
import { stravaHeatUrl } from '../../config/id.js';
import { stravaPass } from './strava_pass';
import { rendererTileLayer } from './tile_layer';
import { utilAesDecrypt, utilStringQs } from '../util';
import { utilRebind } from '../util/rebind';
import { utilIsVectorTileTemplate, utilPMTilesHeader, utilPMTilesIsVector } from '../util/pmtiles';
import { patchHash } from '../behavior';


let _imageryIndex = null;

const AERIAL = new Set(['photo', 'historicphoto']);

// How edits made with a source showing are recorded in the changeset: 'aerial' or 'imagery' in `imagery_used`,
// 'data' in `source`, or 'none' for maps drawn from OpenStreetMap itself. A source can say so with `recordAs`;
// otherwise it follows the source's category, and sources without one (Bing, the user's own raster templates)
// count as imagery, as iD has always counted them
function recordAs(source) {
  if (source.recordAs) return source.recordAs;
  const category = source.category;
  if (AERIAL.has(category)) return 'aerial';
  if (category === 'osmbasedmap') return 'none';
  if (!category) return source.isUserDefined && utilIsVectorTileTemplate(source.template()) ? 'data' : 'imagery';
  return 'data';
}

export function rendererBackground(context) {
  const dispatch = d3_dispatch('change');
  const baseLayer = rendererTileLayer(context).projection(context.projection);
  let _checkedBlocklists = [];
  let _isValid = true;
  let _overlayLayers = [];
  let _brightness = 1;
  let _contrast = 1;
  let _saturation = 1;
  let _sharpness = 1;
  let _invert = false;


  function visibleOverlayLayers() {
    // if the LocatorOverlay is disabled, return everything except that layer
    if (background.isLocatorOverlayDisabled()) {
        return _overlayLayers.filter(layer => !layer.source().isLocatorOverlay());
    }
    return _overlayLayers;
  }


  function ensureImageryIndex() {
    return fileFetcher.get('imagery')
      .then(async sources => {
        if (_imageryIndex) return _imageryIndex;

        // sources on the Strava heatmap server get its URL, or are left out when the build has none.
        // Their `{strava_pass}` is filled in as they're drawn (see rendererBackgroundSource)
        sources = sources
          .filter(source => !source.template?.includes('{strava_heat_url}') || stravaHeatUrl)
          .map(source => source.template?.includes('{strava_heat_url}')
            ? { ...source, template: source.template.replace('{strava_heat_url}', stravaHeatUrl) }
            : source);

        const featuresById = {};
        // use which-polygon to support efficient index and querying for imagery
        const features = sources.map(source => {
          if (!source.polygon) return null;
          // workaround for editor-layer-index weirdness..
          // Add an extra array nest to each element in `source.polygon`
          // so the rings are not treated as a bunch of holes:
          // what we have: [ [[outer],[hole],[hole]] ]
          // what we want: [ [[outer]],[[outer]],[[outer]] ]
          const rings = source.polygon.map(ring => [ring]);

          const feature = {
            type: 'Feature',
            properties: { id: source.id },
            geometry: { type: 'MultiPolygon', coordinates: rings }
          };

          featuresById[source.id] = feature;
          return feature;

        }).filter(Boolean);

        for (const source of sources) {
          if (source.encrypted) {
            source.template = await utilAesDecrypt(source.template);
          }
        }

        _imageryIndex = {
          imagery: sources,
          features: featuresById,
          query: whichPolygon({ type: 'FeatureCollection', features: features }),
          backgrounds: sources.map(source => {
            // Instantiate `rendererBackgroundSource` objects for each source
            if (source.type === 'bing') {
              return rendererBackgroundSource.Bing(source, dispatch);
            } else if (/^EsriWorldImagery/.test(source.id)) {
              return rendererBackgroundSource.Esri(source);
            } else {
              return rendererBackgroundSource(source);
            }
          })
        };

        // Add 'None'
        _imageryIndex.backgrounds.unshift(rendererBackgroundSource.None());

        // Add 'Custom'
        let template = prefs('background-custom-template') || '';
        const custom = rendererBackgroundSource.Custom(template);
        _imageryIndex.backgrounds.unshift(custom);

        loadUserSources().forEach(def => {
          const source = rendererBackgroundSource.UserDefined(def);
          _imageryIndex.backgrounds.push(source);
          applyPMTilesHeader(source);
        });

        return _imageryIndex;
      });
  }


  function loadUserSources() {
    try {
      const defs = JSON.parse(prefs('background-user-sources') || '[]');
      return Array.isArray(defs) ? defs.filter(d => d && d.id && d.template) : [];
    } catch {
      return [];
    }
  }


  // fill in the zoom range of a PMTiles source from its header, unless set by the user
  function applyPMTilesHeader(source) {
    if (!source.isPMTiles()) return;
    const def = source.definition();
    utilPMTilesHeader(source.template())
      .then(header => {
        // vector tiles are drawn at every zoom, raster tiles are stretched above the archive's max zoom
        source.zoomExtent = [
          def.minZoom ?? header.minZoom,
          def.maxZoom ?? (utilPMTilesIsVector(header) ? 22 : header.maxZoom)
        ];
        dispatch.call('change');
      })
      .catch(err => console.error(err));
  }


  function saveUserSources() {
    const defs = _imageryIndex.backgrounds
      .filter(d => d.isUserDefined)
      .map(d => d.definition());
    prefs('background-user-sources', JSON.stringify(defs));
  }


  function isTemplateBlocked(template) {
    const osm = context.connection();
    const blocklists = (osm && osm.imageryBlocklists()) || [];
    if (blocklists.length) {
      return blocklists.some(regex => regex.test(template));
    }
    return /.*\.google(apis)?\..*\/(vt|kh)[\?\/].*([xyz]=.*){3}.*/.test(template);
  }


  function background(selection) {
    const currSource = baseLayer.source();

    // If we are displaying an Esri basemap at high zoom,
    // check its tilemap to see how high the zoom can go
    if (context.map().zoom() > 18) {
      if (currSource && /^EsriWorldImagery/.test(currSource.id)) {
        const center = context.map().center();
        currSource.fetchTilemap(center);
      }
    }

    // Is the imagery valid here? - #4827
    const sources = background.sources(context.map().extent());
    const wasValid = _isValid;
    _isValid = !!sources.filter(d => d === currSource).length;

    if (wasValid !== _isValid) {      // change in valid status
      background.updateImagery();
    }


    let baseFilter = '';
    if (_brightness !== 1) {
      baseFilter += ` brightness(${_brightness})`;
    }
    if (_contrast !== 1) {
      baseFilter += ` contrast(${_contrast})`;
    }
    if (_saturation !== 1) {
      baseFilter += ` saturate(${_saturation})`;
    }
    if (_invert) {
      baseFilter += ' invert(1)';
    }
    if (_sharpness < 1) {  // gaussian blur
      const blur = d3_interpolateNumber(0.5, 5)(1 - _sharpness);
      baseFilter += ` blur(${blur}px)`;
    }

    let base = selection.selectAll('.layer-background')
      .data([0]);

    base = base.enter()
      .insert('div', '.layer-data')
      .attr('class', 'layer layer-background')
      .merge(base);

    base.style('filter', baseFilter || null);


    let imagery = base.selectAll('.layer-imagery')
      .data([0]);

    imagery.enter()
      .append('div')
      .attr('class', 'layer layer-imagery')
      .merge(imagery)
      .call(baseLayer);


    let maskFilter = '';
    let mixBlendMode = '';
    if (_sharpness > 1) {  // apply unsharp mask
      mixBlendMode = 'overlay';
      maskFilter = 'saturate(0) blur(3px) invert(1)';

      let contrast = _sharpness - 1;
      maskFilter += ` contrast(${contrast})`;

      let brightness = d3_interpolateNumber(1, 0.85)(_sharpness - 1);
      maskFilter += ` brightness(${brightness})`;
    }

    let mask = base.selectAll('.layer-unsharp-mask')
      .data(_sharpness > 1 ? [0] : []);

    mask.exit()
      .remove();

    mask.enter()
      .append('div')
      .attr('class', 'layer layer-mask layer-unsharp-mask')
      .merge(mask)
      .call(baseLayer)
      .style('filter', maskFilter || null)
      .style('mix-blend-mode', mixBlendMode || null);


    // a Strava heatmap without a pass yet stays on, but isn't drawn until it has one
    let overlays = selection.selectAll('.layer-overlay')
      .data(visibleOverlayLayers().filter(layer => !layer.source().template().includes('{strava_pass}')), d => d.source().name());

    overlays.exit()
      .remove();

    overlays.enter()
      .insert('div', '.layer-data')
      .attr('class', 'layer layer-overlay')
      .merge(overlays)
      .each((layer, i, nodes) => d3_select(nodes[i]).call(layer));
  }


  background.updateImagery = function() {
    let currSource = baseLayer.source();
    if (context.inIntro() || !currSource) return;

    let o = _overlayLayers
      .filter(d => !d.source().isLocatorOverlay() && !d.source().isHidden())
      .map(d => d.source().id)
      .join(',');

    const meters = geoOffsetToMeters(currSource.offset());
    const EPSILON = 0.01;
    const x = +meters[0].toFixed(2);
    const y = +meters[1].toFixed(2);
    const notableOffset = Math.abs(x) > EPSILON || Math.abs(y) > EPSILON;

    let id = currSource.id;
    if (id === 'custom') {
      id = `custom:${currSource.template()}`;
    }

    patchHash({
      background: id || null,
      overlays: o || null,
      offset: notableOffset ? `${x},${y}` : null
    });

    let imageryUsed = [];
    let dataUsed = [];
    let photoOverlaysUsed = [];
    const record = source => {
      const kind = recordAs(source);
      if (kind === 'data') dataUsed.push(source.imageryUsed());
      else if (kind !== 'none') imageryUsed.push(source.imageryUsed());
    };

    const currUsed = currSource.imageryUsed();
    if (currUsed && _isValid) {
      record(currSource);
    }

    _overlayLayers
      .filter(d => !d.source().isLocatorOverlay() && !d.source().isHidden())
      .forEach(d => record(d.source()));

    const dataLayer = context.layers().layer('data');
    if (dataLayer && dataLayer.enabled() && dataLayer.hasData()) {
      dataUsed.push(dataLayer.getSrc());
    }

    const photoOverlayLayers = {
      streetside: 'Bing Streetside',
      mapillary: 'Mapillary Images',
      'mapillary-map-features': 'Mapillary Map Features',
      'mapillary-signs': 'Mapillary Signs',
      kartaview: 'KartaView Images',
      vegbilder: 'Norwegian Road Administration Images',
      mapilio: 'Mapilio Images',
      panoramax: 'Panoramax Images'
    };

    for (let layerID in photoOverlayLayers) {
      const layer = context.layers().layer(layerID);
      if (layer && layer.enabled()) {
        photoOverlaysUsed.push(layerID);
        imageryUsed.push(photoOverlayLayers[layerID]);
      }
    }

    context.history().imageryUsed(imageryUsed);
    context.history().dataUsed(dataUsed);
    context.history().photoOverlaysUsed(photoOverlaysUsed);
  };


  background.sources = (extent, zoom, includeCurrent) => {
    if (!_imageryIndex) return [];   // called before init()?

    let visible = {};
    (_imageryIndex.query.bbox(extent.rectangle(), true) || [])
      .forEach(d => visible[d.id] = true);

    const currSource = baseLayer.source();

    // Recheck blocked sources only if we detect new blocklists pulled from the OSM API.
    const osm = context.connection();
    const blocklists = (osm && osm.imageryBlocklists()) || [];
    const blocklistChanged = (blocklists.length !== _checkedBlocklists.length) ||
      blocklists.some((regex, index) => String(regex) !== _checkedBlocklists[index]);

    if (blocklistChanged) {
      _imageryIndex.backgrounds.forEach(source => {
        source.isBlocked = blocklists.some(regex => regex.test(source.template()));
      });
      _checkedBlocklists = blocklists.map(regex => String(regex));
    }

    return _imageryIndex.backgrounds.filter(source => {
      if (includeCurrent && currSource === source) return true;  // optionally always include the current imagery
      if (source.isBlocked) return false;                        // even bundled sources may be blocked - #7905
      if (!source.polygon) return true;                          // always include imagery with worldwide coverage
      if (zoom && zoom < 6) return false;                        // optionally exclude local imagery at low zooms
      return visible[source.id];                                 // include imagery visible in given extent
    });
  };


  background.dimensions = (val) => {
    if (!val) return;
    baseLayer.dimensions(val);
    _overlayLayers.forEach(layer => layer.dimensions(val));
  };


  background.baseLayerSource = function(d) {
    if (!arguments.length) return baseLayer.source();

    // test source against OSM imagery blocklists..
    const osm = context.connection();
    if (!osm) return background;

    const blocklists = osm.imageryBlocklists();
    const template = d.template();
    let fail = false;
    let tested = 0;
    let regex;

    for (let i = 0; i < blocklists.length; i++) {
      regex = blocklists[i];
      fail = regex.test(template);
      tested++;
      if (fail) break;
    }

    // ensure at least one test was run.
    if (!tested) {
      regex = /.*\.google(apis)?\..*\/(vt|kh)[\?\/].*([xyz]=.*){3}.*/;
      fail = regex.test(template);
    }

    baseLayer.source(!fail ? d : background.findSource('none'));
    dispatch.call('change');
    background.updateImagery();
    return background;
  };


  // whether `name`, as recorded for `imagery_used`, is aerial or satellite imagery
  background.isAerialImagery = (name) => {
    if (!_imageryIndex) return false;
    const source = _imageryIndex.backgrounds.find(d => d.imageryUsed() === name);
    return !!source && recordAs(source) === 'aerial';
  };


  background.findSource = (id) => {
    if (!id || !_imageryIndex) return null;   // called before init()?
    return _imageryIndex.backgrounds.find(d => d.id && d.id === id);
  };


  background.bing = () => {
    background.baseLayerSource(background.findSource('Bing'));
  };


  background.showsLayer = (d) => {
    const currSource = baseLayer.source();
    if (!d || !currSource) return false;
    return d.id === currSource.id || visibleOverlayLayers().some(layer => d.id === layer.source().id);
  };


  background.overlayLayerSources = () => {
    return visibleOverlayLayers().map(layer => layer.source());
  };

  /**
   * if using a background layer that contains labels,
   * disable the locator overlay to avoid overlapping labels.
   */
  background.isLocatorOverlayDisabled = () => {
    return baseLayer.source()?.category === 'osmbasedmap';
  };


  background.userSources = () => {
    if (!_imageryIndex) return [];
    return _imageryIndex.backgrounds.filter(d => d.isUserDefined);
  };


  // Adds a user-defined source, or replaces the one with the same id
  background.saveUserSource = (def) => {
    if (!_imageryIndex) return null;
    if (!def.id) {
      def = { ...def, id: 'user-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
    }
    const source = rendererBackgroundSource.UserDefined(def);
    source.isBlocked = isTemplateBlocked(def.template);
    applyPMTilesHeader(source);

    const index = _imageryIndex.backgrounds.findIndex(d => d.id === def.id);
    const previous = index === -1 ? null : _imageryIndex.backgrounds[index];
    const wasBase = previous && baseLayer.source() === previous;
    const wasOverlay = previous && _overlayLayers.some(layer => layer.source() === previous);

    if (previous) {
      background.removeUserSource(previous.id, true);
      _imageryIndex.backgrounds.splice(index, 0, source);
    } else {
      _imageryIndex.backgrounds.push(source);
    }
    saveUserSources();

    if (source.overlay) {
      if (wasBase) background.baseLayerSource(background.findSource('none'));
      if (wasOverlay || !previous) background.toggleOverlayLayer(source);
    } else if (wasBase || wasOverlay || !previous) {
      background.baseLayerSource(source);
    }
    dispatch.call('change');
    return source;
  };


  background.removeUserSource = (id, keepPrefs) => {
    if (!_imageryIndex) return;
    const index = _imageryIndex.backgrounds.findIndex(d => d.isUserDefined && d.id === id);
    if (index === -1) return;
    const source = _imageryIndex.backgrounds[index];

    _overlayLayers = _overlayLayers.filter(layer => layer.source() !== source);
    _imageryIndex.backgrounds.splice(index, 1);
    if (baseLayer.source() === source) {
      baseLayer.source(background.findSource('none'));
    }
    if (!keepPrefs) {
      saveUserSources();
      dispatch.call('change');
      background.updateImagery();
    }
  };


  background.toggleOverlayLayer = (d) => {
    let layer;
    for (let i = 0; i < _overlayLayers.length; i++) {
      layer = _overlayLayers[i];
      if (layer.source() === d) {
        _overlayLayers.splice(i, 1);
        dispatch.call('change');
        background.updateImagery();
        return;
      }
    }

    if (d.isUserDefined && isTemplateBlocked(d.template())) return;

    layer = rendererTileLayer(context)
      .source(d)
      .projection(context.projection)
      .dimensions(baseLayer.dimensions()
    );

    _overlayLayers.push(layer);
    dispatch.call('change');
    background.updateImagery();
  };


  background.nudge = (d, zoom) => {
    const currSource = baseLayer.source();
    if (currSource) {
      currSource.nudge(d, zoom);
      dispatch.call('change');
      background.updateImagery();
    }
    return background;
  };


  background.offset = function(d) {
    const currSource = baseLayer.source();
    if (!arguments.length) {
      return (currSource && currSource.offset()) || [0, 0];
    }
    if (currSource) {
      currSource.offset(d);
      dispatch.call('change');
      background.updateImagery();
    }
    return background;
  };


  background.brightness = function(d) {
    if (!arguments.length) return _brightness;
    _brightness = d;
    if (context.mode()) dispatch.call('change');
    return background;
  };


  background.contrast = function(d) {
    if (!arguments.length) return _contrast;
    _contrast = d;
    if (context.mode()) dispatch.call('change');
    return background;
  };


  background.saturation = function(d) {
    if (!arguments.length) return _saturation;
    _saturation = d;
    if (context.mode()) dispatch.call('change');
    return background;
  };


  background.sharpness = function(d) {
    if (!arguments.length) return _sharpness;
    _sharpness = d;
    if (context.mode()) dispatch.call('change');
    return background;
  };

  background.invert = function(d) {
    if (!arguments.length) return _invert;
    _invert = d;
    if (context.mode()) dispatch.call('change');
    return background;
  };

  let _loadPromise;

  background.ensureLoaded = () => {
    if (_loadPromise) return _loadPromise;

    return _loadPromise = ensureImageryIndex();
  };

  background.init = () => {
    const loadPromise = background.ensureLoaded();

    // redraw when a heatmap pass arrives, or the reason there isn't one changes
    stravaPass.init(() => context.connection());
    stravaPass.on('change.background', () => dispatch.call('change'));

    const hash = utilStringQs(window.location.hash);
    const requestedBackground = hash.background || hash.layer;
    const lastUsedBackground = prefs('background-last-used');

    return loadPromise.then(imageryIndex => {
      const extent = context.map().extent();
      const validBackgrounds = background.sources(extent).filter(d => d.id !== 'none' && d.id !== 'custom');
      const first = validBackgrounds.length && validBackgrounds[0];
      const isLastUsedValid = !!validBackgrounds.find(d => d.id && d.id === lastUsedBackground);

      let best;
      if (!requestedBackground && extent) {
        const viewArea = extent.area();
        best = validBackgrounds.find(s => {
          if (!s.best() || s.overlay) return false;
          let bbox = turf_bbox(turf_bboxClip(
                { type: 'MultiPolygon', coordinates: [ s.polygon || [extent.polygon()] ] },
                extent.rectangle()));
          let area = geoExtent(bbox.slice(0,2), bbox.slice(2,4)).area();
          return area / viewArea > 0.5; // min visible size: 50% of viewport area
        });
      }

      // Decide which background layer to display
      if (requestedBackground && requestedBackground.indexOf('custom:') === 0) {
        const template = requestedBackground.replace(/^custom:/, '');
        const custom = background.findSource('custom');
        background.baseLayerSource(custom.template(template));
        prefs('background-custom-template', template);
      } else {
        background.baseLayerSource(
          background.findSource(requestedBackground) ||
          best ||
          isLastUsedValid && background.findSource(lastUsedBackground) ||
          background.findSource('Bing') ||
          first ||
          background.findSource('none')
        );
      }

      const locator = imageryIndex.backgrounds.find(d => d.overlay && d.default);
      if (locator) {
        background.toggleOverlayLayer(locator);
      }

      const overlays = (hash.overlays || '').split(',');
      overlays.forEach(overlay => {
        overlay = background.findSource(overlay);
        if (overlay) {
          background.toggleOverlayLayer(overlay);
        }
      });

      if (hash.gpx) {
        const gpx = context.layers().layer('data');
        if (gpx) {
          gpx.url(hash.gpx, '.gpx');
        }
      }

      if (hash.offset) {
        const offset = hash.offset
          .replace(/;/g, ',')
          .split(',')
          .map(n => !isNaN(n) && n);

        if (offset.length === 2) {
          background.offset(geoMetersToOffset(offset));
        }
      }
    })
    .catch(err => {

      console.error(err);

    });
  };


  return utilRebind(background, dispatch, 'on');
}
