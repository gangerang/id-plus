import { whatsNewMarkdown } from '../../../modules/ui/whats_new';

describe('whatsNewMarkdown', function () {
    it('drops the title, the introduction and an empty Unreleased section', function () {
        const log = '# iD+ changelog\n\nIntro.\n\n## Unreleased\n\n## 0.2.0 (date)\n\n- A change\n\n## 0.1.0 (date)\n\n- First\n';
        expect(whatsNewMarkdown(log)).toBe('## 0.2.0 (date)\n\n- A change\n\n## 0.1.0 (date)\n\n- First\n');
    });

    it('keeps an Unreleased section that has changes in it', function () {
        const log = '# iD+ changelog\n\n## Unreleased\n\n- Coming\n\n## 0.1.0 (date)\n\n- First\n';
        expect(whatsNewMarkdown(log)).toBe('## Unreleased\n\n- Coming\n\n## 0.1.0 (date)\n\n- First\n');
    });
});
