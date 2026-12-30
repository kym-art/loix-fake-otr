// Outils partagés par les tests : faux Blobs en mémoire et session d'administration.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { handleAdminApi } from '../netlify/functions/lib/admin-handler.mjs';

// Reproduit la partie de l'API Netlify Blobs utilisée par le site, y compris les écritures
// conditionnelles (onlyIfMatch / onlyIfNew). Les valeurs sont stockées sérialisées, comme en réel.
export function createFakeBlobs(initial = {}) {
    const entries = new Map();
    let revision = 0;
    const put = (key, value) => {
        revision += 1;
        entries.set(key, { body: JSON.stringify(value), etag: `"${revision}"` });
    };
    for (const [key, value] of Object.entries(initial)) put(key, value);
    const writes = [];
    return {
        writes,
        value: (key) => (entries.has(key) ? JSON.parse(entries.get(key).body) : null),
        async getWithMetadata(key) {
            await new Promise(setImmediate);
            const entry = entries.get(key);
            return entry ? { data: JSON.parse(entry.body), etag: entry.etag, metadata: {} } : null;
        },
        async setJSON(key, value, { onlyIfMatch, onlyIfNew } = {}) {
            await new Promise(setImmediate);
            if (onlyIfNew && entries.has(key)) return { modified: false };
            if (onlyIfMatch && entries.get(key)?.etag !== onlyIfMatch) return { modified: false };
            put(key, value);
            writes.push(key);
            return { modified: true, etag: entries.get(key).etag };
        },
    };
}

// Crée un article par le vrai chemin de l'administration : connexion, puis action « create ».
export async function createThroughAdmin(store, article) {
    const env = {
        ADMIN_PASSWORD: randomBytes(24).toString('base64url'),
        SESSION_SECRET: randomBytes(32).toString('base64url'),
    };
    const post = (action, payload, cookie) => handleAdminApi(
        new Request(`http://localhost/.netlify/functions/admin-api?action=${action}`, {
            method: 'POST',
            headers: {
                origin: 'http://localhost',
                'x-admin-request': '1',
                'content-type': 'application/json',
                ...(cookie ? { cookie } : {}),
            },
            body: JSON.stringify(payload),
        }),
        store,
        env,
        'helpers',
    );
    const login = await post('login', { password: env.ADMIN_PASSWORD });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    const response = await post('create', article, cookie);
    assert.equal(response.status, 201);
    return (await response.json()).article;
}
