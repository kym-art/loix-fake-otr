import { getContentStore } from './lib/blob-content.mjs';
import {
    adminConfigurationError,
    handleAdminApi,
} from './lib/admin-handler.mjs';

export default async function adminApi(request, context) {
    if (adminConfigurationError(process.env)) {
        return handleAdminApi(request, null, process.env, context?.ip);
    }
    const store = await getContentStore();
    const ip = context?.ip ?? request.headers.get('x-nf-client-connection-ip') ?? 'unknown';
    return handleAdminApi(request, store, process.env, ip);
}
