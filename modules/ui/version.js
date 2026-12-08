import { prefs } from '../core/preferences';
import { t } from '../core/localizer';
import { svgIcon } from '../svg/icon';
import { uiTooltip } from './tooltip';
import { uiWhatsNew } from './whats_new';


// these are module variables so they are preserved through a ui.restart()
var sawVersion = null;
var isNewVersion = false;
var isNewUser = false;


export function uiVersion(context) {

    var currVersion = context.version;
    var plusVersion = context.idPlusVersion;

    if (sawVersion === null) {
        var seen = prefs('sawIdPlusVersion');
        isNewUser = !seen;
        isNewVersion = !!seen && seen !== plusVersion;
        prefs('sawIdPlusVersion', plusVersion);
        sawVersion = plusVersion;
    }

    var showWhatsNew = uiWhatsNew(context);

    return function(selection) {
        selection
            .append('a')
            .attr('role', 'button')
            .attr('tabindex', 0)
            .attr('class', 'idplus-version')
            .text('iD+ ' + plusVersion)
            .on('click', function(d3_event) {
                d3_event.preventDefault();
                showWhatsNew();
            })
            .call(uiTooltip()
                .title(() => t.append('version.idplus_tooltip', { version: currVersion }))
                .placement('top')
                .scrollContainer(context.container().select('.main-footer-wrap'))
            );

        // only show new version indicator to users that have used iD+ before
        if (isNewVersion && !isNewUser) {
            selection
                .append('a')
                .attr('class', 'badge')
                .attr('role', 'button')
            .attr('tabindex', 0)
                .on('click', function(d3_event) {
                    d3_event.preventDefault();
                    showWhatsNew();
                })
                .call(svgIcon('#maki-gift'))
                .call(uiTooltip()
                    .title(() => t.append('version.idplus_whats_new', { version: plusVersion }))
                    .placement('top')
                    .scrollContainer(context.container().select('.main-footer-wrap'))
                );
        }
    };
}
