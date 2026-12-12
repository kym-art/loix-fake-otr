# Site de test fictif : veille fiscale de Loix

> **Site de test fictif — sans lien avec l'administration fiscale.** Tout le contenu est inventé. Le site ne contient ni donnée réelle, ni numéro de téléphone, ni logo officiel.

## 1. À quoi sert ce site

Ce dépôt contient un **site statique de test**. Sa page d'actualités reprend la structure HTML et les sélecteurs que lit le scraper OTR de la veille fiscale de Loix (`OtrActualitesScraper`) :

- section « Dernières publications » : `div.otr-news-grid article.otr-news-card`, titre `.otr-news-body h3 > a`, date `.otr-news-body p.otr-meta` au format anglais (`28 Nov 2026`) ;
- section « Avis et communiqués » : `div#communiques article.otr-result`, titre `h3 > a`, date `p.otr-meta` au format français (`2 décembre 2026`) ;
- pages d'article : le texte est dans `.entry-content`.

Il sert à tester toute la chaîne de la veille (ingestion → extraction → matching → garde d'envoi → WhatsApp et web → clic sur un bouton) sans lire le vrai site de l'administration et sans écrire à de vrais clients.

Chaque page affiche le bandeau « Site de test fictif — sans lien avec l'administration fiscale », placé hors des zones lues par le scraper, et porte `<meta name="robots" content="noindex, nofollow">`. `robots.txt` interdit l'indexation.

Le projet fonctionne avec **Node.js 20 ou plus récent, seul** : aucune dépendance, aucune installation, aucune étape de build.

## 2. Contenu du dépôt

| Chemin | Rôle |
| --- | --- |
| `site/` | Dossier publié tel quel. |
| `site/index.html` | Redirige vers `actualites/`. |
| `site/actualites/index.html` | Page lue par le scraper, avec les deux sections. |
| `site/articles/<slug>/index.html` | Pages de contenu fictives. Les liens de la liste sont relatifs (`../articles/<slug>/`). |
| `site/robots.txt` | Interdit l'indexation (`Disallow: /`). |
| `add-article.mjs` | Ajoute un article en une commande. |
| `serve.mjs` | Sert le site en local sur `127.0.0.1`. |
| `test/add-article.test.mjs` | Tests de `add-article.mjs` (`node --test`). |
| `netlify.toml` | Déploiement Netlify : publie `site/`, sans build. |

Les six articles d'exemple sont datés d'octobre à début décembre 2026. Ils sont plus anciens que `VEILLE_DELIVERY_MAX_AGE_HOURS` (72 h par défaut) : la veille les ingère et les extrait, mais **ne les livre jamais**. Pour tester une livraison, ajoutez un article daté du jour (section 4).

## 3. Servir le site en local

```bash
node serve.mjs              # http://127.0.0.1:8080/actualites/
node serve.mjs --port 3005  # autre port
```

Le serveur n'écoute que sur `127.0.0.1` et sert uniquement le dossier `site/`. `node serve.mjs --help` affiche les options. Arrêt : Ctrl+C.

## 4. Ajouter ou modifier un article

### Ajouter un article

```bash
node add-article.mjs --section communiques \
  --title "Avis fictif : obligation de déclaration trimestrielle" \
  --body "Les entreprises au régime réel sont tenues de déposer une déclaration trimestrielle avant le 15 janvier 2027 (obligation fictive), sous peine de pénalité.\nLe dépôt se fait en ligne."
```

PowerShell : écrivez la commande sur une seule ligne, ou remplacez les `\` de fin de ligne par des accents graves.

- `--section actualites|communiques` choisit la section. La carte est insérée **en tête** de la section, avec le format de date attendu par le scraper.
- `--date AAAA-MM-JJ` est facultative (aujourd'hui par défaut, heure locale).
- `--body` est facultatif : les paragraphes sont séparés par un retour à la ligne ou par la séquence `\n`.
- `--root <dossier>` est facultatif : c'est le dossier du site (`site/` par défaut).
- `--help` affiche l'aide.
- Le script crée `site/articles/<slug>/index.html` (slug unique) et affiche l'URL relative créée.

Il n'y a **pas de mode `--dry-run`**. Pour essayer sans rien changer, travaillez sur une copie (`--root <copie du dossier site>`). Pour annuler un ajout, utilisez `git status`, puis `git restore site/actualites/index.html` et supprimez le dossier `site/articles/<slug>/` créé.

Le caractère « contraignant » est décidé par l'extraction (IA) de Loix et ne peut pas être forcé :

- pour obtenir une information **contraignante**, écrivez une obligation datée avec une sanction (« sont tenues de… avant le…, sous peine de… ») ;
- pour une information **non contraignante**, écrivez un texte purement informatif (« facultatif », « information », « aucune obligation nouvelle »).

### Modifier un article

Modifiez le HTML à la main :

- la carte dans `site/actualites/index.html` (titre du lien, date) ;
- la page `site/articles/<slug>/index.html` (`<title>`, `<h1>`, texte de `.entry-content`).

Gardez la structure : classes des cartes, `h3 > a`, `p.otr-meta`, format de date de chaque section, texte dans `.entry-content`. Ne touchez pas au bandeau ni aux repères `<!-- fake-otr:…:debut -->`, dont `add-article.mjs` a besoin.

Loix reconnaît un article à son URL. Une fois l'article ingéré, la veille ignore une page dont le texte n'a pas changé, et met à jour la même information si le texte change. Pour tester un nouvel envoi, **ajoutez un nouvel article** plutôt que d'en modifier un.

## 5. Lancer les tests

```bash
node --test test/add-article.test.mjs
```

Les tests travaillent sur une copie temporaire du script et du site : le dépôt n'est jamais modifié.

## 6. Publier le dépôt sur GitHub

Créez d'abord un dépôt **vide** sur GitHub (sans README, sans licence), puis, depuis ce dossier :

```bash
git remote add origin <URL du dépôt GitHub>
git branch -M main
git push -u origin main
```

## 7. Déployer le site

Le site est statique : il n'y a **aucune commande de build**. Le dossier publié est `site/`.

- **Netlify** : « Add new site » → « Import an existing project » → choisissez le dépôt GitHub. `netlify.toml` règle déjà le dossier publié (`site`) et l'absence de build. Sans dépôt connecté, vous pouvez aussi déployer à la main : `npx netlify-cli deploy --dir site --prod`.
- **Vercel** : « Add New… » → « Project » → importez le dépôt. Réglages : Framework Preset « Other », **Root Directory `site`**, aucune commande de build. Sans dépôt connecté : `npx vercel deploy site --prod`.

Une fois le dépôt connecté, chaque `git push` sur `main` republie le site.

Vérification : ouvrez `https://<site>/actualites/`. Les deux sections et le bandeau doivent s'afficher, et chaque titre doit ouvrir sa page. `https://<site>/robots.txt` doit contenir `Disallow: /`.

## 8. Utiliser le site côté Loix

Mettez l'URL déployée de la page d'actualités dans la variable d'environnement de l'API Loix :

```
VEILLE_OTR_URL=https://<site>/actualites/
```

Toute URL différente de l'URL réelle de l'administration marque les informations ingérées comme **données de test** (`isTest`), purgeables à part. Le vrai site n'est alors plus lu. La suite de cette section décrit la procédure de test complète en staging.

### 8.1 Prérequis

- **API de staging** sur la branche de la veille v4 (`feature/veille-routage-v4`), avec PostgreSQL et MongoDB.
- **Une entreprise de test**, créée par l'onboarding normal, dont le **pays est renseigné** (`companies.country_id`, par exemple `TG`, le pays de la source OTR). Une entreprise sans pays ne reçoit rien.
- **Un utilisateur de test vérifié et actif**, rattaché à cette entreprise et créé par l'onboarding normal. Son numéro WhatsApp doit figurer dans `VEILLE_TEST_PHONES`. Pour le canal web, il lui faut aussi un compte web actif (facultatif pour WhatsApp).
- **Templates Meta approuvés** (créés dans Meta Business) pour le template `obligation` (valeur prévue : `veille_fiscale_obligation`, langue `fr`) :
  - corps à 4 variables : `{{1}}` le nom de l'entreprise, `{{2}}` l'essentiel en une phrase, `{{3}}` la date d'entrée en vigueur, `{{4}}` la source ;
  - deux boutons de réponse rapide : « Oui, précisions » et « Non merci ». Les payloads sont fixés à l'envoi.
- **Script SQL de rattrapage de la veille v4** (`veille_v4_rattrapage.sql`, fourni dans le dépôt Loix), à exécuter une fois sur la base de staging (il est idempotent) : `psql "<chaîne de connexion staging>" -f <chemin de veille_v4_rattrapage.sql>`. Il ajoute les colonnes si besoin et renseigne `pays = 'TG'` sur les informations existantes. Le schéma est synchronisé par TypeORM (`synchronize: true`) au démarrage de l'API : les tables `veille_matches` et `veille_deliveries` et la colonne `users.last_inbound_at` sont créées à ce moment-là.

### 8.2 Variables d'environnement de l'API de staging

Ne mettez jamais ces valeurs dans un dépôt. Elles se règlent dans l'hébergeur de l'API.

| Variable | Valeur de test | Effet |
| --- | --- | --- |
| `VEILLE_SEND_MODE` | `test` | `off` (défaut) n'envoie rien. `test` n'envoie qu'aux numéros de `VEILLE_TEST_PHONES`, WhatsApp **et** web. |
| `VEILLE_TEST_PHONES` | `22890000001,+22890000002` (vos numéros de test) | Liste séparée par des virgules. Les numéros sont comparés après normalisation (indicatif + numéro, chiffres seuls). Liste vide : rien ne part. |
| `VEILLE_OTR_URL` | `https://<site>/actualites/` | Remplace l'URL de la source. Toute URL différente de l'URL réelle marque les informations ingérées `isTest` (purgeables). |
| `VEILLE_DELIVERY_MAX_AGE_HOURS` | `72` (défaut) | Âge maximal d'une information livrée (date de publication, sinon date de détection). |
| `VEILLE_LIVE_SINCE` | vide en test | Utile seulement en `live` : rien de détecté avant cette date n'est livré. |
| `VEILLE_MAX_MESSAGES_PER_RECIPIENT_PER_RUN` | `5` (défaut) | Plafond de messages WhatsApp par destinataire et par run (le web n'est pas plafonné). |
| `WHATSAPP_VEILLE_TEMPLATE_OBLIGATION` | `veille_fiscale_obligation` | Nom du template approuvé. |
| `WHATSAPP_VEILLE_TEMPLATE_LANGUAGE` | `fr` | Langue du template. |
| `VEILLE_INTERVAL_MS` | `600000` (10 min) pendant le test | Intervalle du job (minimum 60 000, défaut 24 h). Le job tourne aussi une fois au démarrage de l'API. |

En mode `test`, les informations **réelles** déjà en base (non `isTest`) peuvent aussi être livrées aux numéros de test, si elles respectent l'âge maximal.

### 8.3 Procédure pas à pas

1. Réglez les variables de la section 8.2, puis redémarrez l'API. Le premier run ingère les six articles d'exemple : ils sont trop anciens, donc rien ne part.
2. **Fenêtre fermée, information contraignante.** Vérifiez que l'utilisateur de test n'a pas écrit au numéro WhatsApp de l'application depuis plus de 24 h. Sur une base de staging, vous pouvez aussi forcer la fermeture : `UPDATE users SET last_inbound_at = NULL WHERE id = '<id utilisateur de test>';`. Ajoutez ensuite un article contraignant daté du jour, republiez, puis attendez le run suivant (ou redémarrez l'API).
   - Attendu : le template `obligation` arrive sur WhatsApp avec les boutons « Oui, précisions » et « Non merci ». La livraison est en `whatsapp_template` / `sent`.
3. **Clic sur « Oui, précisions ».** Le clic ouvre la fenêtre et déclenche **un seul** message de détail (titre, résumé, entrée en vigueur, source, lien). Si l'entreprise a au moins un utilisateur web actif, une phrase renvoie vers l'application web. Une ligne `whatsapp_detail` / `sent` est créée. Un second clic ne renvoie rien.
4. **Clic sur « Non merci »** (sur un autre template) : aucune réponse, et rien n'est transmis à l'assistant.
5. **Fenêtre fermée, information non contraignante.** Ajoutez un article informatif. Attendu : rien sur WhatsApp, une livraison `skipped` avec la raison `window_closed_not_binding`. La notification web existe quand même.
6. **Fenêtre ouverte.** Depuis le téléphone de test, envoyez un message quelconque (« Bonjour ») au numéro WhatsApp de l'application : `users.last_inbound_at` est mis à jour. Ajoutez un article, contraignant ou non, puis attendez le run.
   - Attendu : un message libre (le même contenu que le détail), livraison `whatsapp_libre` / `sent`.
   - Si Meta répond « fenêtre fermée » (erreur 131047), la ligne libre passe en `skipped` (`window_closed`). Pour une information contraignante, un template est alors envoyé dans le même run.
7. **Notification web.** Connecté à l'application web avec un compte de l'entreprise (dont le numéro est dans `VEILLE_TEST_PHONES`), vérifiez la cloche de notifications ou `GET /v1/notifications`. Les clés de déduplication des données de test commencent par `veille-test:`.
8. **Consultation à la demande.** Appelez `GET /v1/veille?limit=20&page=1`, authentifié comme les autres routes web (cookie de session ou `Authorization: Bearer <jeton>`). La liste contient les informations du pays de l'entreprise, les plus récentes d'abord. Les informations `isTest` n'y apparaissent qu'en mode `test` et pour un numéro de la liste.
9. **Idempotence.** Redémarrez l'API ou attendez un autre run : aucun message ne doit être renvoyé.

### 8.4 Ce que montrent les tables

```sql
-- Informations de test et résultat de l'extraction
SELECT i.titre, i.pays, i."isTest", i."datePublication", e.contraignant, e.notifie
FROM veille_items i LEFT JOIN veille_extractions e ON e.item_id = i.id
WHERE i."isTest" = true ORDER BY i."dateDetection" DESC;

-- Une ligne par (information, entreprise) du même pays, quel que soit le résultat des envois
SELECT m.id, c.name, m.pays, m."isTest", m.created_at
FROM veille_matches m JOIN companies c ON c.id = m.company_id
WHERE m."isTest" = true ORDER BY m.created_at DESC;

-- Une ligne par canal, destinataire et match
SELECT d.channel, d.status, d.reason, d.attempts, d."errorCode", d."metaMessageId", d."sentAt"
FROM veille_deliveries d WHERE d."isTest" = true ORDER BY d.created_at DESC;
```

- `veille_matches` : la ligne est créée même en mode `off`. C'est la base de `GET /v1/veille`.
- `veille_deliveries.channel` vaut `web`, `whatsapp_libre`, `whatsapp_template` ou `whatsapp_detail`, et `status` vaut `pending`, `sent`, `failed` ou `skipped`.
  - `reason` vaut `window_closed`, `window_closed_not_binding`, `send_error` (réessayé au run suivant, 3 tentatives au total), `max_attempts` ou `stale_pending` (échecs terminaux).
  - Il y a au plus une ligne par (match, canal, utilisateur).
- En mode `off`, il n'y a aucune ligne de livraison et `notifie` reste faux. En mode `test`, `notifie` ne passe à vrai que pour les informations `isTest`, une fois toutes leurs livraisons terminées.

### 8.5 Purge des données de test

La commande de purge du dépôt Loix supprime définitivement, et uniquement :

- les livraisons des matches de test et les livraisons `isTest` ;
- les matches `isTest` ou liés à une information `isTest` ;
- les extractions et les informations `isTest` ;
- les notifications web (Mongo `in_app_notifications`) dont `dedupeKey` commence par `veille-test:`.

Les données réelles (clés `veille:`) ne sont pas touchées. Depuis la racine du dépôt Loix :

```bash
pnpm veille:purge-test -- --dry-run   # compte sans rien supprimer
pnpm veille:purge-test                # supprime et affiche les nombres
```

La commande lit la même configuration de base que l'API et ne modifie jamais le schéma. Les valeurs `users.last_inbound_at` ne sont pas remises à zéro.

### 8.6 Retour en `off`

1. Réglez `VEILLE_SEND_MODE=off` (ou supprimez la variable : `off` est la valeur par défaut).
2. Supprimez `VEILLE_OTR_URL` : la veille revient à la vraie source.
3. Remettez `VEILLE_INTERVAL_MS` à sa valeur habituelle (ou supprimez-la : 24 h).
4. Redémarrez l'API, puis lancez `pnpm veille:purge-test -- --dry-run` et `pnpm veille:purge-test`.
5. Dépubliez le site de test si vous n'en avez plus besoin.

Avant tout passage en `live`, renseignez `VEILLE_LIVE_SINCE`. Sinon, la première ingestion réelle peut diffuser un backlog : seule la limite d'âge le bornerait.
