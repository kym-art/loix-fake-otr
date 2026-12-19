import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createFileStore, createMemoryStore } from '../netlify/functions/lib/content-store.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';

test('seed is repeatable and CRUD preserves section order', async () => {
    const store = createMemoryStore();
    await store.seed(seedArticles);
    await store.seed(seedArticles);

    const initial = await store.listArticles('actualites');
    assert.equal(initial.length, 3);

    const created = {
        id: 'nouvelle-note',
        section: 'actualites',
        title: 'Nouvelle note fiscale',
        date: '2026-12-19',
        text: 'Première phrase informative.',
    };
    await store.createArticle(created);
    assert.equal((await store.listArticles('actualites'))[0].id, created.id);

    await store.updateArticle(created.id, { ...created, title: 'Note actualisée' });
    assert.equal((await store.getArticle(created.id)).title, 'Note actualisée');

    const ids = (await store.listArticles('actualites')).map(({ id }) => id);
    await store.reorderArticles('actualites', [...ids].reverse());
    assert.deepEqual(
        (await store.listArticles('actualites')).map(({ id }) => id),
        [...ids].reverse(),
    );

    await store.deleteArticle(created.id);
    assert.equal(await store.getArticle(created.id), null);
});

test('file store persists articles without reseeding duplicates', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'loix-content-store-'));
    const filename = path.join(directory, 'content.json');
    try {
        const firstStore = createFileStore(filename);
        await firstStore.seed(seedArticles);
        await firstStore.seed(seedArticles);
        const edited = { ...seedArticles[0], title: 'Titre conservé après redémarrage' };
        await firstStore.updateArticle(edited.id, edited);
        const deletedId = seedArticles[1].id;
        await firstStore.deleteArticle(deletedId);

        const secondStore = createFileStore(filename);
        await secondStore.seed(seedArticles);
        assert.equal((await secondStore.listArticles(edited.section)).length, 2);
        assert.equal((await secondStore.getArticle(edited.id)).title, edited.title);
        assert.equal(await secondStore.getArticle(deletedId), null);
        assert.equal(JSON.parse(await readFile(filename, 'utf8')).articles.length, seedArticles.length - 1);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('parallel mutations do not overwrite each other', async () => {
    const store = createMemoryStore(seedArticles);
    await Promise.all([
        store.createArticle({
            id: 'parallel-one',
            section: 'actualites',
            title: 'Première publication parallèle',
            date: '2026-12-19',
            text: 'Texte informatif.',
        }),
        store.createArticle({
            id: 'parallel-two',
            section: 'actualites',
            title: 'Seconde publication parallèle',
            date: '2026-12-19',
            text: 'Autre texte informatif.',
        }),
    ]);

    assert.deepEqual(
        (await store.listArticles('actualites')).slice(0, 2).map(({ id }) => id).sort(),
        ['parallel-one', 'parallel-two'],
    );
});
