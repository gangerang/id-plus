// Colours for features by their edit history: who last edited them and when

export type ColourBy = 'none' | 'mine' | 'age' | 'recent' | 'editor';
export const COLOUR_BY: ColourBy[] = ['none', 'mine', 'age', 'recent', 'editor'];

export const MINE_COLOUR = '#d16bff';
export const RECENT_COLOUR = '#ff2e88';
export const RECENT_DAYS = [7, 30, 90, 365];

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// last edited within `years` of now, newest first
export const AGE_BUCKETS: { years: number, colour: string }[] = [
    { years: 1, colour: '#1a9850' },
    { years: 3, colour: '#91cf60' },
    { years: 5, colour: '#fee08b' },
    { years: 10, colour: '#fc8d59' },
    { years: Infinity, colour: '#d73027' }
];

export interface EditMeta {
    uid?: string;
    user?: string;
    timestamp?: string;
}

export interface ColourOptions {
    myUID: string | null;
    now: number;
    recentDays: number;
    // for 'editor': colours from editorColours
    editors?: Map<string, string>;
}


export function ageColour(timestamp: string | undefined, now: number): string | null {
    const time = timestamp ? Date.parse(timestamp) : NaN;
    if (isNaN(time)) return null;
    const years = (now - time) / YEAR_MS;
    return AGE_BUCKETS.find(bucket => years < bucket.years)!.colour;
}


// distinct colours for the editors of the most features in view; the rest share OTHER_EDITORS_COLOUR
export const EDITOR_COLOURS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45'];
export const OTHER_EDITORS_COLOUR = '#8c8c8c';

export function editorColours(counts: { uid: string }[]): Map<string, string> {
    return new Map(counts.slice(0, EDITOR_COLOURS.length).map((editor, i) => [editor.uid, EDITOR_COLOURS[i]]));
}


export function editColour(colourBy: ColourBy, entity: EditMeta, options: ColourOptions): string | null {
    if (!entity.uid) return null;
    switch (colourBy) {
        case 'mine':
            return options.myUID && entity.uid === options.myUID ? MINE_COLOUR : null;
        case 'age':
            return ageColour(entity.timestamp, options.now);
        case 'recent': {
            if (entity.uid === options.myUID || !entity.timestamp) return null;
            const days = (options.now - Date.parse(entity.timestamp)) / DAY_MS;
            return days <= options.recentDays ? RECENT_COLOUR : null;
        }
        case 'editor':
            return options.editors?.get(entity.uid) || OTHER_EDITORS_COLOUR;
        default:
            return null;
    }
}


export interface EditorCount {
    uid: string;
    user: string;
    count: number;
}

// the editors of `entities`, most features first
export function editorCounts(entities: EditMeta[]): EditorCount[] {
    const counts = new Map<string, { uid: string, user: string, count: number }>();
    for (const entity of entities) {
        if (!entity.uid) continue;
        const entry = counts.get(entity.uid);
        if (entry) entry.count++;
        else counts.set(entity.uid, { uid: entity.uid, user: entity.user || entity.uid, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.user.localeCompare(b.user));
}
