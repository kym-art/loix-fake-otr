import { getStore } from '@netlify/blobs';
import { createBlobStoreAdapter } from './content-store.mjs';
import { seedArticles } from './seed-data.mjs';

const store = createBlobStoreAdapter(getStore({
    name: 'loix-fake-otr-content',
    consistency: 'strong',
}));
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
