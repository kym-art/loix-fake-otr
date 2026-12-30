# Actualités fiscales

Site de veille non indexé, sans logo ni identité visuelle officielle. Un bandeau visible indique qu’il est sans lien avec l’administration fiscale. Les pages d’actualités sont générées depuis le stockage et conservent les sélecteurs attendus par le scraper Loix.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `site/index.html` | Point d’entrée et lien vers les actualités. |
| `site/robots.txt` | Interdit l’exploration avec `Disallow: /`. |
| `add-article.mjs` | Générateur historique pour un site statique séparé (`--root`); ne publie pas sur le site en ligne, dont la liste est rendue depuis Blobs. Utilisez `/admin`. |
| `serve.mjs` | Serveur statique léger pour prévisualiser les fichiers HTML. |
| `dev-server.mjs` | Serveur local avec stockage fichier, rendu public et routes d’administration. |
| `netlify/functions/lib/seed-data.mjs` | Articles initiaux. |
| `netlify/functions/lib/slug-migration.mjs` | Migration unique des 6 anciennes adresses vers des adresses propres, exécutée au premier accès. |
| `netlify/functions/lib/content-store.mjs` | Interface de stockage et adaptateurs mémoire, fichier et Blobs. |
| `netlify/functions/lib/site-renderer.mjs` | Génération des pages d’actualités et d’articles. |
| `netlify/functions/lib/admin-handler.mjs` | Authentification, validation et routes d’administration. |
| `netlify/functions/lib/admin-page.mjs` | Interface d’administration en français, sans dépendance front-end. |
| `netlify/functions/public-site.mjs` | Fonction Netlify des pages publiques. |
| `netlify/functions/admin-api.mjs` | Fonction Netlify des opérations d’administration. |
| `netlify/functions/admin-page.mjs` | Fonction Netlify de la page `/admin`. |
| `netlify.toml` | Publication du dossier `site/`, réécritures, en-têtes anti-indexation. |
| `test/` | Tests du générateur, du stockage, du rendu et de la sécurité. |
| `test-support/` | Outils des tests : faux Blobs en mémoire, création par l’administration. |

Les cartes gardent les sélecteurs `div.otr-news-grid article.otr-news-card` et `div#communiques article.otr-result`. Le scraper extrait le titre, la date et le lien; le texte de chaque page est dans `.entry-content`. Les articles des actualités utilisent une date anglaise (`16 Dec 2026`), les communiqués une date française (`18 décembre 2026`).

## Développement local

Prérequis : Node.js 20 ou plus récent.

```powershell
npm install
$env:ADMIN_PASSWORD = "choisir-un-mot-de-passe"
$env:SESSION_SECRET = (node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))")
npm run dev
```

Le serveur écoute sur `http://127.0.0.1:8080/`. Ouvrez `/actualites/` ou `/admin`. Le fichier local de stockage est créé dans le dossier temporaire du système; `LOCAL_CONTENT_FILE` permet d’en choisir un autre. Sans `ADMIN_PASSWORD` et `SESSION_SECRET`, `/admin` et l’API d’administration répondent `503`.

Lancer les tests :

```powershell
npm test
```

## Déploiement Netlify

1. Connectez ce dépôt GitHub à Netlify. `netlify.toml` publie `site/`; aucune commande de build n’est nécessaire. Netlify installe les dépendances et déploie les fonctions.
2. Dans **Site configuration → Environment variables**, définissez `ADMIN_PASSWORD` et `SESSION_SECRET`. Ne placez jamais leurs valeurs dans le dépôt. Générez `SESSION_SECRET` dans un terminal avec :

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

   Conservez la valeur générée comme variable d’environnement; elle doit faire au moins 32 caractères. Choisissez séparément un mot de passe d’administration robuste.
3. Enregistrez les variables puis déclenchez le déploiement Netlify. Après chaque push ultérieur sur GitHub, Netlify redéploie le site.
4. Ouvrez `https://<votre-site>/admin` et connectez-vous avec la valeur configurée pour `ADMIN_PASSWORD`.

Netlify Blobs stocke les articles publiés. Le premier accès initialise le contenu; les démarrages suivants ne recréent pas les articles supprimés. Les pages sont servies sans cache, portent `noindex, nofollow`. Les adresses ne contiennent aucun mot interdit; les 6 anciennes répondent 404, sans redirection. La migration garde une copie de l’état précédent sous la clé Blobs `sauvegarde-adresses-propres-v4-3-1`, jamais publiée.

## Administration

Dans `/admin`, connectez-vous avec le mot de passe configuré. Vous pouvez lister les actualités et communiqués, créer, modifier, supprimer (avec confirmation) et réordonner les articles. Les champs sont échappés avant affichage; les dates et longueurs sont validées. Toute publication est immédiate. Les tentatives de connexion sont limitées et les opérations d’écriture exigent une session signée ainsi qu’une requête de même origine.

## Utilisation par Loix

Configurez l’API Loix avec l’URL de la page des actualités :

```text
VEILLE_OTR_URL=https://<votre-site>/actualites/
```

Le dépôt voisin `loix-ai` n’est pas modifié par ce projet.
