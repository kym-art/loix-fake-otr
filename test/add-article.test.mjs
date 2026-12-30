// Tests de add-article.mjs : Node seul (node --test), aucune dépendance, aucun accès réseau.
// Chaque test travaille sur une copie temporaire du script et du site : le dépôt n'est jamais modifié.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMemoryStore } from '../netlify/functions/lib/content-store.mjs';
import { seedArticles } from '../netlify/functions/lib/seed-data.mjs';
import { renderPublicPage } from '../netlify/functions/lib/site-renderer.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_ROOT = path.join(REPO_ROOT, 'site');
const BANNER = "Site de test — sans lien avec l'administration fiscale";
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MARKERS = {
    actualites: '<!-- public-content:actualites:start -->',
    communiques: '<!-- public-content:communiques:start -->',
};

function runNode(args, cwd) {
    return new Promise((resolve) => {
        execFile(process.execPath, args, { cwd, timeout: 30_000, windowsHide: true }, (error, stdout, stderr) => {
            const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
            resolve({ code, stdout: String(stdout), stderr: String(stderr) });
        });
    });
}

// Copie temporaire : add-article.mjs à la racine et site/ à côté, comme dans le dépôt.
// Le dépôt n'a plus de liste statique : la copie en reçoit une, rendue puis munie des repères du script.
async function copyRepo({ withListing = true } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-test-fictif-'));
    fs.copyFileSync(path.join(REPO_ROOT, 'add-article.mjs'), path.join(dir, 'add-article.mjs'));
    fs.cpSync(SITE_ROOT, path.join(dir, 'site'), { recursive: true });
    if (withListing) {
        const response = await renderPublicPage('/actualites/', createMemoryStore(seedArticles));
        const html = (await response.text())
            .replace('<div class="otr-news-grid">', (tag) => `${tag}\n${MARKERS.actualites}`)
            .replace('<div id="communiques">', (tag) => `${tag}\n${MARKERS.communiques}`);
        fs.mkdirSync(path.join(dir, 'site', 'actualites'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'site', 'articles'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'site', 'actualites', 'index.html'), html, 'utf8');
    }
    return dir;
}

// Cartes d'une section dans l'ordre de la page (lecture par expressions régulières, sans dépendance) :
// du repère de la section jusqu'à la fermeture de son conteneur.
function sectionCards(html, section) {
    const start = html.indexOf(MARKERS[section]);
    assert.ok(start >= 0, `repère absent : ${section}`);
    const end = html.slice(start).search(/<\/div>\r?\n<\/section>/);
    assert.ok(end > 0, `fin de section absente : ${section}`);
    const zone = html.slice(start, start + end);
    const cardClass = section === 'actualites' ? 'otr-news-card' : 'otr-result';
    return [...zone.matchAll(/<article class="([^"]+)">([\s\S]*?)<\/article>/g)].map(([, className, inner]) => {
        assert.equal(className, cardClass);
        const link = /<h3><a href="([^"]+)">([^<]*)<\/a><\/h3>/.exec(inner);
        const date = /<p class="otr-meta">([^<]*)<\/p>/.exec(inner);
        assert.ok(link && date, `carte incomplète : ${inner}`);
        return { href: link[1], titleHtml: link[2], date: date[1] };
    });
}

test('add-article.mjs (copie temporaire) : article en tête de la bonne section, date au bon format, slug unique', async () => {
    const copy = await copyRepo();
    try {
        const site = path.join(copy, 'site');
        const script = path.join(copy, 'add-article.mjs');
        const listing = path.join(site, 'actualites', 'index.html');
        const title = 'Avis : nouvelle <obligation> & déclaration';
        const titleHtml = 'Avis : nouvelle &lt;obligation&gt; &amp; déclaration';
        const initial = fs.readFileSync(listing, 'utf8');

        // 1) Communiqué, avec --root explicite.
        const first = await runNode(
            [script, '--root', site, '--title', title, '--section', 'communiques', '--date', '2026-12-11',
            '--body', 'Premier paragraphe réglementaire.\\nSecond paragraphe réglementaire.'],
            copy,
        );
        assert.equal(first.code, 0, first.stderr);
        assert.match(first.stdout, /URL relative : articles\/avis-nouvelle-obligation-declaration\//);

        // 2) Même titre, section actualités, sans --root (défaut : site/ à côté du script) et sans date (aujourd'hui).
        const second = await runNode([script, '--title', title, '--section', 'actualites'], copy);
        assert.equal(second.code, 0, second.stderr);
        assert.match(second.stdout, /URL relative : articles\/avis-nouvelle-obligation-declaration-2\//);

        // La carte est en tête de la bonne section, titre échappé, date au format attendu ; les autres suivent, intactes.
        const html = fs.readFileSync(listing, 'utf8');
        const communiques = sectionCards(html, 'communiques');
        assert.equal(communiques.length, 4);
        assert.deepEqual(communiques[0], {
            href: '../articles/avis-nouvelle-obligation-declaration/',
            titleHtml,
            date: '11 décembre 2026',
        });
        assert.deepEqual(communiques.slice(1), sectionCards(initial, 'communiques'));
        assert.match(html, /<p class="otr-meta">11 décembre 2026<\/p>/);

        const now = new Date();
        const news = sectionCards(html, 'actualites');
        assert.equal(news.length, 4);
        assert.deepEqual(news[0], {
            href: '../articles/avis-nouvelle-obligation-declaration-2/',
            titleHtml,
            date: `${now.getDate()} ${MONTHS_EN[now.getMonth()]} ${now.getFullYear()}`,
        });
        assert.deepEqual(news.slice(1), sectionCards(initial, 'actualites'));

        // Page de contenu : corps fourni (paragraphes séparés), titre échappé, bandeau hors du contenu, noindex.
        const page = fs.readFileSync(path.join(site, 'articles', 'avis-nouvelle-obligation-declaration', 'index.html'), 'utf8');
        assert.match(page, /<p>Premier paragraphe réglementaire\.<\/p>\n<p>Second paragraphe réglementaire\.<\/p>/);
        assert.doesNotMatch(page, /<obligation>/);
        assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
        const bannerAt = page.indexOf(BANNER);
        const contentAt = page.indexOf('<div class="entry-content">');
        assert.ok(bannerAt > page.indexOf('<header') && bannerAt < page.indexOf('</header>'), 'bandeau dans <header>');
        assert.ok(contentAt > page.indexOf('</header>'), 'bandeau hors de .entry-content');

        // Page de l'actualité (corps par défaut) : existe, avec le bandeau.
        const secondPage = fs.readFileSync(path.join(site, 'articles', 'avis-nouvelle-obligation-declaration-2', 'index.html'), 'utf8');
        assert.ok(secondPage.includes(BANNER));
        assert.match(secondPage, /<p>Objet : Avis : nouvelle &lt;obligation&gt; &amp; déclaration\.<\/p>/);

        // Le dépôt d'origine n'est pas modifié.
        assert.ok(!fs.existsSync(path.join(SITE_ROOT, 'articles', 'avis-nouvelle-obligation-declaration')));
    } finally {
        fs.rmSync(copy, { recursive: true, force: true });
    }
});

test('add-article.mjs : --help, section ou date invalide refusées sans rien modifier', async () => {
    const copy = await copyRepo();
    try {
        const site = path.join(copy, 'site');
        const script = path.join(copy, 'add-article.mjs');
        const listing = path.join(site, 'actualites', 'index.html');
        const before = fs.readFileSync(listing, 'utf8');
        const articlesBefore = fs.readdirSync(path.join(site, 'articles')).length;

        const help = await runNode([script, '--help'], copy);
        assert.equal(help.code, 0);
        assert.match(help.stdout, /--section <nom>/);
        assert.match(help.stdout, /--root <dossier>/);

        const badSection = await runNode([script, '--root', site, '--title', 'X', '--section', 'autre'], copy);
        assert.notEqual(badSection.code, 0);
        const badDate = await runNode([script, '--root', site, '--title', 'X', '--section', 'actualites', '--date', '2026-02-30'], copy);
        assert.notEqual(badDate.code, 0);
        const forbiddenContent = await runNode(
            [script, '--root', site, '--title', 'Actualité fictive', '--section', 'actualites', '--body', 'Texte informatif.'],
            copy,
        );
        assert.notEqual(forbiddenContent.code, 0);
        const noTitle = await runNode([script, '--root', site, '--section', 'actualites'], copy);
        assert.notEqual(noTitle.code, 0);

        assert.equal(fs.readFileSync(listing, 'utf8'), before);
        assert.equal(fs.readdirSync(path.join(site, 'articles')).length, articlesBefore);
    } finally {
        fs.rmSync(copy, { recursive: true, force: true });
    }
});

test('add-article.mjs : sans liste statique (état du dépôt), renvoie vers /admin et ne crée rien', async () => {
    const copy = await copyRepo({ withListing: false });
    try {
        const files = () => fs.readdirSync(path.join(copy, 'site'), { recursive: true }).sort();
        const before = files();
        const result = await runNode(
            [path.join(copy, 'add-article.mjs'), '--title', 'Note aux contribuables', '--section', 'actualites'],
            copy,
        );
        assert.equal(result.code, 2);
        assert.match(result.stderr, /\/admin/);
        assert.deepEqual(files(), before);
    } finally {
        fs.rmSync(copy, { recursive: true, force: true });
    }
});
