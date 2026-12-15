import { debounce } from 'es-toolkit';
import { descending as d3_descending, ascending as d3_ascending } from 'd3-array';
import {
    select as d3_select
} from 'd3-selection';

import { t, localizer } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import { uiTooltip } from '../tooltip';
import { uiSection } from '../section';
import { uiSettingsCustomSource } from '../settings/custom_source';
import { HEATMAP_ACTIVITIES } from '../../renderer/background_source';
import { HEATMAP_PALETTES } from '../../renderer/heatmap_palettes';
import { stravaPass } from '../../renderer/strava_pass';

export function uiSectionOverlayList(context) {

    var section = uiSection('overlay-list', context)
        .label(() => t.append('background.overlays'))
        .disclosureContent(renderDisclosureContent);

    var _overlayList = d3_select(null);

    var _settingsCustomSource = uiSettingsCustomSource(context)
        .on('change', function() {
            _overlayList.selectAll('li').remove();
            section.reRender();
        });

    function setTooltips(selection) {
        selection.each(function(d, i, nodes) {
            var item = d3_select(this).select('label');
            var span = item.select('span');
            var placement = (i < nodes.length / 2) ? 'bottom' : 'top';
            var description = d.description();
            var isOverflowing = (span.property('clientWidth') !== span.property('scrollWidth'));

            item.call(uiTooltip().destroyAny);

            if (description || isOverflowing) {
                item.call(uiTooltip()
                    .placement(placement)
                    .title(() => description || d.name())
                );
            }
        });
    }

    function updateLayerSelections(selection) {
        function active(d) {
            return context.background().showsLayer(d);
        }

        function disabled(d) {
            return d.isLocatorOverlay() && context.background().isLocatorOverlayDisabled();
        }

        selection.selectAll('li')
            .classed('active', active)
            .call(setTooltips)
            .selectAll('input')
            .property('checked', active)
            .property('disabled', disabled);

        // under a Strava heatmap that's on, why it isn't showing: not signed in, too few changesets, and so on
        selection.selectAll('li')
            .filter(isHeatmap)
            .each(function(d) {
                const problem = active(d) ? stravaPass.problem() : null;
                const note = d3_select(this).selectAll('.heatmap-pass-problem')
                    .data(problem ? [problem] : []);
                note.exit().remove();
                note.enter()
                    .append('div')
                    .attr('class', 'heatmap-pass-problem')
                    .merge(note)
                    .text(p => t(p.key, p.params));
            });
    }


    function chooseOverlay(d3_event, d) {
        d3_event.preventDefault();
        context.background().toggleOverlayLayer(d);
        _overlayList.call(updateLayerSelections);
        document.activeElement.blur();
    }

    function drawListItems(layerList, type, change, filter) {
        var sources = context.background()
            .sources(context.map().extent(), context.map().zoom(), true)
            .filter(filter);

        var layerLinks = layerList.selectAll('li')
            .data(sources, function(d) { return d.name(); });

        layerLinks.exit()
            .remove();

        var enter = layerLinks.enter()
            .append('li')
            .classed('layer-custom', function(d) { return d.isUserDefined; });

        var label = enter
            .append('label');

        label
            .append('input')
            .attr('type', type)
            .attr('name', 'layers')
            .on('change', change);

        label
            .append('span')
            .each(function(d) {
                if (isHeatmap(d)) {
                    renderHeatmapOptions(d3_select(this), d);
                } else {
                    d.label()(d3_select(this));
                }
            });

        enter.filter(function(d) { return d.isUserDefined; })
            .append('button')
            .attr('class', 'layer-browse')
            .call(uiTooltip()
                .title(() => t.append('settings.custom_source.edit'))
                .placement((localizer.textDirection() === 'rtl') ? 'right' : 'left')
            )
            .on('click', function(d3_event, d) {
                d3_event.preventDefault();
                context.container()
                    .call(_settingsCustomSource.source(d));
            })
            .call(svgIcon('#iD-icon-more'));


        layerList.selectAll('li')
            .sort(sortSources);

        layerList
            .call(updateLayerSelections);


        function sortSources(a, b) {
            return a.isUserDefined && !b.isUserDefined ? -1
                : b.isUserDefined && !a.isUserDefined ? 1
                : a.best() && !b.best() ? -1
                : b.best() && !a.best() ? 1
                : d3_descending(a.area(), b.area()) || d3_ascending(a.name(), b.name()) || 0;
        }
    }

    function isHeatmap(d) {
        return !d.isUserDefined && d.mapStyle && d.mapStyle() === 'heatmap';
    }


    // A Strava heatmap's name, then selects for its sport and colour, like the dates of dated imagery
    function renderHeatmapOptions(selection, d) {
        selection.append('span').text(d.name() + ' ');
        const choices = [
            ['activity', HEATMAP_ACTIVITIES],
            ['palette', Object.keys(HEATMAP_PALETTES)]
        ];
        for (const [option, values] of choices) {
            selection.append('select')
                .attr('class', `heatmap-${option}`)
                .attr('aria-label', t(`background.heatmap.${option}.label`))
                .on('change', function(d3_event) {
                    d.heatmapOptions({ ...d.heatmapOptions(), [option]: this.value });
                    if (!context.background().showsLayer(d)) {
                        chooseOverlay(d3_event, d);
                    }
                    context.map().pan([0, 0]);
                })
                .selectAll('option')
                .data(values)
                .enter()
                .append('option')
                .attr('value', value => value)
                .property('selected', value => d.heatmapOptions()[option] === value)
                .text(value => t(`background.heatmap.${option}.${value}`));
            selection.append('span').text(' ');
        }
    }


    function renderDisclosureContent(selection) {

        var container = selection.selectAll('.layer-overlay-list')
            .data([0]);

        _overlayList = container.enter()
            .append('ul')
            .attr('class', 'layer-list layer-overlay-list')
            .merge(container);

        _overlayList
            .call(drawListItems, 'checkbox', chooseOverlay, function(d) { return !d.isHidden() && d.overlay; });

        selection.selectAll('.add-custom-source')
            .data([0])
            .enter()
            .append('button')
            .attr('class', 'add-custom-source')
            .on('click', function(d3_event) {
                d3_event.preventDefault();
                context.container()
                    .call(_settingsCustomSource.source(null).overlay(true));
            })
            .call(svgIcon('#iD-icon-plus', 'inline'))
            .append('span')
            .call(t.append('settings.custom_source.add_overlay'));
    }

    context.background()
        .on('change.overlay_list', () => {
            // if the overlays change due to a keyboard shortcut or
            // automatic update, then rerender.
            _overlayList.call(updateLayerSelections);
        });

    context.map()
        .on('move.overlay_list',
            debounce(function() {
                // layers in-view may have changed due to map move
                window.requestIdleCallback(section.reRender);
            }, 1000)
        );

    return section;
}
