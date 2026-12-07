import { debounce } from 'es-toolkit';

import { t } from '../../core/localizer';


export function uiPanelBackground(context) {
    const background = context.background();
    let _currSource = null;
    let _metadata = {};
    const _metadataKeys = [
        'zoom', 'vintage', 'source', 'description', 'resolution', 'accuracy'
    ];

    var debouncedRedraw = debounce(redraw, 250);

    function redraw(selection) {
        var source = background.baseLayerSource();
        if (!source) return;

        if (_currSource?.id !== source.id) {
            _currSource = source;
            _metadata = {};
        }

        selection.text('');

        var list = selection
            .append('ul')
            .attr('class', 'background-info');

        list
            .append('li')
            .call(_currSource.label());

        _metadataKeys.forEach(function(k) {
            list
                .append('li')
                .attr('class', 'background-info-list-' + k)
                .classed('hide', !_metadata[k])
                .call(t.append('info_panels.background.' + k, { suffix: ':' }))
                .append('span')
                .attr('class', 'background-info-span-' + k)
                .text(_metadata[k]);
        });

        debouncedGetMetadata(selection);

        var toggleTiles = context.getDebug('tile') ? 'hide_tiles' : 'show_tiles';

        selection
            .append('a')
            .call(t.append('info_panels.background.' + toggleTiles))
            .attr('href', '#')
            .attr('class', 'button button-toggle-tiles')
            .on('click', function(d3_event) {
                d3_event.preventDefault();
                context.setDebug('tile', !context.getDebug('tile'));
                selection.call(redraw);
            });
    }


    var debouncedGetMetadata = debounce(getMetadata, 250);


    // the tile under the viewport center, when the background is drawn by MapLibre rather than as <img> tiles
    function centerTile() {
        var source = background.baseLayerSource();
        if (!source) return null;
        var z = Math.floor(context.map().zoom() - Math.log2(source.tileSize / 256));
        z = Math.max(source.zoomExtent[0], Math.min(source.zoomExtent[1], z));
        var center = context.map().center();
        var n = Math.pow(2, z);
        var lat = center[1] * Math.PI / 180;
        return [
            Math.floor((center[0] + 180) / 360 * n),
            Math.floor((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n),
            z
        ];
    }

    function getMetadata(selection) {
        var tile = context.container().select('.layer-background img.tile-center');   // tile near viewport center
        var d = tile.empty() ? centerTile() : tile.datum();
        if (!d) return;

        var sourceId = _currSource.id;
        var zoom = (d && d.length >= 3 && d[2]) || Math.floor(context.map().zoom());
        var center = context.map().center();

        // update zoom
        _metadata.zoom = String(zoom);
        selection.selectAll('.background-info-list-zoom')
            .classed('hide', false)
            .selectAll('.background-info-span-zoom')
            .text(_metadata.zoom);

        if (!d) return;

        background.baseLayerSource().getMetadata(center, d, function(err, result) {
            if (err || _currSource.id !== sourceId) return;

            // update vintage
            var vintage = result.vintage;
            _metadata.vintage = (vintage && vintage.range) || t('info_panels.background.unknown');
            selection.selectAll('.background-info-list-vintage')
                .classed('hide', false)
                .selectAll('.background-info-span-vintage')
                .text(_metadata.vintage);

            // update other _metadata
            _metadataKeys.forEach(function(k) {
                if (k === 'zoom' || k === 'vintage') return;  // done already
                var val = result[k];
                _metadata[k] = val;
                selection.selectAll('.background-info-list-' + k)
                    .classed('hide', !val)
                    .selectAll('.background-info-span-' + k)
                    .text(val);
            });
        });
    }


    var panel = function(selection) {
        selection.call(redraw);

        context.map()
            .on('drawn.info-background', function() {
                selection.call(debouncedRedraw);
            })
            .on('move.info-background', function() {
                selection.call(debouncedGetMetadata);
            });

    };

    panel.off = function() {
        context.map()
            .on('drawn.info-background', null)
            .on('move.info-background', null);
    };

    panel.id = 'background';
    panel.label = t.append('info_panels.background.title');
    panel.key = t('info_panels.background.key');


    return panel;
}
