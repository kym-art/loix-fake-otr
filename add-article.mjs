#!/usr/bin/env node
// Génère une page d’article statique en une commande. Ne publie PAS sur le site en ligne, rendu
// depuis Blobs (utiliser /admin) : réservé à un site statique séparé, désigné par --root.
// Script Node sans dépendance. Dans le dossier du site (site/ par défaut), crée la page de
// contenu articles/<slug>/index.html et insère la carte EN TÊTE de la section choisie dans
// actualites/index.html, avec le format de date attendu par le scraper OTR de Loix
// (OtrActualitesScraper) : anglais « 5 Nov 2026 » pour les actualités, français
// « 13 novembre 2026 » pour les communiqués.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
// Dossier publié : site/, à côté de ce script.
const DEFAULT_ROOT = path.join(SCRIPT_DIR, 'site');

const SECTIONS = {
    actualites: {
        marker: '<!-- public-content:actualites:start -->',
        label: 'Actualité',
    },
    communiques: {
        marker: '<!-- public-content:communiques:start -->',
        label: 'Avis et communiqué',
    },
};

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MOIS_FR = [
    'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
    'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
const DISALLOWED_CONTENT = /(^|[^\p{L}\p{N}_])(fictif|fictifs|fictive|fictives|fictivement|factices?|tests?|testée?s?|tester|exemples?|simulations?|simulée?s?|simuler|démos?|demos?|démonstrations?|maquettes?|fake|mock)(?=$|[^\p{L}\p{N}_])/iu;

const PAGE_STYLE = [
    'body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;color:#1f2933;background:#f7f7f5;line-height:1.5}',
    '.transparency-banner{background:#b91c1c;color:#fff;padding:12px 20px}',
    '.transparency-banner a{color:#fff}',
    'main{max-width:960px;margin:0 auto;padding:20px}',
    '.otr-news-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px}',
    '.otr-news-card,.otr-result,article.news-article{background:#fff;border:1px solid #d9dde3;border-radius:6px;padding:16px;margin-bottom:12px}',
    '.otr-meta{color:#6b7280;font-size:.9em;margin:0 0 8px}',
    'footer{text-align:center;color:#6b7280;padding:20px;font-size:.9em}',
].join('\n');

const USAGE = `Génération d'une page d'article

Usage :
  node add-article.mjs --title "<titre>" --section <actualites|communiques> [options]

Options :
  --title <texte>      Titre de l'article (obligatoire).
  --section <nom>      actualites  : « Dernières publications » (date anglaise, ex. 5 Nov 2026)
                       communiques : « Avis et communiqués » (date française, ex. 13 novembre 2026)
  --date <AAAA-MM-JJ>  Date de publication (défaut : aujourd'hui, heure locale).
  --body <texte>       Corps de l'article ; paragraphes séparés par un retour à la ligne
                       ou par la séquence littérale \\n.
  --root <dossier>     Dossier du site (défaut : site/, à côté de ce script).
  --help, -h           Afficher cette aide.

Effet : crée articles/<slug>/index.html (slug unique) et insère la carte en tête de la
section dans actualites/index.html. Affiche l'URL relative créée (à partir de la racine du site).
`;

class UsageError extends Error {}

function parseArgs(argv) {
    const options = { title: null, section: null, date: null, body: null, root: null, help: false };
    const valueFlags = { '--title': 'title', '--section': 'section', '--date': 'date', '--body': 'body', '--root': 'root' };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--help' || arg === '-h') {
            options.help = true;
            continue;
        }
        const equal = arg.indexOf('=');
        const flag = equal > 0 ? arg.slice(0, equal) : arg;
        const key = valueFlags[flag];
        if (!key) throw new UsageError(`Option inconnue : ${arg}`);
        let value;
        if (equal > 0) {
            value = arg.slice(equal + 1);
        } else {
            value = argv[index + 1];
            index += 1;
        }
        if (value === undefined) throw new UsageError(`Valeur manquante pour ${flag}`);
        options[key] = value;
    }
    return options;
}

function pad(value) {
    return String(value).padStart(2, '0');
}

// Date « AAAA-MM-JJ » validée (calendrier réel) ; défaut : aujourd'hui en heure locale.
function parsePublicationDate(raw) {
    if (raw === null) {
        const now = new Date();
        return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    if (!match) throw new UsageError(`Date invalide (format attendu AAAA-MM-JJ) : ${raw}`);
    const [year, month, day] = match.slice(1).map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
        throw new UsageError(`Date inexistante : ${raw}`);
    }
    return { year, month, day };
}

function formatEnglishDate({ year, month, day }) {
    return `${day} ${MONTHS_EN[month - 1]} ${year}`;
}

function formatFrenchDate({ year, month, day }) {
    return `${day} ${MOIS_FR[month - 1]} ${year}`;
}

function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function oneLine(value) {
    return value.replace(/\s+/g, ' ').trim();
}

function slugify(title) {
    const full = title
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    // 60 caractères au plus, coupés au dernier mot entier.
    let slug = full;
    if (full.length > 60) {
        const cut = full.slice(0, 61);
        const lastDash = cut.lastIndexOf('-');
        slug = (lastDash > 0 ? cut.slice(0, lastDash) : full.slice(0, 60)).replace(/-+$/g, '');
    }
    return slug || 'article';
}

function uniqueSlug(articlesDir, base) {
    let candidate = base;
    let suffix = 2;
    while (existsSync(path.join(articlesDir, candidate))) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
    }
    return candidate;
}

function splitParagraphs(body, title) {
    if (body !== null) {
        const paragraphs = body
            .replace(/\\n/g, '\n')
            .split(/\r?\n/)
            .map(oneLine)
            .filter(Boolean);
        if (paragraphs.length > 0) return paragraphs;
    }
    return [
        `Objet : ${title}.`,
        'Les entreprises concernées sont invitées à prendre connaissance de cette information et des modalités applicables à leur situation.',
    ];
}

function validatePublicContent(title, paragraphs) {
    if (DISALLOWED_CONTENT.test(`${title}\n${paragraphs.join('\n')}`)) {
        throw new UsageError('Retirez les termes de démonstration du titre et du texte.');
    }
}

function excerptOf(paragraph) {
    if (paragraph.length <= 200) return paragraph;
    const cut = paragraph.slice(0, 199);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function renderArticlePage({ title, sectionLabel, dateLabel, paragraphs }) {
    const body = paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('\n');
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} — Actualités fiscales</title>
<style>
${PAGE_STYLE}
</style>
</head>
<body>
<header class="transparency-banner">
<p><strong>Site de test — sans lien avec l'administration fiscale</strong></p>
<nav><a href="../../actualites/">Retour aux actualités</a></nav>
</header>
<main>
<article class="news-article">
<h1>${escapeHtml(title)}</h1>
<p class="otr-meta">${escapeHtml(sectionLabel)} — ${escapeHtml(dateLabel)}</p>
<div class="entry-content">
${body}
</div>
</article>
</main>
<footer><p>Informations à l’attention des contribuables</p></footer>
</body>
</html>
`;
}

// Cartes : mêmes structures et sélecteurs que OtrActualitesScraper.
function renderCard(section, { title, href, dateLabel, excerpt }) {
    const safeTitle = escapeHtml(title);
    const safeHref = escapeHtml(href);
    const safeDate = escapeHtml(dateLabel);
    const safeExcerpt = escapeHtml(excerpt);
    if (section === 'actualites') {
        return `<article class="otr-news-card">
<div class="otr-news-body">
<p class="otr-meta">${safeDate}</p>
<h3><a href="${safeHref}">${safeTitle}</a></h3>
<p>${safeExcerpt}</p>
</div>
</article>`;
    }
    return `<article class="otr-result">
<h3><a href="${safeHref}">${safeTitle}</a></h3>
<p class="otr-meta">${safeDate}</p>
<p>${safeExcerpt}</p>
</article>`;
}

async function addArticle(options) {
    const title = oneLine(options.title ?? '');
    if (!title) throw new UsageError('--title est obligatoire.');
    const section = (options.section ?? '').trim();
    if (!Object.hasOwn(SECTIONS, section)) {
        throw new UsageError('--section doit valoir « actualites » ou « communiques ».');
    }
    const date = parsePublicationDate(options.date);
    const root = path.resolve(options.root ?? DEFAULT_ROOT);
    const listingPath = path.join(root, 'actualites', 'index.html');
    // Désactivé : la liste publique n'a plus de copie statique, elle est rendue depuis Blobs.
    // if (!existsSync(listingPath)) throw new UsageError(`Page introuvable : ${listingPath}`);
    if (!existsSync(listingPath)) {
        throw new UsageError(
            `Page introuvable : ${listingPath}\nLe site en ligne est rendu depuis Blobs : publiez depuis /admin. `
            + 'Ce script ne sert plus qu’à un site statique séparé, désigné par --root.',
        );
    }

    const listing = await readFile(listingPath, 'utf8');
    const { marker, label } = SECTIONS[section];
    const markerIndex = listing.indexOf(marker);
    if (markerIndex < 0 || listing.indexOf(marker, markerIndex + 1) >= 0) {
        throw new UsageError(`Repère absent ou en double dans actualites/index.html : ${marker}`);
    }

    const articlesDir = path.join(root, 'articles');
    const slug = uniqueSlug(articlesDir, slugify(title));
    const dateLabel = section === 'actualites' ? formatEnglishDate(date) : formatFrenchDate(date);
    const paragraphs = splitParagraphs(options.body ?? null, title);
    validatePublicContent(title, paragraphs);
    const href = `../articles/${slug}/`;

    await mkdir(path.join(articlesDir, slug), { recursive: true });
    await writeFile(
        path.join(articlesDir, slug, 'index.html'),
        renderArticlePage({ title, sectionLabel: label, dateLabel, paragraphs }),
        'utf8',
    );

    const card = renderCard(section, { title, href, dateLabel, excerpt: excerptOf(paragraphs[0]) });
    const insertAt = markerIndex + marker.length;
    await writeFile(listingPath, `${listing.slice(0, insertAt)}\n${card}${listing.slice(insertAt)}`, 'utf8');

    return {
        slug,
        section,
        dateLabel,
        relativeUrl: `articles/${slug}/`,
        href,
        datePublication: `${date.year}-${pad(date.month)}-${pad(date.day)}`,
    };
}

async function main() {
    let options;
    try {
        options = parseArgs(process.argv.slice(2));
        if (options.help) {
            process.stdout.write(USAGE);
            return;
        }
        const result = await addArticle(options);
        process.stdout.write(
            `Article ajouté (section ${result.section}, date « ${result.dateLabel} »).\n`
            + `URL relative : ${result.relativeUrl}\n`
            + `Lien dans actualites/index.html : ${result.href}\n`,
        );
    } catch (error) {
        if (error instanceof UsageError) {
            process.stderr.write(`Erreur : ${error.message}\n\n${USAGE}`);
            process.exitCode = 2;
            return;
        }
        process.stderr.write(`Erreur : ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
}

await main();
