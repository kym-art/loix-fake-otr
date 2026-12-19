import { handleAdminPage } from './lib/admin-handler.mjs';

export default function adminPage() {
    return handleAdminPage(process.env);
}
