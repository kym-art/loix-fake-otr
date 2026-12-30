// Migration unique : remplace les 6 identifiants d'origine, qui contenaient un mot interdit, par des
// identifiants propres. Les anciens ne figurent plus qu'ici, côté serveur, pour les reconnaître.
const MIGRATION_NAME = 'adresses-propres-v4-3-1';

export const LEGACY_IDS = new Map([
    ['lancement-fictif-de-la-teledeclaration-simplifiee-pour-les', 'declaration-simplifiee-accessible-aux-petites-entreprises'],
    ['nouvelle-echeance-fictive-de-depot-des-etats-financiers', 'rappel-de-l-echeance-de-depot-des-etats-financiers-annuels'],
    ['bilan-fictif-de-la-semaine-du-contribuable-2026', 'les-services-en-ligne-au-c-ur-de-la-relation-avec-les-contri'],
    ['avis-fictif-report-de-la-date-limite-de-paiement-de-la-tva', 'avis-aux-assujettis-a-la-tva-echeance-de-declaration-de-nove'],
    ['communique-fictif-obligation-de-facturation-electronique', 'facturation-electronique-calendrier-de-mise-en-conformite'],
    ['communique-fictif-fermeture-exceptionnelle-des-guichets-le', 'accueil-des-contribuables-durant-la-periode-des-fetes'],
]);

function sameContent(left, right) {
    return ['section', 'title', 'date', 'text'].every((field) => left[field] === right[field]);
}

function availableId(baseId, takenIds) {
    let id = baseId;
    for (let suffix = 2; takenIds.has(id); suffix += 1) id = `${baseId}-${suffix}`;
    return id;
}

// Ne change que « id » : contenu, dates et ordre restent identiques, les autres articles aussi.
export function renameLegacyIds(articles) {
    const takenIds = new Set(articles.map(({ id }) => id));
    const byId = new Map(articles.map((article) => [article.id, article]));
    const report = { renamed: 0, duplicatesRemoved: 0, total: 0 };
    const result = articles.flatMap((article) => {
        const cleanId = LEGACY_IDS.get(article.id);
        if (!cleanId) return [article];
        const existing = byId.get(cleanId);
        // Le même article existe déjà sous sa nouvelle adresse : on ne garde que celui-là.
        if (existing && sameContent(existing, article)) {
            report.duplicatesRemoved += 1;
            return [];
        }
        // L'adresse est prise par un autre article : suffixe numérique, comme dans l'administration.
        const id = availableId(cleanId, takenIds);
        takenIds.add(id);
        report.renamed += 1;
        return [{ ...article, id }];
    });
    report.total = result.length;
    return { articles: result, changed: report.renamed + report.duplicatesRemoved > 0, report };
}

export async function migrateSlugs(store) {
    const report = await store.migrate(MIGRATION_NAME, renameLegacyIds);
    if (report) {
        console.log(`[migration ${MIGRATION_NAME}] ${report.renamed} article(s) renommé(s), `
            + `${report.duplicatesRemoved} doublon(s) retiré(s), ${report.total} article(s) au total.`);
    }
    return report;
}
