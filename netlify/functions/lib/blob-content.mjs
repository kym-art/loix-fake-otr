import { getStore } from '@netlify/blobs';
import { createBlobStoreAdapter } from './content-store.mjs';
import { seedArticles } from './seed-data.mjs';
import { migrateSlugs } from './slug-migration.mjs';

// Le client est ouvert à chaque opération : l'environnement Netlify Blobs n'est
// garanti que pendant l'exécution de la fonction, pas au chargement du module.
function openBlobs() {
    return getStore({ name: 'loix-fake-otr-content', consistency: 'strong' });
}

// Au premier accès : contenu initial si le stockage est vide, puis migration des anciennes adresses.
// En cas d'échec, l'accès suivant réessaie.
export function createContentAccess(blobStore) {
    const store = createBlobStoreAdapter(blobStore);
    let initialization;

    return async function getInitializedStore() {
        if (!initialization) {
            initialization = store.seed(seedArticles).then(() => migrateSlugs(store));
        }
        const pending = initialization;
        try {
            await pending;
        } catch (error) {
            if (initialization === pending) initialization = undefined;
            throw error;
        }
        return store;
    };
}

// Un seul magasin par instance, pour partager sa file d'écriture entre requêtes.
export const getContentStore = createContentAccess({
    getWithMetadata: (...args) => openBlobs().getWithMetadata(...args),
    setJSON: (...args) => openBlobs().setJSON(...args),
});
