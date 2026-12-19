import { getContentStore } from './lib/blob-content.mjs';
import { renderPublicPage } from './lib/site-renderer.mjs';

export default async function publicSite(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Méthode non autorisée.', {
            status: 405,
            headers: { allow: 'GET, HEAD', 'x-robots-tag': 'noindex, nofollow' },
        });
    }
    const url = new URL(request.url);
    const requestedPath = url.searchParams.get('path') ?? url.pathname;
    const store = await getContentStore();
    const response = await renderPublicPage(requestedPath, store);
    if (request.method === 'HEAD') {
        return new Response(null, { status: response.status, headers: response.headers });
    }
    return response;
}
