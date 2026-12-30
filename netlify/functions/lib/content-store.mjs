import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

function clone(value) {
    return structuredClone(value);
}

function createStore(adapter) {
    let writeQueue = Promise.resolve();

    async function readState() {
        const snapshot = await adapter.read();
        const stored = snapshot.state;
        if (stored === null) {
            return { version: 1, initialized: false, articles: [], revision: snapshot.revision };
        }
        if (Array.isArray(stored)) {
            return { version: 1, initialized: true, articles: stored, revision: snapshot.revision };
        }
        if (!stored || stored.version !== 1 || typeof stored.initialized !== 'boolean'
            || !Array.isArray(stored.articles)) {
            throw new Error('Le stockage des articles est invalide.');
        }
        return { ...stored, revision: snapshot.revision };
    }

    function mutate(operation) {
        const result = writeQueue.then(async () => {
            for (let attempt = 0; attempt < 8; attempt += 1) {
                const current = await readState();
                const migrations = current.migrations ?? [];
                const outcome = operation({
                    initialized: current.initialized,
                    articles: clone(current.articles),
                    migrations: [...migrations],
                });
                if (!outcome.changed) return clone(outcome.result);
                const next = {
                    version: 1,
                    initialized: true,
                    articles: outcome.articles,
                };
                const nextMigrations = outcome.migrations ?? migrations;
                if (nextMigrations.length) next.migrations = nextMigrations;
                if (outcome.backupKey && adapter.backup) {
                    await adapter.backup(outcome.backupKey, {
                        version: 1,
                        initialized: true,
                        articles: current.articles,
                    });
                }
                if (await adapter.write(next, current.revision)) return clone(outcome.result);
            }
            throw new Error('Le contenu a été modifié simultanément. Réessayez l’opération.');
        });
        writeQueue = result.then(() => undefined, () => undefined);
        return result;
    }

    return {
        seed(articles) {
            return mutate(({ initialized }) => (
                initialized
                    ? { changed: false, result: undefined }
                    : { changed: true, articles: clone(articles), result: undefined }
            ));
        },

        // Applique une migration une seule fois. Le drapeau (son nom, dans « migrations ») est écrit
        // avec les articles dans la même écriture conditionnelle : l'un n'existe jamais sans l'autre,
        // et une exécution simultanée qui perd la course relit l'état et constate le drapeau.
        // « transform » reçoit les articles et renvoie { articles, changed, report }.
        async migrate(name, transform) {
            const report = await mutate(({ articles, migrations }) => {
                if (migrations.includes(name)) return { changed: false, result: null };
                const outcome = transform(articles);
                return {
                    changed: true,
                    articles: outcome.articles,
                    migrations: [...migrations, name],
                    backupKey: outcome.changed ? `sauvegarde-${name}` : null,
                    result: outcome.report,
                };
            });
            if (report && !(await readState()).migrations?.includes(name)) {
                throw new Error(`La migration ${name} n’a pas été retrouvée à la relecture.`);
            }
            return report;
        },

        async listArticles(section) {
            const state = await readState();
            return clone(state.articles.filter((article) => article.section === section));
        },

        async getArticle(id) {
            const article = (await readState()).articles.find((entry) => entry.id === id);
            return article ? clone(article) : null;
        },

        createArticle(article) {
            return mutate(({ articles }) => {
                if (articles.some((entry) => entry.id === article.id)) {
                    throw new Error(`Un article existe déjà avec l’identifiant ${article.id}.`);
                }
                const sectionStart = articles.findIndex((entry) => entry.section === article.section);
                const insertAt = sectionStart < 0
                    ? articles.length
                    : sectionStart;
                articles.splice(insertAt, 0, clone(article));
                return { changed: true, articles, result: article };
            });
        },

        updateArticle(id, article) {
            return mutate(({ articles }) => {
                const index = articles.findIndex((entry) => entry.id === id);
                if (index < 0) return { changed: false, result: null };

                const previous = articles[index];
                const updated = { ...clone(article), id };
                if (previous.section === updated.section) {
                    articles[index] = updated;
                } else {
                    articles.splice(index, 1);
                    const newSectionStart = articles.findIndex((entry) => entry.section === updated.section);
                    articles.splice(newSectionStart < 0 ? articles.length : newSectionStart, 0, updated);
                }
                return { changed: true, articles, result: updated };
            });
        },

        deleteArticle(id) {
            return mutate(({ articles }) => {
                const index = articles.findIndex((entry) => entry.id === id);
                if (index < 0) return { changed: false, result: false };
                articles.splice(index, 1);
                return { changed: true, articles, result: true };
            });
        },

        reorderArticles(section, ids) {
            return mutate(({ articles }) => {
                const sectionArticles = articles.filter((article) => article.section === section);
                if (ids.length !== sectionArticles.length || new Set(ids).size !== ids.length
                    || ids.some((id) => !sectionArticles.some((article) => article.id === id))) {
                    throw new Error('L’ordre fourni ne correspond pas aux articles de la section.');
                }
                const byId = new Map(sectionArticles.map((article) => [article.id, article]));
                const reordered = ids.map((id) => byId.get(id));
                let nextIndex = 0;
                const result = articles.map((article) => (
                    article.section === section ? reordered[nextIndex++] : article
                ));
                return { changed: true, articles: result, result: reordered };
            });
        },
    };
}

export function createMemoryStore(initialArticles) {
    const initialized = arguments.length > 0;
    let state = initialized
        ? { version: 1, initialized: true, articles: clone(initialArticles) }
        : null;
    let revision = 0;
    return createStore({
        async read() {
            return { state: state === null ? null : clone(state), revision };
        },
        async write(nextState, expectedRevision) {
            if (expectedRevision !== revision) return false;
            state = clone(nextState);
            revision += 1;
            return true;
        },
    });
}

export function createFileStore(filename) {
    const resolved = path.resolve(filename);
    return createStore({
        async read() {
            try {
                return { state: JSON.parse(await readFile(resolved, 'utf8')), revision: null };
            } catch (error) {
                if (error && error.code === 'ENOENT') return { state: null, revision: null };
                throw error;
            }
        },
        async write(state) {
            await mkdir(path.dirname(resolved), { recursive: true });
            const temporary = `${resolved}.${process.pid}.${randomUUID()}.tmp`;
            try {
                await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
                await rename(temporary, resolved);
                return true;
            } catch (error) {
                await rm(temporary, { force: true });
                throw error;
            }
        },
    });
}

export function createBlobStoreAdapter(blobStore) {
    return createStore({
        async read() {
            const snapshot = await blobStore.getWithMetadata('articles', {
                type: 'json',
                consistency: 'strong',
            });
            return { state: snapshot?.data ?? null, revision: snapshot?.etag ?? null };
        },
        async write(state, revision) {
            const conditions = revision ? { onlyIfMatch: revision } : { onlyIfNew: true };
            const result = await blobStore.setJSON('articles', state, conditions);
            return result.modified;
        },
        // Copie de l'état d'avant migration, relue avant tout remplacement des articles.
        async backup(key, state) {
            await blobStore.setJSON(key, state);
            const saved = await blobStore.getWithMetadata(key, { type: 'json', consistency: 'strong' });
            if (!isDeepStrictEqual(saved?.data, state)) {
                throw new Error('La sauvegarde d’avant migration est illisible : migration annulée.');
            }
        },
    });
}
