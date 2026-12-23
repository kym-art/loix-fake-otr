import { getStore } from '@netlify/blobs';
import { createBlobStoreAdapter } from './content-store.mjs';
import { seedArticles } from './seed-data.mjs';

// Le client est ouvert à chaque opération : l'environnement Netlify Blobs n'est
// garanti que pendant l'exécution de la fonction, pas au chargement du module.
function openBlobs() {
    return getStore({ name: 'loix-fake-otr-content', consistency: 'strong' });
}

// Un seul magasin par instance, pour partager sa file d'écriture entre requêtes.
const store = createBlobStoreAdapter({
    getWithMetadata: (...args) => openBlobs().getWithMetadata(...args),
    setJSON: (...args) => openBlobs().setJSON(...args),
});
let initialization;

export async function getContentStore() {
    if (!initialization) initialization = store.seed(seedArticles);
    try {
        await initialization;
    } catch (error) {
        initialization = undefined;
        throw error;
    }
    return store;
}
