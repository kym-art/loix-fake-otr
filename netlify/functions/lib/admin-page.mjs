export function renderAdminHtml() {
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Administration des publications</title>
<style>
:root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2933;background:#f7f7f5;line-height:1.5}
body{margin:0}.transparency-banner{background:#b91c1c;color:#fff;padding:12px 20px}
main{max-width:980px;margin:0 auto;padding:20px}h1{font-size:1.7rem}
form,.panel,.article-row{background:#fff;border:1px solid #d9dde3;border-radius:8px;padding:16px;margin:14px 0}
label{display:block;font-weight:600;margin:12px 0 4px}input,select,textarea,button{font:inherit}
input,select,textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #9aa4b2;border-radius:4px}
textarea{min-height:180px;resize:vertical}button{padding:9px 13px;border:0;border-radius:4px;background:#124b7a;color:#fff;cursor:pointer;margin:4px 4px 4px 0}
button.secondary{background:#52606d}button.danger{background:#a61b1b}button:disabled{opacity:.55;cursor:not-allowed}
.message{padding:10px;border-radius:4px;background:#e8f2f8}.message.error{background:#fff0f0;color:#7f1d1d}
.article-row h3{margin:0 0 5px}.meta{color:#52606d;font-size:.92rem}.row-actions{display:flex;flex-wrap:wrap;gap:4px}
a{color:#124b7a}.section-list{margin-top:24px}
@media(max-width:600px){main{padding:14px}.article-row{padding:12px}button{min-height:42px}}
</style>
</head>
<body>
<header class="transparency-banner"><strong>Site de test — sans lien avec l'administration fiscale</strong></header>
<main>
<h1>Administration des publications</h1>
<p>Les modifications sont publiées immédiatement sur les pages d’actualités.</p>
<p id="message" class="message" role="status" aria-live="polite" hidden></p>
<form id="login-form">
<h2>Connexion</h2>
<label for="password">Mot de passe</label>
<input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Se connecter</button>
</form>
<section id="workspace" hidden>
<div class="panel">
<div class="row-actions"><h2 id="editor-heading">Nouvelle publication</h2><button id="logout" class="secondary" type="button">Se déconnecter</button></div>
<form id="article-form">
<label for="section">Section</label>
<select id="section" name="section" required>
<option value="actualites">Actualités</option>
<option value="communiques">Avis et communiqués</option>
</select>
<label for="title">Titre</label>
<input id="title" name="title" maxlength="300" required>
<label for="date">Date de publication</label>
<input id="date" name="date" type="date" required>
<label for="text">Texte</label>
<textarea id="text" name="text" maxlength="20000" required></textarea>
<button id="save" type="submit">Publier</button>
<button id="cancel-edit" class="secondary" type="button" hidden>Annuler la modification</button>
</form>
</div>
<div id="lists"></div>
</section>
</main>
<script>
(() => {
    const apiUrl = '/.netlify/functions/admin-api';
    const loginForm = document.getElementById('login-form');
    const articleForm = document.getElementById('article-form');
    const workspace = document.getElementById('workspace');
    const message = document.getElementById('message');
    const lists = document.getElementById('lists');
    const heading = document.getElementById('editor-heading');
    const saveButton = document.getElementById('save');
    const cancelButton = document.getElementById('cancel-edit');
    let editingId = null;
    let currentArticles = { actualites: [], communiques: [] };

    function showMessage(text, isError) {
        message.textContent = text;
        message.classList.toggle('error', Boolean(isError));
        message.hidden = !text;
    }

    async function callApi(action, options) {
        const requestOptions = options || {};
        const method = requestOptions.method || 'GET';
        const headers = { 'x-admin-request': '1' };
        if (method !== 'GET') headers['content-type'] = 'application/json';
        const response = await fetch(apiUrl + '?action=' + encodeURIComponent(action)
            + (requestOptions.query || ''), {
                method,
                headers,
                credentials: 'same-origin',
                body: method === 'GET' ? undefined : JSON.stringify(requestOptions.payload || {}),
            });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'La requête a échoué.');
        return result;
    }

    function clearEditor() {
        editingId = null;
        articleForm.reset();
        heading.textContent = 'Nouvelle publication';
        saveButton.textContent = 'Publier';
        cancelButton.hidden = true;
    }

    function editArticle(article) {
        editingId = article.id;
        document.getElementById('section').value = article.section;
        document.getElementById('title').value = article.title;
        document.getElementById('date').value = article.date;
        document.getElementById('text').value = article.text;
        heading.textContent = 'Modifier la publication';
        saveButton.textContent = 'Enregistrer les modifications';
        cancelButton.hidden = false;
        document.getElementById('title').focus();
    }

    async function reorder(section, articles, from, to) {
        const next = articles.slice();
        const moved = next.splice(from, 1)[0];
        next.splice(to, 0, moved);
        await callApi('reorder', {
            method: 'POST',
            payload: { section, ids: next.map((article) => article.id) },
        });
        showMessage('Ordre mis à jour.', false);
        await loadArticles();
    }

    function renderSection(section, label) {
        const sectionPanel = document.createElement('section');
        sectionPanel.className = 'section-list';
        const title = document.createElement('h2');
        title.textContent = label;
        sectionPanel.append(title);
        const articles = currentArticles[section];

        articles.forEach((article, index) => {
            const row = document.createElement('article');
            row.className = 'article-row';
            const titleElement = document.createElement('h3');
            titleElement.textContent = article.title;
            const meta = document.createElement('p');
            meta.className = 'meta';
            meta.textContent = article.date;
            const actions = document.createElement('div');
            actions.className = 'row-actions';
            const publicLink = document.createElement('a');
            publicLink.href = '/articles/' + encodeURIComponent(article.id) + '/';
            publicLink.textContent = 'Voir la page publique';
            publicLink.target = '_blank';
            publicLink.rel = 'noopener noreferrer';
            actions.append(publicLink);

            const edit = document.createElement('button');
            edit.type = 'button';
            edit.textContent = 'Modifier';
            edit.addEventListener('click', () => editArticle(article));
            actions.append(edit);

            const up = document.createElement('button');
            up.type = 'button';
            up.className = 'secondary';
            up.textContent = 'Monter';
            up.disabled = index === 0;
            up.addEventListener('click', () => reorder(section, articles, index, index - 1)
                .catch((error) => showMessage(error.message, true)));
            actions.append(up);

            const down = document.createElement('button');
            down.type = 'button';
            down.className = 'secondary';
            down.textContent = 'Descendre';
            down.disabled = index === articles.length - 1;
            down.addEventListener('click', () => reorder(section, articles, index, index + 1)
                .catch((error) => showMessage(error.message, true)));
            actions.append(down);

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'danger';
            remove.textContent = 'Supprimer';
            remove.addEventListener('click', async () => {
                if (!window.confirm('Supprimer « ' + article.title + ' » ?')) return;
                try {
                    await callApi('delete', { method: 'POST', payload: { id: article.id } });
                    showMessage('Publication supprimée.', false);
                    await loadArticles();
                } catch (error) {
                    showMessage(error.message, true);
                }
            });
            actions.append(remove);
            row.append(titleElement, meta, actions);
            sectionPanel.append(row);
        });
        lists.append(sectionPanel);
    }

    async function loadArticles() {
        const actualites = await callApi('list', { query: '&section=actualites' });
        const communiques = await callApi('list', { query: '&section=communiques' });
        currentArticles = {
            actualites: actualites.articles,
            communiques: communiques.articles,
        };
        lists.replaceChildren();
        renderSection('actualites', 'Actualités');
        renderSection('communiques', 'Avis et communiqués');
    }

    function showWorkspace() {
        loginForm.hidden = true;
        workspace.hidden = false;
        loadArticles().catch((error) => showMessage(error.message, true));
    }

    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
            await callApi('login', {
                method: 'POST',
                payload: { password: document.getElementById('password').value },
            });
            loginForm.reset();
            showMessage('Connexion réussie.', false);
            showWorkspace();
        } catch (error) {
            showMessage(error.message, true);
        }
    });

    articleForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const payload = {
            section: document.getElementById('section').value,
            title: document.getElementById('title').value,
            date: document.getElementById('date').value,
            text: document.getElementById('text').value,
        };
        try {
            await callApi(editingId ? 'update' : 'create', {
                method: 'POST',
                payload: editingId ? { ...payload, id: editingId } : payload,
            });
            showMessage(editingId ? 'Publication mise à jour.' : 'Publication publiée.', false);
            clearEditor();
            await loadArticles();
        } catch (error) {
            showMessage(error.message, true);
        }
    });

    cancelButton.addEventListener('click', clearEditor);
    document.getElementById('logout').addEventListener('click', async () => {
        try {
            await callApi('logout', { method: 'POST' });
            workspace.hidden = true;
            loginForm.hidden = false;
            showMessage('Vous êtes déconnecté.', false);
        } catch (error) {
            showMessage(error.message, true);
        }
    });

    callApi('status').then((result) => {
        if (result.authenticated) showWorkspace();
    }).catch((error) => showMessage(error.message, true));
})();
</script>
</body>
</html>`;
}
