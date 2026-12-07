import { prefs } from '../../core/preferences';
import { t } from '../../core/localizer';
import { uiTooltip } from '../tooltip';
import { uiSection } from '../section';

export const DATA_ZOOMS = [14, 15, 16];


// The zoom from which OpenStreetMap data loads and can be edited
export function uiSectionDataZoom(context) {
    const section = uiSection('data-zoom', context)
        .label(() => t.append('map_data.data_zoom.title'))
        .disclosureContent(renderDisclosureContent);

    function renderDisclosureContent(selection) {
        let container = selection.selectAll('.layer-list.data-zoom-list')
            .data([0]);
        container = container.enter()
            .append('ul')
            .attr('class', 'layer-list data-zoom-list')
            .merge(container);

        const items = container.selectAll('li')
            .data(DATA_ZOOMS);

        const enter = items.enter()
            .append('li')
            .append('label')
            .call(uiTooltip()
                .title(() => t.append('map_data.data_zoom.tooltip'))
                .placement('top')
            );

        enter.append('input')
            .attr('type', 'radio')
            .attr('name', 'data-zoom')
            .on('change', (d3_event, zoom) => {
                prefs('map-data.zoom', String(zoom));
                context.minEditableZoom(zoom);
                context.map().pan([0, 0]);
                section.reRender();
            });

        enter.append('span')
            .text(zoom => t('map_data.data_zoom.zoom', { zoom }));

        container.selectAll('li')
            .classed('active', zoom => zoom === context.minEditableZoom())
            .select('input')
            .property('checked', zoom => zoom === context.minEditableZoom());
    }

    return section;
}
