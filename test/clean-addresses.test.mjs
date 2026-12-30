// Rien de ce que lisent le scraper et l'IA de Loix ne contient de mot interdit, même encodé :
// identifiants, titres, corps et adresses.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { slugify } from '../netlify/functions/lib/admin-handler.mjs';
import { createMemoryStore } from '../netlify/functions/lib/content-store.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';
import { renderPublicPage } from '../netlify/functions/lib/site-renderer.mjs';
import { LEGACY_IDS } from '../netlify/functions/lib/slug-migration.mjs';
import { createThroughAdmin } from '../test-support/helpers.mjs';

const BANNED = ['fictif', 'fictive', 'test', 'exemple', 'simulation', 'fake', 'faux'];
// Mots entiers (pluriel compris) : « attestation » reste permis. Le tiret sépare les mots d'une adresse.
const BANNED_WORD = new RegExp(`(^|[^a-z0-9])(${BANNED.join('|')})s?(?=$|[^a-z0-9])`);
const BANNER_TEXT = 'Site de test — sans lien avec l\'administration fiscale';

// SHA-256 du corps de chaque article, relevés avant le lot v4.3.1 : Loix compare l'empreinte du texte.
const BODY_HASHES = {
    'Déclaration simplifiée accessible aux petites entreprises': '30b3929a9ffb356e38ef95c9468cccf4f34af3a5206689b0e267c7eab324b04d',
    'Rappel de l’échéance de dépôt des états financiers annuels': '9935e7a3ba36874cbed807f493c0d4960e306b7edca5d51668227895167a3516',
    'Les services en ligne au cœur de la relation avec les contribuables': '890e9faf3b8cc8a24fd5e798c3e44be28655132df198bcbe2699a299be2ea218',
    'Avis aux assujettis à la TVA : échéance de déclaration de novembre': 'd8f0a6664b1013d4f145e938ff5c715ed75c9be7a9fc137060e3655867f7236e',
    'Facturation électronique : calendrier de mise en conformité': '22c1cb53e16507f5cedf760f57c7276d5661e74b6602bf899a700e98f17facac',
    'Accueil des contribuables durant la période des fêtes': 'e4e9e69159a55205ca069f22b98a9bf3644309ba6564597987ef4a3132db3a9f',
};

// Décode jusqu'à stabilité, 3 passes au plus. Séquence par séquence : un « % » isolé dans un texte
// (« 18 % ») ne doit pas interrompre le décodage du reste.
function decodeRepeatedly(value) {
    let current = value;
    for (let pass = 0; pass < 3; pass += 1) {
        const next = current.replace(/(?:%[0-9a-f]{2})+/gi, (sequence) => {
            try {
                return decodeURIComponent(sequence);
            } catch {
                return sequence;
            }
        });
        if (next === current) break;
        current = next;
    }
    return current;
}

function bannedWordIn(value) {
    const plain = decodeRepeatedly(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return BANNED_WORD.exec(plain)?.[2] ?? null;
}

// Lettres, chiffres et « -._~ » n'ont jamais besoin d'être encodés : les encoder ne sert qu'à cacher
// un mot. « %25 » suivi de deux chiffres hexadécimaux (double encodage) est refusé pour la même raison.
// Les accents encodés (« %C3%A9 » pour « é ») sont légitimes et restent autorisés.
function hasObfuscatedCharacter(href) {
    if (/%25[0-9a-f]{2}/i.test(href)) return true;
    return [...href.matchAll(/%([0-9a-f]{2})/gi)]
        .some(([, hex]) => /[A-Za-z0-9\-._~]/.test(String.fromCharCode(parseInt(hex, 16))));
}

const hrefsOf = (html) => [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
const withoutBanner = (html) => html.replace(/<header class="transparency-banner">[\s\S]*?<\/header>/, '');

async function storeWithAdminArticle() {
    const store = createMemoryStore(seedArticles);
    const created = await createThroughAdmin(store, {
        section: 'actualites',
        title: 'Une attestation de régularité délivrée en ligne',
        date: '2026-12-30',
        text: 'Le taux de 18 % est inchangé.\n\nL’attestation est délivrée sur le portail.',
    });
    return { store, created };
}

test('les contrôles repèrent les mots cachés et acceptent les adresses légitimes', () => {
    for (const hidden of ['avis-%66ictif', 'avis-%2566ictif', 'avis-%252566ictif', 'Avis-FICTIVE', 'cas-de-t%C3%A9st', 'faux', 'deux-exemples']) {
        assert.ok(bannedWordIn(hidden), hidden);
    }
    for (const allowed of ['attestation-de-regularite', 'contester-un-avis', 'taux de 18 % inchangé']) {
        assert.equal(bannedWordIn(allowed), null, allowed);
    }
    for (const href of ['../articles/%66ictif/', '../articles/at%74estation/', '../articles/a%2Db/', '../articles/%2566ictif/']) {
        assert.equal(hasObfuscatedCharacter(href), true, href);
    }
    assert.equal(hasObfuscatedCharacter('../articles/%C3%A9ch%C3%A9ance/'), false);
});

test('articles d’origine : slug de l’administration, unique, sans mot interdit même découpé', () => {
    assert.equal(new Set(seedArticles.map(({ id }) => id)).size, 6);
    assert.deepEqual([...LEGACY_IDS.values()], seedArticles.map(({ id }) => id));
    for (const { id, title } of seedArticles) {
        assert.equal(id, slugify(title));
        assert.equal(bannedWordIn(id), null, id);
        const joined = id.replaceAll('-', '');
        for (const word of BANNED) assert.ok(!joined.includes(word), `${id} : ${word}`);
    }
});

test('articles d’origine : corps identiques à ceux d’avant le lot', () => {
    const hashes = seedArticles.map(({ title, text }) => [title, createHash('sha256').update(text).digest('hex')]);
    assert.deepEqual(Object.fromEntries(hashes), BODY_HASHES);
});

test('liste et pages d’articles : ni mot interdit, ni caractère encodé sans raison', async () => {
    const { store, created } = await storeWithAdminArticle();
    const articles = [...await store.listArticles('actualites'), ...await store.listArticles('communiques')];
    assert.equal(articles.length, 7);
    const paths = ['/actualites/', ...articles.map(({ id }) => `/articles/${id}/`)];

    for (const { id, title, text } of articles) {
        for (const value of [id, title, text]) assert.equal(bannedWordIn(value), null, value);
    }
    for (const pathname of paths) {
        const response = await renderPublicPage(pathname, store);
        assert.equal(response.status, 200, pathname);
        const html = await response.text();
        assert.equal(bannedWordIn(withoutBanner(html)), null, pathname);
        for (const href of hrefsOf(html)) {
            assert.equal(bannedWordIn(href), null, href);
            assert.equal(hasObfuscatedCharacter(href), false, href);
        }
        // La bannière existe une seule fois, dans <header>, avant <main> : le scraper ne lit que des
        // éléments situés dans <main> (.otr-news-grid, #communiques, .entry-content).
        assert.equal(html.split(BANNER_TEXT).length, 2, pathname);
        assert.ok(html.indexOf(BANNER_TEXT) < html.indexOf('</header>'));
        assert.ok(html.indexOf('</header>') < html.indexOf('<main>'));
    }
    const listing = await (await renderPublicPage('/actualites/', store)).text();
    assert.ok(hrefsOf(listing).includes(`../articles/${created.id}/`));
    assert.match(created.id, /attestation/);
});

test('les anciennes adresses répondent 404, sans redirection', async () => {
    const { store } = await storeWithAdminArticle();
    for (const id of LEGACY_IDS.keys()) {
        const response = await renderPublicPage(`/articles/${id}/`, store);
        assert.equal(response.status, 404);
        assert.equal(response.headers.get('location'), null);
    }
});
