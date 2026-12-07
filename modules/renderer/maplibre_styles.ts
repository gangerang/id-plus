import type {
    ExpressionSpecification, LayerSpecification, SourceSpecification, StyleSpecification
} from 'maplibre-gl';

// MapLibre styles for the background and overlay sources that MapLibre draws.
// Zooms here are MapLibre zooms, one less than iD's.

export const VECTOR_DEFAULT_COLOR = '#e6007e';

// local fonts, so labels need no glyph server
const FONT = ['Helvetica Neue', 'Arial', 'sans-serif'];
const FONT_BOLD = ['Helvetica Neue Bold', 'Arial Bold', 'sans-serif'];
const FONT_ITALIC = ['Helvetica Neue Italic', 'Arial Italic', 'sans-serif'];

const HALO = { 'text-halo-color': 'rgba(255, 255, 255, 0.9)', 'text-halo-width': 1.5 };
const ROUND = { 'line-join': 'round', 'line-cap': 'round' } as const;


function style(sources: Record<string, SourceSpecification>, layers: LayerSpecification[]): StyleSpecification {
    return { version: 8, sources: sources, layers: layers };
}


// iD tile URL templates to MapLibre ones: `{zoom}` to `{z}`, `{-y}` to a TMS scheme, `{switch:a,b}` to several URLs
export function mapLibreTiles(template: string): { tiles: string[], scheme: 'xyz' | 'tms' } {
    let scheme: 'xyz' | 'tms' = 'xyz';
    let url = template.replace(/\{zoom\}/g, '{z}');
    if (/\{[t-]y\}/.test(url)) {
        scheme = 'tms';
        url = url.replace(/\{[t-]y\}/g, '{y}');
    }
    const match = url.match(/\{switch:([^}]+)\}/);
    const tiles = match ? match[1].split(',').map(s => url.replace(match[0], s)) : [url];
    return { tiles: tiles, scheme: scheme };
}


export function rasterStyle(source: SourceSpecification): StyleSpecification {
    return style(
        { raster: source },
        [{ id: 'raster', type: 'raster', source: 'raster', paint: { 'raster-fade-duration': 0 } }]
    );
}


// Any vector tiles, every layer drawn in one colour
export function singleColorStyle(source: SourceSpecification, layerIDs: string[], color: string): StyleSpecification {
    const layers: LayerSpecification[] = [];
    for (const id of layerIDs) {
        layers.push(
            {
                id: id + '-fill', type: 'fill', source: 'vector', 'source-layer': id,
                filter: ['==', ['geometry-type'], 'Polygon'],
                paint: { 'fill-color': color, 'fill-opacity': 0.3 }
            },
            {
                id: id + '-line', type: 'line', source: 'vector', 'source-layer': id,
                filter: ['!=', ['geometry-type'], 'Point'],
                layout: ROUND,
                paint: {
                    'line-color': color, 'line-opacity': 0.9,
                    'line-width': ['case', ['==', ['geometry-type'], 'Polygon'], 1, 2]
                }
            },
            {
                id: id + '-point', type: 'circle', source: 'vector', 'source-layer': id,
                filter: ['==', ['geometry-type'], 'Point'],
                paint: {
                    'circle-color': color, 'circle-opacity': 0.8, 'circle-radius': 3.5,
                    'circle-stroke-color': '#fff', 'circle-stroke-width': 1
                }
            }
        );
    }
    return style({ vector: source }, layers);
}


// Bushwalking oriented style for the OpenStreetMap Shortbread schema:
// water, tracks (fire trails) and paths, with their names
const WATER = '#1f78d1';
const TRACK = '#8c4a12';
const TRACK_CLOSED = '#e08a00';   // motorcar=no
const PATH = '#d7191c';
const PATH_KINDS = ['path', 'footway', 'bridleway', 'steps', 'cycleway'];
const TRACK_WIDTH = 2.5;
const PATH_WIDTH = 1.75;

const isTrack: ExpressionSpecification = ['==', ['get', 'kind'], 'track'];
const isPath: ExpressionSpecification = ['in', ['get', 'kind'], ['literal', PATH_KINDS]];
const isBridge: ExpressionSpecification = ['==', ['get', 'bridge'], true];

export function shortbreadTracksStyle(source: SourceSpecification): StyleSpecification {
    const trackColor: ExpressionSpecification = ['case', ['==', ['get', 'motorcar'], 'no'], TRACK_CLOSED, TRACK];
    const opacity: ExpressionSpecification = ['case', ['==', ['get', 'tunnel'], true], 0.45, 0.95];

    // tracktype: solid for well-made tracks, sparser dashes for rougher ones (dashes are in line widths)
    const grades: [string, ExpressionSpecification, number[] | null][] = [
        ['grade1', ['==', ['get', 'tracktype'], 'grade1'], null],
        ['grade2', ['==', ['get', 'tracktype'], 'grade2'], [12, 3]],
        ['grade4', ['==', ['get', 'tracktype'], 'grade4'], [4, 4]],
        ['grade5', ['==', ['get', 'tracktype'], 'grade5'], [1.5, 4]],
        ['other', ['!', ['in', ['get', 'tracktype'], ['literal', ['grade1', 'grade2', 'grade4', 'grade5']]]], [7, 3.5]]
    ];

    const layers: LayerSpecification[] = [
        {
            id: 'water-polygons', type: 'fill', source: 'osm', 'source-layer': 'water_polygons',
            paint: { 'fill-color': WATER, 'fill-opacity': 0.25 }
        },
        {
            id: 'water-lines', type: 'line', source: 'osm', 'source-layer': 'water_lines',
            layout: ROUND,
            paint: {
                'line-color': WATER, 'line-opacity': 0.9,
                'line-width': ['case', ['==', ['get', 'kind'], 'river'], 2.5, 1.5]
            }
        },
        {
            id: 'bridge-casing', type: 'line', source: 'osm', 'source-layer': 'streets',
            filter: ['all', isBridge, ['any', isTrack, isPath]],
            layout: { 'line-join': 'round', 'line-cap': 'butt' },
            paint: {
                'line-color': '#222', 'line-opacity': 0.8,
                'line-width': ['case', isTrack, TRACK_WIDTH + 4, PATH_WIDTH + 4]
            }
        },
        {
            id: 'bridge-fill', type: 'line', source: 'osm', 'source-layer': 'streets',
            filter: ['all', isBridge, ['any', isTrack, isPath]],
            layout: { 'line-join': 'round', 'line-cap': 'butt' },
            paint: { 'line-color': '#fff', 'line-width': ['case', isTrack, TRACK_WIDTH + 2, PATH_WIDTH + 2] }
        },
        ...grades.map(([name, filter, dash]): LayerSpecification => ({
            id: 'tracks-' + name, type: 'line', source: 'osm', 'source-layer': 'streets',
            filter: ['all', isTrack, filter],
            layout: ROUND,
            paint: {
                'line-color': trackColor, 'line-opacity': opacity, 'line-width': TRACK_WIDTH,
                ...(dash ? { 'line-dasharray': dash.map(d => d / TRACK_WIDTH) } : {})
            }
        })),
        {
            id: 'paths', type: 'line', source: 'osm', 'source-layer': 'streets',
            filter: isPath,
            layout: ROUND,
            paint: {
                'line-color': PATH, 'line-opacity': opacity, 'line-width': PATH_WIDTH,
                'line-dasharray': [3 / PATH_WIDTH, 3 / PATH_WIDTH]
            }
        },
        lineLabels('track-labels', 'street_labels', isTrack, TRACK),
        lineLabels('path-labels', 'street_labels', isPath, PATH),
        lineLabels('water-labels', 'water_lines_labels', true, WATER)
    ];
    return style({ osm: source }, layers);
}


function lineLabels(id: string, sourceLayer: string, filter: ExpressionSpecification | boolean, color: string): LayerSpecification {
    return {
        id: id, type: 'symbol', source: 'osm', 'source-layer': sourceLayer,
        minzoom: 13,
        filter: filter === true ? ['has', 'name'] : ['all', ['has', 'name'], filter as ExpressionSpecification],
        layout: {
            'symbol-placement': 'line',
            'text-field': ['get', 'name'],
            'text-font': FONT_BOLD,
            'text-size': 11,
            'text-max-angle': 30,
            'symbol-spacing': 300
        },
        paint: { 'text-color': color, ...HALO }
    };
}


// Features for walkers in the OpenStreetMap Shortbread schema: points of interest with icons,
// place and lake names, land cover outlines, dams and car parks
const POI_BLUE = '#1565c0';
const POI_GREEN = '#2e7d32';
const POI_VIEW = '#c2185b';
const POI_HISTORIC = '#795548';
const POI_TOWER = '#6a1b9a';
const RAIL = '#424242';

// name of a style image: a white icon from iD's sprites on a coloured circle, see `rendererMapLibreIcon`
export function poiImageName(icon: string, color: string) {
    return `poi|${icon}|${color}`;
}

export const POI_IMAGES: [string, string][] = [
    ['temaki-binoculars', POI_VIEW],
    ['temaki-info_board', POI_BLUE],
    ['maki-information', POI_BLUE],
    ['maki-campsite', POI_GREEN],
    ['temaki-hut', POI_GREEN],
    ['maki-picnic-site', POI_GREEN],
    ['maki-toilet', POI_BLUE],
    ['maki-shelter', POI_GREEN],
    ['maki-drinking-water', POI_BLUE],
    ['maki-parking', POI_BLUE],
    ['maki-observation-tower', POI_TOWER],
    ['temaki-tower', POI_TOWER],
    ['temaki-ruins', POI_HISTORIC],
    ['maki-monument', POI_HISTORIC],
    ['maki-rail', RAIL]
];

const img = (icon: string, color: string) => poiImageName(icon, color);

const POI_ICON: ExpressionSpecification = ['case',
    ['==', ['get', 'tourism'], 'viewpoint'], img('temaki-binoculars', POI_VIEW),
    ['all', ['==', ['get', 'tourism'], 'information'], ['in', ['get', 'information'], ['literal', ['board', 'map']]]],
    img('temaki-info_board', POI_BLUE),
    ['==', ['get', 'tourism'], 'information'], img('maki-information', POI_BLUE),
    ['==', ['get', 'tourism'], 'camp_site'], img('maki-campsite', POI_GREEN),
    ['in', ['get', 'tourism'], ['literal', ['alpine_hut', 'wilderness_hut']]], img('temaki-hut', POI_GREEN),
    ['any', ['==', ['get', 'tourism'], 'picnic_site'], ['==', ['get', 'leisure'], 'picnic_table']], img('maki-picnic-site', POI_GREEN),
    ['==', ['get', 'amenity'], 'toilets'], img('maki-toilet', POI_BLUE),
    ['==', ['get', 'amenity'], 'shelter'], img('maki-shelter', POI_GREEN),
    ['==', ['get', 'amenity'], 'drinking_water'], img('maki-drinking-water', POI_BLUE),
    ['==', ['get', 'amenity'], 'parking'], img('maki-parking', POI_BLUE),
    ['all', ['==', ['get', 'man_made'], 'tower'], ['==', ['get', 'tower:type'], 'observation']], img('maki-observation-tower', POI_TOWER),
    ['==', ['get', 'man_made'], 'tower'], img('temaki-tower', POI_TOWER),
    ['==', ['get', 'historic'], 'ruins'], img('temaki-ruins', POI_HISTORIC),
    ['has', 'historic'], img('maki-monument', POI_HISTORIC),
    ''
];

const POI_COLOR: ExpressionSpecification = ['case',
    ['==', ['get', 'tourism'], 'viewpoint'], POI_VIEW,
    ['any', ['==', ['get', 'tourism'], 'camp_site'], ['in', ['get', 'tourism'], ['literal', ['alpine_hut', 'wilderness_hut', 'picnic_site']]],
        ['==', ['get', 'amenity'], 'shelter'], ['==', ['get', 'leisure'], 'picnic_table']], POI_GREEN,
    ['==', ['get', 'man_made'], 'tower'], POI_TOWER,
    ['has', 'historic'], POI_HISTORIC,
    POI_BLUE
];

const LAND_COLOR: ExpressionSpecification = ['match', ['get', 'kind'],
    ['forest', 'wood'], '#2e7d32',
    ['scrub', 'heath'], '#6b8e23',
    ['grass', 'grassland', 'meadow'], '#8bc34a',
    ['bare_rock', 'scree', 'shingle'], '#757575',
    ['sand', 'beach'], '#c9a227',
    ['marsh', 'swamp', 'bog', 'wetland', 'wet_meadow', 'reedbed', 'saltmarsh', 'mud', 'tidalflat'], '#00897b',
    'rgba(0, 0, 0, 0)'
];
const LAND_KINDS: ExpressionSpecification = ['in', ['get', 'kind'], ['literal', [
    'forest', 'wood', 'scrub', 'heath', 'grass', 'grassland', 'meadow', 'bare_rock', 'scree', 'shingle', 'sand', 'beach',
    'marsh', 'swamp', 'bog', 'wetland', 'wet_meadow', 'reedbed', 'saltmarsh', 'mud', 'tidalflat'
]]];

const PLACE_SIZE: ExpressionSpecification = ['match', ['get', 'kind'],
    'city', 15, 'town', 14, 'village', 13, ['suburb', 'hamlet', 'island'], 12,
    ['locality', 'neighbourhood', 'islet'], 11, ['isolated_dwelling', 'farm'], 10,
    0
];

const RAIL_KINDS = ['station', 'halt', 'railway_station', 'train_station'];

export function shortbreadFeaturesStyle(source: SourceSpecification): StyleSpecification {
    const iconLayout = {
        'icon-size': 1,
        'icon-padding': 1,
        'text-font': FONT_BOLD,
        'text-size': 11,
        'text-anchor': 'left' as const,
        'text-offset': [1.1, 0] as [number, number],
        'text-optional': true,
        'text-max-width': 9
    };

    const layers: LayerSpecification[] = [
        {
            id: 'land-fill', type: 'fill', source: 'osm', 'source-layer': 'land', minzoom: 11,
            filter: LAND_KINDS,
            paint: { 'fill-color': LAND_COLOR, 'fill-opacity': 0.08 }
        },
        {
            id: 'land-outline', type: 'line', source: 'osm', 'source-layer': 'land', minzoom: 11,
            filter: LAND_KINDS,
            paint: { 'line-color': LAND_COLOR, 'line-opacity': 0.7, 'line-width': 1 }
        },
        {
            id: 'parking-fill', type: 'fill', source: 'osm', 'source-layer': 'sites',
            filter: ['==', ['get', 'kind'], 'parking'],
            paint: { 'fill-color': POI_BLUE, 'fill-opacity': 0.1, 'fill-outline-color': POI_BLUE }
        },
        {
            id: 'dam-polygons', type: 'fill', source: 'osm', 'source-layer': 'dam_polygons',
            paint: { 'fill-color': '#555', 'fill-opacity': 0.9, 'fill-outline-color': '#333' }
        },
        {
            id: 'dam-lines', type: 'line', source: 'osm', 'source-layer': 'dam_lines',
            paint: { 'line-color': '#333', 'line-opacity': 0.9, 'line-width': 3 }
        },
        // car parks have the lowest priority, so they give way to other icons
        {
            id: 'parking-icons', type: 'symbol', source: 'osm', 'source-layer': 'sites', minzoom: 12,
            filter: ['==', ['get', 'kind'], 'parking'],
            layout: { 'icon-image': img('maki-parking', POI_BLUE), 'icon-padding': 2 }
        },
        {
            id: 'stations', type: 'symbol', source: 'osm', 'source-layer': 'public_transport', minzoom: 11,
            filter: ['in', ['get', 'kind'], ['literal', RAIL_KINDS]],
            layout: { ...iconLayout, 'icon-image': img('maki-rail', RAIL), 'text-field': ['step', ['zoom'], '', 13, ['coalesce', ['get', 'name'], '']] },
            paint: { 'text-color': RAIL, ...HALO }
        },
        {
            id: 'pois', type: 'symbol', source: 'osm', 'source-layer': 'pois', minzoom: 11,
            filter: ['!=', POI_ICON, ''],
            layout: { ...iconLayout, 'icon-image': POI_ICON, 'text-field': ['step', ['zoom'], '', 13, ['coalesce', ['get', 'name'], '']] },
            paint: { 'text-color': POI_COLOR, ...HALO }
        },
        {
            id: 'lake-labels', type: 'symbol', source: 'osm', 'source-layer': 'water_polygons_labels', minzoom: 11,
            filter: ['has', 'name'],
            layout: { 'text-field': ['get', 'name'], 'text-font': FONT_ITALIC, 'text-size': 11, 'text-max-width': 8 },
            paint: { 'text-color': WATER, ...HALO }
        },
        {
            id: 'place-labels', type: 'symbol', source: 'osm', 'source-layer': 'place_labels',
            filter: ['all', ['has', 'name'], ['>', PLACE_SIZE, 0]],
            layout: { 'text-field': ['get', 'name'], 'text-font': FONT_BOLD, 'text-size': PLACE_SIZE, 'text-max-width': 8 },
            paint: { 'text-color': '#222', ...HALO }
        }
    ];
    return style({ osm: source }, layers);
}


// Elevation

export function demSource(tiles: string[], encoding: 'mapbox' | 'terrarium', tileSize: number, minzoom: number, maxzoom: number): SourceSpecification {
    return { type: 'raster-dem', tiles: tiles, encoding: encoding, tileSize: tileSize, minzoom: minzoom, maxzoom: maxzoom };
}


function hillshadeLayer(overlay: boolean): LayerSpecification {
    return {
        id: 'hillshade', type: 'hillshade', source: 'dem',
        paint: {
            'hillshade-method': 'combined',
            'hillshade-exaggeration': overlay ? 0.5 : 0.6,
            'hillshade-shadow-color': overlay ? '#6e6658' : '#473b24',
            'hillshade-highlight-color': overlay ? '#ffffff' : 'rgba(255, 255, 255, 0.6)',
            'hillshade-accent-color': overlay ? '#b4ac9c' : 'rgba(0, 0, 0, 0.3)'
        }
    };
}


// Opaque shading on white. Over a background it is multiplied with it (see `rendererMapLibreRender`),
// so white leaves the background as it is and the shading darkens it; with no background it is a light relief map.
export function hillshadeStyle(dem: SourceSpecification): StyleSpecification {
    return style({ dem: dem }, [
        { id: 'background', type: 'background', paint: { 'background-color': '#ffffff' } },
        hillshadeLayer(true)
    ]);
}


// hillshade over elevation colours, as a basemap
export function terrainStyle(dem: SourceSpecification): StyleSpecification {
    return style({ dem: dem }, [
        { id: 'background', type: 'background', paint: { 'background-color': '#f2efe6' } },
        {
            id: 'relief', type: 'color-relief', source: 'dem',
            paint: {
                'color-relief-opacity': 0.7,
                'color-relief-color': ['interpolate', ['linear'], ['elevation'],
                    0, '#b5d0a4',
                    200, '#cfe0ab',
                    500, '#ebe6b5',
                    800, '#e9d3a2',
                    1100, '#dcb994',
                    1500, '#c8a487',
                    2200, '#f2f2f2'
                ]
            }
        },
        hillshadeLayer(false)
    ]);
}


// contour lines made from elevation tiles in the browser, by maplibre-contour
export function contourStyle(tilesURL: string, maxzoom: number): StyleSpecification {
    const major: ExpressionSpecification = ['>', ['get', 'level'], 0];
    return style(
        { contours: { type: 'vector', tiles: [tilesURL], maxzoom: maxzoom } },
        [
            {
                id: 'contour-lines', type: 'line', source: 'contours', 'source-layer': 'contours',
                paint: {
                    'line-color': '#9c5a2c',
                    'line-opacity': ['case', major, 0.85, 0.55],
                    'line-width': ['case', major, 1.2, 0.6]
                }
            },
            {
                id: 'contour-labels', type: 'symbol', source: 'contours', 'source-layer': 'contours',
                filter: major,
                layout: {
                    'symbol-placement': 'line',
                    'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'],
                    'text-font': FONT,
                    'text-size': 10,
                    'symbol-spacing': 350
                },
                paint: { 'text-color': '#7a4220', ...HALO }
            }
        ]
    );
}

// metres between minor and major contours, by MapLibre zoom
export const CONTOUR_THRESHOLDS: Record<number, [number, number]> = {
    9: [200, 1000],
    10: [100, 500],
    11: [50, 250],
    12: [50, 250],
    13: [20, 100],
    14: [10, 50]
};


// Strava heatmap tiles are gray, their brightness from 0 to 255 picking one of 256 colours. Read as elevation
// data with only the red channel, the brightness is the elevation, which `color-relief` colours.
export function heatmapStyle(tiles: string[], maxzoom: number, colors: string[]): StyleSpecification {
    const stops: (number | string)[] = [];
    for (let v = 0; v <= 255; v = v === 248 ? 255 : v + 8) stops.push(v, colors[v]);
    return style(
        {
            heat: {
                type: 'raster-dem', tiles: tiles, tileSize: 512, maxzoom: maxzoom,
                encoding: 'custom', redFactor: 1, greenFactor: 0, blueFactor: 0, baseShift: 0
            }
        },
        [{
            id: 'heat',
            type: 'color-relief',
            source: 'heat',
            paint: {
                'color-relief-color': ['interpolate', ['linear'], ['elevation'], ...stops] as ExpressionSpecification,
                'color-relief-opacity': 0.9
            }
        }]
    );
}
