import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createMemoryStore } from '../netlify/functions/lib/content-store.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';
import { handleAdminApi, handleAdminPage } from '../netlify/functions/lib/admin-handler.mjs';
import { renderPublicPage } from '../netlify/functions/lib/site-renderer.mjs';

const env = {
    ADMIN_PASSWORD: randomBytes(24).toString('base64url'),
    SESSION_SECRET: randomBytes(32).toString('base64url'),
};
const endpoint = 'http://localhost/.netlify/functions/admin-api';

function request(action, { method = 'POST', payload = {}, cookie, origin = 'http://localhost', header = true } = {}) {
    const headers = { origin };
    if (header) headers['x-admin-request'] = '1';
    if (cookie) headers.cookie = cookie;
    if (method !== 'GET') {
        headers['content-type'] = 'application/json';
        return new Request(`${endpoint}?action=${action}`, {
            method,
            headers,
            body: JSON.stringify(payload),
        });
    }
    return new Request(`${endpoint}?action=${action}`, { method, headers });
}

async function login(store, ip = '127.0.0.1') {
    const response = await handleAdminApi(request('login', {
        payload: { password: env.ADMIN_PASSWORD },
    }), store, env, ip);
    assert.equal(response.status, 200);
    const setCookie = response.headers.get('set-cookie');
    return { response, cookie: setCookie.split(';', 1)[0] };
}

test('missing configuration disables the admin page and every admin API action', async () => {
    const store = createMemoryStore(seedArticles);
    const missingPage = await handleAdminPage({});
    assert.equal(missingPage.status, 503);
    assert.match(await missingPage.text(), /ADMIN_PASSWORD/);
    assert.equal((await handleAdminPage({ SESSION_SECRET: env.SESSION_SECRET })).status, 503);
    assert.equal((await handleAdminApi(request('login'), store, {}, 'missing-config')).status, 503);
    assert.equal((await handleAdminApi(request('status', { method: 'GET' }), store, {
        ADMIN_PASSWORD: env.ADMIN_PASSWORD,
    }, 'missing-secret')).status, 503);
    assert.equal((await handleAdminApi(request('status', { method: 'GET' }), store, {
        ADMIN_PASSWORD: env.ADMIN_PASSWORD,
        SESSION_SECRET: 'too-short',
    }, 'short-secret')).status, 503);
    assert.equal((await handleAdminApi(request('list', { method: 'GET' }), store, {}, 'missing-config')).status, 503);
    for (const action of ['create', 'update', 'delete', 'reorder', 'logout']) {
        assert.equal((await handleAdminApi(request(action), store, {}, 'missing-config')).status, 503);
    }
});

test('authentication, origin checks, CRUD, ordering, validation and output escaping', async () => {
    const store = createMemoryStore(seedArticles);
    const adminPage = handleAdminPage(env);
    assert.equal(adminPage.status, 200);
    assert.equal(adminPage.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(await adminPage.text(), /<meta name="robots" content="noindex, nofollow">/);
    const unauthenticatedList = await handleAdminApi(request('list', {
        method: 'GET',
    }), store, env, 'crud');
    assert.equal(unauthenticatedList.status, 401);

    for (const action of ['create', 'update', 'delete', 'reorder', 'logout']) {
        const unauthenticated = await handleAdminApi(request(action, {
            payload: { section: 'actualites', title: 'Nouvelle note', date: '2026-12-19', text: 'Contenu informatif.' },
        }), store, env, 'crud');
        assert.equal(unauthenticated.status, 401);
    }
    const unauthenticatedForeignWrite = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Nouvelle note', date: '2026-12-19', text: 'Contenu informatif.' },
        origin: 'https://other.invalid',
    }), store, env, 'crud');
    assert.equal(unauthenticatedForeignWrite.status, 401);

    const badOrigin = await handleAdminApi(request('login', {
        payload: { password: env.ADMIN_PASSWORD },
        origin: 'https://other.invalid',
    }), store, env, 'foreign-origin');
    assert.equal(badOrigin.status, 403);

    const { response: loginResponse, cookie } = await login(store, 'crud');
    const setCookie = loginResponse.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.match(setCookie, /Max-Age=43200/i);
    const validSession = await handleAdminApi(request('status', { method: 'GET', cookie }), store, env, 'crud');
    assert.deepEqual(await validSession.json(), { authenticated: true });
    const tamperedSession = await handleAdminApi(request('status', {
        method: 'GET',
        cookie: `${cookie}x`,
    }), store, env, 'crud');
    assert.deepEqual(await tamperedSession.json(), { authenticated: false });

    const noCustomHeader = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Nouvelle note', date: '2026-12-19', text: 'Contenu informatif.' },
        cookie,
        header: false,
    }), store, env, 'crud');
    assert.equal(noCustomHeader.status, 403);

    const foreignWrite = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Nouvelle note', date: '2026-12-19', text: 'Contenu informatif.' },
        cookie,
        origin: 'https://other.invalid',
    }), store, env, 'crud');
    assert.equal(foreignWrite.status, 403);

    const invalidDate = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Nouvelle note', date: '2026-02-30', text: 'Contenu informatif.' },
        cookie,
    }), store, env, 'crud');
    assert.equal(invalidDate.status, 400);

    const tooLong = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Titre', date: '2026-12-19', text: 'x'.repeat(20_001) },
        cookie,
    }), store, env, 'crud');
    assert.equal(tooLong.status, 400);
    const longTitle = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'x'.repeat(301), date: '2026-12-19', text: 'Texte informatif.' },
        cookie,
    }), store, env, 'crud');
    assert.equal(longTitle.status, 400);

    const forbiddenText = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Note de test', date: '2026-12-19', text: 'Texte informatif.' },
        cookie,
    }), store, env, 'crud');
    assert.equal(forbiddenText.status, 400);

    const createResponse = await handleAdminApi(request('create', {
        payload: {
            section: 'actualites',
            title: '<script>alert(1)</script>',
            date: '2026-12-19',
            text: 'Informations complémentaires sur les modalités de déclaration et les services numériques disponibles.',
        },
        cookie,
    }), store, env, 'crud');
    assert.equal(createResponse.status, 201);
    const created = (await createResponse.json()).article;
    assert.equal((await store.listArticles('actualites'))[0].id, created.id);

    const publicResponse = await renderPublicPage(`/articles/${created.id}/`, store);
    const publicHtml = await publicResponse.text();
    assert.match(publicHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(publicHtml, /<script>alert\(1\)<\/script>/);

    const updateResponse = await handleAdminApi(request('update', {
        payload: { id: created.id, section: 'communiques', title: 'Avis actualisé', date: '2026-12-19', text: 'Texte actualisé.' },
        cookie,
    }), store, env, 'crud');
    assert.equal(updateResponse.status, 200);
    assert.equal((await store.getArticle(created.id)).section, 'communiques');

    const second = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Seconde note', date: '2026-12-19', text: 'Deuxième information sur les démarches fiscales.' },
        cookie,
    }), store, env, 'crud');
    const third = await handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Troisième note', date: '2026-12-19', text: 'Troisième information sur les démarches fiscales.' },
        cookie,
    }), store, env, 'crud');
    const secondId = (await second.json()).article.id;
    const thirdId = (await third.json()).article.id;
    const currentIds = (await store.listArticles('actualites')).map(({ id }) => id);
    const reorderedIds = [...currentIds].reverse();
    const reorderResponse = await handleAdminApi(request('reorder', {
        payload: { section: 'actualites', ids: reorderedIds },
        cookie,
    }), store, env, 'crud');
    assert.equal(reorderResponse.status, 200);
    assert.deepEqual((await store.listArticles('actualites')).map(({ id }) => id), reorderedIds);
    assert.ok(reorderedIds.includes(secondId) && reorderedIds.includes(thirdId));

    const deleteResponse = await handleAdminApi(request('delete', {
        payload: { id: created.id },
        cookie,
    }), store, env, 'crud');
    assert.equal(deleteResponse.status, 200);
    assert.equal(await store.getArticle(created.id), null);
});

test('invalid passwords are rejected and repeated attempts are rate limited', async () => {
    const store = createMemoryStore(seedArticles);
    const wrongPassword = () => handleAdminApi(request('login', {
        payload: { password: 'incorrect' },
    }), store, env, 'login-limit');

    for (let attempt = 0; attempt < 5; attempt += 1) {
        assert.equal((await wrongPassword()).status, 401);
    }
    assert.equal((await wrongPassword()).status, 429);
});

test('realistic tax wording and long texts are accepted, placeholder wording is refused', async () => {
    const store = createMemoryStore(seedArticles);
    const { cookie } = await login(store, 'wording');
    const create = (text) => handleAdminApi(request('create', {
        payload: { section: 'actualites', title: 'Note aux contribuables', date: '2026-12-19', text },
        cookie,
    }), store, env, 'wording');

    for (const text of [
        'Toute fausse déclaration est passible de poursuites.',
        'Le dépôt simultané des deux formulaires est admis.',
        'Joindre un exemplaire signé du formulaire.',
        'L’usage de faux documents est sanctionné.',
        'Une attestation de régularité fiscale est délivrée.',
        '"a"\n'.repeat(4_999),
    ]) assert.equal((await create(text)).status, 201, text.slice(0, 60));

    for (const word of ['fictif', 'fictives', 'factice', 'test', 'exemple', 'simulation', 'démo', 'maquette']) {
        const response = await create(`Ceci est un contenu ${word}.`);
        assert.equal(response.status, 400, word);
        assert.match((await response.json()).error, new RegExp(word));
    }
});

test('the deployed admin function answers 503 without configuration, even without Blobs', async (t) => {
    const saved = { ...process.env };
    t.after(() => { Object.assign(process.env, saved); });
    for (const name of ['ADMIN_PASSWORD', 'SESSION_SECRET', 'NETLIFY_BLOBS_CONTEXT']) delete process.env[name];
    const { default: adminApi } = await import('../netlify/functions/admin-api.mjs');
    assert.equal((await adminApi(request('create'), {})).status, 503);
});
