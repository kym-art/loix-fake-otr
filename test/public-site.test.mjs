import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createMemoryStore } from '../netlify/functions/lib/content-store.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';
import { renderPublicPage } from '../netlify/functions/lib/site-renderer.mjs';

const bannedWords = /(^|[^\p{L}\p{N}_])(?:ficti\p{L}*|facti\p{L}*|test\p{L}*|exempl\p{L}*|simul\p{L}*|démo\p{L}*|demo\p{L}*|maquett\p{L}*)(?=$|[^\p{L}\p{N}_])/iu;
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');

function withoutTransparencyBanner(html) {
    return html.replace(/<header class="transparency-banner">[\s\S]*?<\/header>/, '');
}

test('listing preserves scraper selectors, dates and safe transparency placement', async () => {
    const response = await renderPublicPage('/actualites/', createMemoryStore(seedArticles));
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<div class="otr-news-grid">/);
    assert.match(html, /<article class="otr-news-card">/);
    assert.match(html, /<div id="communiques">/);
    assert.match(html, /<article class="otr-result">/);
    assert.match(html, /<p class="otr-meta">16 Dec 2026<\/p>/);
    assert.match(html, /<p class="otr-meta">18 décembre 2026<\/p>/);
    assert.match(html, /Site de test — sans lien avec l'administration fiscale/);
    assert.equal(bannedWords.test(withoutTransparencyBanner(html)), false);
    assert.match(html, /href="[^"]*%66ictif-/);
});

test('article rendering escapes content and creates one paragraph per blank-line block', async () => {
    const store = createMemoryStore(seedArticles);
    await store.createArticle({
        id: 'notice-html',
        section: 'actualites',
        title: '<script>alert(1)</script>',
        date: '2026-12-19',
        text: 'Premier paragraphe.\n\n<script>contenu</script>',
    });

    const response = await renderPublicPage('/articles/notice-html/', store);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<header class="transparency-banner">[\s\S]*Site de test — sans lien avec l'administration fiscale/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(html, /<p>Premier paragraphe\.<\/p>\s*<p>&lt;script&gt;contenu&lt;\/script&gt;<\/p>/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
});

test('all static public pages contain no prohibited wording outside the transparency banner', async () => {
    async function htmlFiles(directory) {
        const entries = await readdir(directory, { withFileTypes: true });
        const files = await Promise.all(entries.map((entry) => {
            const fullPath = path.join(directory, entry.name);
            return entry.isDirectory() ? htmlFiles(fullPath) : entry.name.endsWith('.html') ? [fullPath] : [];
        }));
        return files.flat();
    }

    for (const filename of await htmlFiles(siteRoot)) {
        const html = await readFile(filename, 'utf8');
        assert.match(html, /<meta name="robots" content="noindex, nofollow">/, filename);
        assert.match(html, /<header class="transparency-banner">[\s\S]*Site de test — sans lien avec l'administration fiscale/, filename);
        assert.equal(bannedWords.test(withoutTransparencyBanner(html)), false, filename);
    }

    const robots = await readFile(path.join(siteRoot, 'robots.txt'), 'utf8');
    assert.match(robots, /Disallow: \//);
});
