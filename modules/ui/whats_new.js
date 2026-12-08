import { marked } from 'marked';

import { fileFetcher } from '../core/file_fetcher';
import { t } from '../core/localizer';
import { uiModal } from './modal';


// the changelog without its title and introduction, and without an Unreleased section that has nothing in it yet
export function whatsNewMarkdown(markdown) {
    const sections = markdown.split(/^(?=## )/m).slice(1);
    return sections
        .filter(section => !/^## Unreleased\s*$/.test(section.trim()))
        .join('');
}


export function uiWhatsNew(context) {
    return function() {
        const modal = uiModal(context.container());
        modal.select('.modal').classed('modal-whats-new', true);

        const content = modal.select('.content');
        content
            .append('div')
            .attr('class', 'modal-section')
            .append('h3')
            .call(t.append('whats_new.title'));

        const log = content
            .append('div')
            .attr('class', 'modal-section whats-new-log');

        fileFetcher.get('idplus_changelog')
            .then(data => log.html(marked.parse(whatsNewMarkdown(data.markdown))))
            .catch(() => log.call(t.append('whats_new.unavailable')));
    };
}
