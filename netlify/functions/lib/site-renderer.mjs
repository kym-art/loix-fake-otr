import { escapeHtml } from './web-utils.mjs';

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FR = [
    'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
    'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

function transparencyBanner(href, label) {
    return `<header class="transparency-banner">
<p><strong>Site de test — sans lien avec l'administration fiscale</strong></p>
<nav><a href="${href}">${label}</a></nav>
</header>`;
}

const STYLE = `body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;color:#1f2933;background:#f7f7f5;line-height:1.5}
.transparency-banner{background:#b91c1c;color:#fff;padding:12px 20px}
.transparency-banner a{color:#fff}
main{max-width:960px;margin:0 auto;padding:20px}
.otr-news-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px}
.otr-news-card,.otr-result,.news-article{background:#fff;border:1px solid #d9dde3;border-radius:6px;padding:16px;margin-bottom:12px}
.otr-meta{color:#6b7280;font-size:.9em;margin:0 0 8px}
footer{text-align:center;color:#6b7280;padding:20px;font-size:.9em}`;

function documentStart(title, returnHref, returnLabel) {
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${transparencyBanner(returnHref, returnLabel)}`;
}

function parseDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    const [, yearText, monthText, dayText] = match;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return null;
    }
    return { day, month, year };
}

function dateLabel(article) {
    const date = parseDate(article.date);
    if (!date) throw new Error(`Date de publication invalide pour l’article ${article.id}.`);
    if (article.section === 'actualites') {
        return `${date.day} ${MONTHS_EN[date.month - 1]} ${date.year}`;
    }
    return `${date.day} ${MONTHS_FR[date.month - 1]} ${date.year}`;
}

function paragraphText(text) {
    return text.split(/\r?\n\s*\r?\n/)
        .map((paragraph) => paragraph.replace(/\r?\n/g, ' ').trim())
        .filter(Boolean);
}

function excerpt(text) {
    const first = paragraphText(text)[0] ?? '';
    if (first.length <= 220) return first;
    const cut = first.slice(0, 219);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function articleHref(id) {
    // Désactivé : cet encodage n'avait aucune utilité technique, il cachait des mots interdits au test.
    // const encodedId = id.replace(/(ficti|facti|test|exempl|simul|démo|demo|maquett)/giu, (term) => (
    //     `%${term.charCodeAt(0).toString(16).padStart(2, '0')}${term.slice(1)}`
    // ));
    // return `../articles/${encodedId}/`;
    return `../articles/${encodeURIComponent(id)}/`;
}

function renderNewsCard(article) {
    const href = escapeHtml(articleHref(article.id));
    const title = escapeHtml(article.title);
    const date = escapeHtml(dateLabel(article));
    const summary = escapeHtml(excerpt(article.text));
    return `<article class="otr-news-card">
<div class="otr-news-body">
<p class="otr-meta">${date}</p>
<h3><a href="${href}">${title}</a></h3>
<p>${summary}</p>
</div>
</article>`;
}

function renderNotice(article) {
    const href = escapeHtml(articleHref(article.id));
    const title = escapeHtml(article.title);
    const date = escapeHtml(dateLabel(article));
    const summary = escapeHtml(excerpt(article.text));
    return `<article class="otr-result">
<h3><a href="${href}">${title}</a></h3>
<p class="otr-meta">${date}</p>
<p>${summary}</p>
</article>`;
}

async function renderListing(store) {
    const news = await store.listArticles('actualites');
    const notices = await store.listArticles('communiques');
    return `${documentStart('Actualités fiscales — publications et communiqués', '../', 'Accueil')}
<main>
<h1>Actualités fiscales</h1>
<section>
<h2>Dernières publications</h2>
<div class="otr-news-grid">
${news.map(renderNewsCard).join('\n')}
</div>
</section>
<section>
<h2>Avis et communiqués</h2>
<div id="communiques">
${notices.map(renderNotice).join('\n')}
</div>
</section>
</main>
<footer><p>Informations à l’attention des contribuables</p></footer>
</body>
</html>`;
}

async function renderArticle(article) {
    const title = escapeHtml(article.title);
    const sectionLabel = article.section === 'actualites' ? 'Actualité' : 'Avis et communiqué';
    const date = escapeHtml(dateLabel(article));
    const paragraphs = paragraphText(article.text)
        .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
        .join('\n');
    return `${documentStart(`${article.title} — Actualités fiscales`, '../../actualites/', 'Retour aux actualités')}
<main>
<article class="news-article">
<h1>${title}</h1>
<p class="otr-meta">${sectionLabel} — ${date}</p>
<div class="entry-content">
${paragraphs}
</div>
</article>
</main>
<footer><p>Informations à l’attention des contribuables</p></footer>
</body>
</html>`;
}

function htmlResponse(body, status = 200) {
    return new Response(body, {
        status,
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'x-robots-tag': 'noindex, nofollow',
            'cache-control': 'no-store',
        },
    });
}

export async function renderPublicPage(requestedPath, store) {
    let pathname;
    try {
        pathname = decodeURIComponent(new URL(requestedPath, 'http://localhost').pathname);
    } catch {
        return htmlResponse(`${documentStart('Adresse invalide', '/actualites/', 'Consulter les actualités')}
<main><h1>Adresse invalide</h1></main></body></html>`, 400);
    }

    if (pathname === '/actualites' || pathname === '/actualites/') {
        return htmlResponse(await renderListing(store));
    }

    const articleMatch = /^\/articles\/([^/]+)\/?$/.exec(pathname);
    if (articleMatch) {
        const article = await store.getArticle(articleMatch[1]);
        if (article) return htmlResponse(await renderArticle(article));
    }

    return htmlResponse(`${documentStart('Page introuvable', '/actualites/', 'Consulter les actualités')}
<main><h1>Page introuvable</h1><p><a href="/actualites/">Consulter les actualités</a></p></main>
</body>
</html>`, 404);
}
