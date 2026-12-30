// La liste publique doit toujours venir de la fonction (donc de Blobs), jamais d'un fichier statique.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBlobStoreAdapter } from '../netlify/functions/lib/content-store.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';
import { renderPublicPage } from '../netlify/functions/lib/site-renderer.mjs';
import { createFakeBlobs, createThroughAdmin } from '../test-support/helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_ROOT = path.join(REPO_ROOT, 'site');
const LISTING_TARGET = '/.netlify/functions/public-site?path=/actualites/';

// Lecture des blocs [[redirects]] : netlify.toml n'y utilise que des paires « clé = valeur » simples.
function readRedirects() {
    const toml = readFileSync(path.join(REPO_ROOT, 'netlify.toml'), 'utf8');
    const rules = [];
    let current = null;
    for (const line of toml.split(/\r?\n/).map((raw) => raw.trim())) {
        if (!line || line.startsWith('#')) continue;
        if (line.startsWith('[')) {
            current = line === '[[redirects]]' ? {} : null;
            if (current) rules.push(current);
        } else if (current) {
            const pair = /^(\w+)\s*=\s*(.+)$/.exec(line);
            assert.ok(pair, `ligne illisible dans netlify.toml : ${line}`);
            current[pair[1]] = JSON.parse(pair[2]);
        }
    }
    return rules;
}

// Comme Netlify : le « / » final est ignoré et « * » en fin de règle couvre toute la suite.
function ruleMatches(rule, pathname) {
    const trim = (value) => value.replace(/\/+$/, '') || '/';
    if (rule.from.endsWith('/*')) {
        const base = rule.from.slice(0, -2);
        return trim(pathname) === base || pathname.startsWith(`${base}/`);
    }
    return trim(rule.from) === trim(pathname);
}

function staticPagePaths() {
    return readdirSync(SITE_ROOT, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(SITE_ROOT, path.join(entry.parentPath, entry.name)))
        .map((file) => `/${file.split(path.sep).join('/').replace(/(^|\/)index\.html$/, '$1')}`);
}

test('aucun fichier statique ne masque une route rendue par une fonction', () => {
    assert.equal(existsSync(path.join(SITE_ROOT, 'actualites', 'index.html')), false);
    const rules = readRedirects();
    for (const pathname of staticPagePaths()) {
        const rule = rules.find((candidate) => ruleMatches(candidate, pathname));
        assert.ok(!rule || rule.force === true, `${pathname} masque la règle ${rule?.from}`);
    }
});

test('netlify.toml : une seule règle pour /actualites et /actualites/, une réécriture vers la fonction', () => {
    const rules = readRedirects();
    for (const pathname of ['/actualites', '/actualites/']) {
        const matching = rules.filter((rule) => ruleMatches(rule, pathname));
        assert.deepEqual(matching, [
            { from: '/actualites', to: LISTING_TARGET, status: 200, force: true },
        ], pathname);
    }
});

test('un article créé dans l’administration apparaît en premier dans sa rubrique, sur /actualites/ et /actualites', async () => {
    const store = createBlobStoreAdapter(createFakeBlobs());
    await store.seed(seedArticles);

    for (const [section, selector, title] of [
        ['actualites', '<div class="otr-news-grid">', 'Un guide pratique en ligne pour accompagner les contribuables'],
        ['communiques', '<div id="communiques">', 'Horaires des services d’accueil en janvier'],
    ]) {
        const created = await createThroughAdmin(store, {
            section, title, date: '2026-12-30', text: 'Le document présente les démarches courantes.',
        });
        for (const pathname of ['/actualites/', '/actualites']) {
            const response = await renderPublicPage(pathname, store);
            assert.equal(response.status, 200);
            // no-store : ni le navigateur, ni le CDN, ni un proxy ne gardent la liste, donc un
            // article publié est visible dès la requête suivante. Le trafic ne justifie aucun cache.
            assert.equal(response.headers.get('cache-control'), 'no-store');
            const html = await response.text();
            const [, href, label] = /<h3><a href="([^"]+)">([^<]*)<\/a>/.exec(html.slice(html.indexOf(selector)));
            assert.equal(label, title);
            assert.equal(href, `../articles/${created.id}/`);
            const target = new URL(href, `http://localhost${pathname}`).pathname;
            const article = await renderPublicPage(target, store);
            assert.equal(article.status, 200);
            assert.ok((await article.text()).includes(`<h1>${title}</h1>`));
        }
    }
});
