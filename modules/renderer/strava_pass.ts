import { dispatch as d3_dispatch } from 'd3-dispatch';

import { prefs } from '../core/preferences';
import { utilRebind } from '../util/rebind';
import { stravaHeatUrl } from '../../config/id.js';

// A pass for the Strava heatmap server. The server checks the user's OpenStreetMap sign-in and changeset count,
// then hands out a pass that's good for some hours; heatmap tile URLs carry it in place of `{strava_pass}`.

export type StravaPassState =
    | { state: 'ok' }
    | { state: 'signed_out' }
    | { state: 'loading' }
    | { state: 'refused', reason: string, changesets?: number, needed?: number }
    | { state: 'error' };

interface Stored { pass: string, expires: number, tokenTail: string }

interface OsmConnection {
    authenticated(): boolean;
    getAccessToken(): string | null;
    on(type: string, fn: (() => void) | null): unknown;
}

const PREF = 'strava-heat-pass';
const RENEW_BEFORE_MS = 30 * 60_000;    // renew this long before a pass runs out
const RETRY_MS = 60_000;                // after the server couldn't be reached

const dispatch = d3_dispatch('change');
let _connection: (() => OsmConnection | null | undefined) | null = null;    // set by init()
let _stored: Stored | null = readStored();
let _status: StravaPassState = { state: 'loading' };
let _inflight: Promise<void> | null = null;
let _timer: ReturnType<typeof setTimeout> | null = null;
let _wasAuthenticated: boolean | null = null;


function readStored(): Stored | null {
    try {
        const stored = JSON.parse(prefs(PREF) || 'null');
        return stored && typeof stored.pass === 'string' && typeof stored.expires === 'number' ? stored : null;
    } catch {
        return null;
    }
}

function store(stored: Stored | null) {
    _stored = stored;
    prefs(PREF, stored ? JSON.stringify(stored) : null);
}

// the end of the access token, so a pass isn't reused after someone else signs in on this browser
const tokenTail = (token: string) => token.slice(-8);

function setStatus(status: StravaPassState) {
    if (JSON.stringify(status) === JSON.stringify(_status)) return;
    _status = status;
    dispatch.call('change');
}

function schedule(ms: number) {
    if (_timer) clearTimeout(_timer);
    _timer = setTimeout(() => { _timer = null; stravaPass.refresh(); }, Math.max(ms, 1000));
}

function validStored(token: string | null): Stored | null {
    if (!_stored || !token || _stored.tokenTail !== tokenTail(token)) return null;
    return _stored.expires - RENEW_BEFORE_MS > Date.now() ? _stored : null;
}

async function fetchPass(token: string) {
    try {
        const res = await fetch(`${stravaHeatUrl}/auth`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
        const body = await res.json().catch(() => ({}));
        if (res.ok && typeof body.pass === 'string') {
            const expires = Date.parse(body.expires);
            store({ pass: body.pass, expires, tokenTail: tokenTail(token) });
            schedule(expires - RENEW_BEFORE_MS - Date.now());
            setStatus({ state: 'ok' });
        } else if (res.status === 401) {
            store(null);
            setStatus({ state: 'signed_out' });
        } else if (res.status === 403) {
            store(null);
            setStatus({ state: 'refused', reason: body.reason ?? 'closed', changesets: body.changesets, needed: body.needed });
        } else {
            setStatus({ state: 'error' });
            schedule(RETRY_MS);
        }
    } catch {
        setStatus({ state: 'error' });
        schedule(RETRY_MS);
    }
}


export const stravaPass = utilRebind({

    // Starts following the OpenStreetMap sign-in, which comes and goes
    init(connection: () => OsmConnection | null | undefined) {
        _connection = connection;
        connection()?.on('change.strava-pass', () => {
            const authenticated = !!connection()?.authenticated();
            if (authenticated !== _wasAuthenticated) stravaPass.refresh();
        });
        stravaPass.refresh();
    },

    // whether this build has a heatmap server at all
    available(): boolean {
        return !!stravaHeatUrl;
    },

    // The pass, or null while there's none; asking starts getting one
    current(): string | null {
        const token = _connection?.()?.getAccessToken() ?? null;
        const stored = validStored(token);
        if (stored) return stored.pass;
        if (!_connection) return null;     // too early to tell who's signed in
        // signed out and refused only change with the sign-in, which init() follows
        const settled = _status.state === 'signed_out' || _status.state === 'refused';
        if (!_inflight && !_timer && !settled) stravaPass.refresh();
        return null;
    },

    status(): StravaPassState {
        return _status;
    },

    // The reason there's no heatmap, as a string key and its replacements, or null when it's working
    problem(): { key: string, params?: Record<string, unknown> } | null {
        const status = _status;
        if (status.state === 'ok' || validStored(_connection?.()?.getAccessToken() ?? null)) return null;
        if (status.state !== 'refused') return { key: `background.heatmap.pass.${status.state}` };
        if (status.reason === 'changesets') {
            return { key: 'background.heatmap.pass.changesets', params: { count: status.changesets ?? 0, needed: status.needed ?? 0 } };
        }
        if (status.reason === 'osm_blocked') return { key: 'background.heatmap.pass.osm_blocked' };
        return { key: 'background.heatmap.pass.closed' };
    },

    // Gets a pass if there's no good one. Safe to call often: it does nothing while one is coming.
    refresh(): Promise<void> {
        if (_inflight) return _inflight;
        if (!_connection) return Promise.resolve();     // init() will
        const connection = _connection();
        const authenticated = !!connection?.authenticated();
        _wasAuthenticated = authenticated;
        const token = authenticated ? connection!.getAccessToken() : null;

        if (!stravaHeatUrl || !token) {
            store(null);
            setStatus({ state: 'signed_out' });
            return Promise.resolve();
        }
        const stored = validStored(token);
        if (stored) {
            schedule(stored.expires - RENEW_BEFORE_MS - Date.now());
            if (_status.state !== 'ok') setStatus({ state: 'ok' });
            return Promise.resolve();
        }

        setStatus({ state: 'loading' });
        _inflight = fetchPass(token).finally(() => { _inflight = null; });
        return _inflight;
    },

    // for tests
    reset() {
        if (_timer) clearTimeout(_timer);
        _timer = null;
        _inflight = null;
        _wasAuthenticated = null;
        _connection = null;
        store(null);
        _status = { state: 'loading' };
    }

}, dispatch, 'on');
