// Migration des 6 anciens identifiants, sur un faux Blobs en mémoire.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock, test } from 'node:test';
import { createContentAccess } from '../netlify/functions/lib/blob-content.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';
import { LEGACY_IDS } from '../netlify/functions/lib/slug-migration.mjs';
import { createFakeBlobs } from '../test-support/helpers.mjs';

const BACKUP_KEY = 'sauvegarde-adresses-propres-v4-3-1';
const FLAG = 'adresses-propres-v4-3-1';
const legacyIdOf = new Map([...LEGACY_IDS].map(([legacy, clean]) => [clean, legacy]));
const adminArticle = {
    id: 'un-guide-pratique-en-ligne-pour-accompagner-les-contribuable',
    section: 'actualites',
    title: 'Un guide pratique en ligne pour accompagner les contribuables',
    date: '2026-12-30',
    text: 'Le guide présente les démarches courantes.\n\nIl est disponible sur le portail.',
};

// 7 articles, l'article de l'administration en tête ; les « legacyCount » premiers d'origine gardent l'ancien id.
function stateWith(legacyCount, extra = {}) {
    const original = seedArticles.map((article, index) => (
        index < legacyCount ? { ...article, id: legacyIdOf.get(article.id) } : { ...article }
    ));
    return { version: 1, initialized: true, articles: [adminArticle, ...original], ...extra };
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
// Tout sauf l'id, dans l'ordre : titre, rubrique, date et empreinte du corps.
const fingerprint = (articles) => articles.map(({ section, title, date, text }) => [section, title, date, sha256(text)]);

function captureLogs(t) {
    const log = mock.method(console, 'log', () => {});
    t.after(() => log.mock.restore());
    return () => log.mock.calls.map((call) => call.arguments.join(' '));
}

function assertMigrated(state, before) {
    assert.deepEqual(state.articles.map(({ id }) => id), [adminArticle.id, ...seedArticles.map(({ id }) => id)]);
    assert.deepEqual(fingerprint(state.articles), fingerprint(before.articles));
    assert.deepEqual(state.articles[0], adminArticle);
    assert.deepEqual(state.migrations, [FLAG]);
}

for (const [label, before, renamed] of [
    ['(a) état de production', stateWith(6), 6],
    ['(b) déjà migré, avec drapeau', stateWith(0, { migrations: [FLAG] }), null],
    ['(b) déjà migré, sans drapeau', stateWith(0), 0],
    ['(c) état partiel', stateWith(3), 3],
]) {
    test(`migration ${label} : 7 articles, aucun ancien id, contenu inchangé, relançable`, async (t) => {
        const logs = captureLogs(t);
        const blobs = createFakeBlobs({ articles: before });
        await createContentAccess(blobs)();
        assertMigrated(blobs.value('articles'), before);
        assert.deepEqual(logs(), renamed === null ? [] : [
            `[migration ${FLAG}] ${renamed} article(s) renommé(s), 0 doublon(s) retiré(s), 7 article(s) au total.`,
        ]);
        // La sauvegarde précède l'écriture des articles, et n'existe que s'il y avait quelque chose à renommer.
        assert.deepEqual(blobs.writes, renamed === null ? [] : renamed ? [BACKUP_KEY, 'articles'] : ['articles']);
        if (renamed) assert.deepEqual(blobs.value(BACKUP_KEY).articles, before.articles);

        // Nouvelle instance : plus aucune écriture.
        const writeCount = blobs.writes.length;
        await createContentAccess(blobs)();
        assert.equal(blobs.writes.length, writeCount);
    });
}

test('migration : exécutions simultanées et publication concurrente, rien de perdu ni dupliqué', async (t) => {
    const logs = captureLogs(t);
    const before = stateWith(6);
    const blobs = createFakeBlobs({ articles: before });
    const extra = { ...adminArticle, id: 'note-de-janvier', title: 'Note de janvier' };
    const publish = async () => (await createContentAccess(blobs)()).createArticle(extra);
    await Promise.all([...Array.from({ length: 5 }, () => createContentAccess(blobs)()), publish()]);

    const state = blobs.value('articles');
    assert.equal(state.articles.length, 8);
    assert.deepEqual(state.articles[0], extra);
    assertMigrated({ ...state, articles: state.articles.slice(1) }, before);
    assert.equal(logs().length, 1);
});

test('migration : stockage vide, initialisé directement avec les adresses propres', async (t) => {
    captureLogs(t);
    const blobs = createFakeBlobs();
    await createContentAccess(blobs)();
    assert.deepEqual(blobs.value('articles').articles, seedArticles);
    assert.equal(blobs.value(BACKUP_KEY), null);
});

test('migration : copie déjà présente retirée, adresse prise par un autre article suffixée', async (t) => {
    captureLogs(t);
    const before = stateWith(6);
    const [first, second] = seedArticles;
    const sameTitleOtherText = { ...second, text: 'Autre texte publié depuis l’administration.' };
    before.articles.push({ ...first }, sameTitleOtherText);
    const blobs = createFakeBlobs({ articles: before });
    await createContentAccess(blobs)();

    const { articles } = blobs.value('articles');
    assert.equal(articles.length, 8);
    assert.equal(new Set(articles.map(({ id }) => id)).size, 8);
    assert.ok(articles.every(({ id }) => !LEGACY_IDS.has(id)));
    assert.deepEqual(articles.find(({ id }) => id === second.id), sameTitleOtherText);
    assert.equal(articles.find(({ id }) => id === `${second.id}-2`).text, second.text);
});

test('migration : sauvegarde illisible, articles laissés intacts puis nouvel essai réussi', async (t) => {
    captureLogs(t);
    const before = stateWith(6);
    const blobs = createFakeBlobs({ articles: before });
    let broken = true;
    const flaky = {
        setJSON: (...args) => blobs.setJSON(...args),
        getWithMetadata: (key, ...rest) => (
            broken && key === BACKUP_KEY ? Promise.resolve(null) : blobs.getWithMetadata(key, ...rest)
        ),
    };
    const access = createContentAccess(flaky);
    await assert.rejects(access(), /migration annulée/);
    assert.deepEqual(blobs.value('articles'), before);
    broken = false;
    await access();
    assertMigrated(blobs.value('articles'), before);
});

test('le drapeau de migration survit aux écritures de l’administration', async (t) => {
    captureLogs(t);
    const blobs = createFakeBlobs({ articles: stateWith(6) });
    const store = await createContentAccess(blobs)();
    await store.deleteArticle(adminArticle.id);
    assert.deepEqual(blobs.value('articles').migrations, [FLAG]);
});
