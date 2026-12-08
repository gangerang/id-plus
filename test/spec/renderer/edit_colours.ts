import {
    AGE_BUCKETS, EDITOR_COLOURS, MINE_COLOUR, OTHER_EDITORS_COLOUR, RECENT_COLOUR, ageColour, editColour, editorColours,
    editorCounts
} from '../../../modules/renderer/edit_colours';

const now = Date.parse('2026-12-09T00:00:00Z');
const options = { myUID: '1', now, recentDays: 30 };

describe('edit colours', () => {
    it('colours by age bucket', () => {
        expect(ageColour('2026-06-01T00:00:00Z', now)).toBe(AGE_BUCKETS[0].colour);
        expect(ageColour('2024-06-01T00:00:00Z', now)).toBe(AGE_BUCKETS[1].colour);
        expect(ageColour('2010-01-01T00:00:00Z', now)).toBe(AGE_BUCKETS[4].colour);
        expect(ageColour(undefined, now)).toBeNull();
    });

    it('colours only my features for mine', () => {
        expect(editColour('mine', { uid: '1' }, options)).toBe(MINE_COLOUR);
        expect(editColour('mine', { uid: '2' }, options)).toBeNull();
        expect(editColour('mine', { uid: '1' }, { ...options, myUID: null })).toBeNull();
    });

    it('colours recent edits by others only', () => {
        expect(editColour('recent', { uid: '2', timestamp: '2026-12-01T00:00:00Z' }, options)).toBe(RECENT_COLOUR);
        expect(editColour('recent', { uid: '1', timestamp: '2026-12-01T00:00:00Z' }, options)).toBeNull();
        expect(editColour('recent', { uid: '2', timestamp: '2026-10-01T00:00:00Z' }, options)).toBeNull();
    });

    it('gives the top editors their own colours and the rest one colour', () => {
        const editors = editorColours(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(uid => ({ uid })));
        expect(editColour('editor', { uid: 'a' }, { ...options, editors })).toBe(EDITOR_COLOURS[0]);
        expect(editColour('editor', { uid: 'h' }, { ...options, editors })).toBe(EDITOR_COLOURS[7]);
        expect(editColour('editor', { uid: 'i' }, { ...options, editors })).toBe(OTHER_EDITORS_COLOUR);
        expect(editColour('none', { uid: '42' }, options)).toBeNull();
        expect(editColour('editor', {}, options)).toBeNull();
    });

    it('counts editors, most features first', () => {
        const counts = editorCounts([
            { uid: '1', user: 'a' }, { uid: '2', user: 'b' }, { uid: '2', user: 'b' }, {}
        ]);
        expect(counts).toEqual([{ uid: '2', user: 'b', count: 2 }, { uid: '1', user: 'a', count: 1 }]);
    });
});
