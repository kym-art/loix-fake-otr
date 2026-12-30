#!/usr/bin/env node
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createFileStore } from './netlify/functions/lib/content-store.mjs';
import { handleAdminApi, handleAdminPage } from './netlify/functions/lib/admin-handler.mjs';
import { renderPublicPage } from './netlify/functions/lib/site-renderer.mjs';
import { seedArticles } from './netlify/functions/lib/seed-data.mjs';
import { migrateSlugs } from './netlify/functions/lib/slug-migration.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const storePath = process.env.LOCAL_CONTENT_FILE
    ? path.resolve(process.env.LOCAL_CONTENT_FILE)
    : path.join(tmpdir(), 'loix-fake-otr-content.json');
const store = createFileStore(storePath);
const portValue = process.env.PORT ?? '8080';
const port = Number(portValue);

if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Port invalide : ${portValue}`);
}

await store.seed(seedArticles);
await migrateSlugs(store);

async function sendResponse(response, nodeResponse) {
    const headers = {};
    for (const [name, value] of response.headers) headers[name] = value;
    const cookies = response.headers.getSetCookie?.();
    if (cookies?.length) headers['set-cookie'] = cookies;
    nodeResponse.writeHead(response.status, headers);
    if (nodeResponse.req.method === 'HEAD') {
        nodeResponse.end();
        return;
    }
    nodeResponse.end(Buffer.from(await response.arrayBuffer()));
}

async function readRequestBody(request, maximumBytes) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > maximumBytes) return null;
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

async function handleRequest(request, response) {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
    const pathname = url.pathname;
    let result;

    if (pathname === '/admin' || pathname === '/admin/') {
        result = handleAdminPage(process.env);
    } else if (pathname === '/.netlify/functions/admin-api') {
        const body = request.method === 'GET' || request.method === 'HEAD'
            ? undefined
            : await readRequestBody(request, 130_000);
        if (body === null) {
            result = new Response(JSON.stringify({ error: 'La requête dépasse la taille autorisée.' }), {
                status: 413,
                headers: { 'content-type': 'application/json; charset=utf-8', 'x-robots-tag': 'noindex, nofollow' },
            });
        } else {
            const headers = new Headers();
            for (const [name, value] of Object.entries(request.headers)) {
                if (typeof value === 'string') headers.set(name, value);
            }
            const apiRequest = new Request(url, {
                method: request.method,
                headers,
                ...(body === undefined ? {} : { body }),
            });
            result = await handleAdminApi(apiRequest, store, process.env, request.socket.remoteAddress);
        }
    } else if (pathname === '/actualites' || pathname === '/actualites/'
        || /^\/articles\/[^/]+\/?$/.test(pathname)) {
        result = await renderPublicPage(pathname, store);
    } else if (pathname === '/') {
        result = new Response(null, {
            status: 302,
            headers: { location: '/actualites/', 'x-robots-tag': 'noindex, nofollow' },
        });
    } else if (pathname === '/robots.txt') {
        const robots = await readFile(path.join(SCRIPT_DIR, 'site', 'robots.txt'));
        result = new Response(robots, {
            headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow' },
        });
    } else {
        result = new Response('Page introuvable.', {
            status: 404,
            headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow' },
        });
    }

    await sendResponse(result, response);
}

const server = createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
        console.error('Échec du serveur local.', error);
        if (!response.headersSent) {
            response.writeHead(500, {
                'content-type': 'text/plain; charset=utf-8',
                'x-robots-tag': 'noindex, nofollow',
            });
        }
        response.end('Une erreur interne est survenue.');
    });
});

server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    process.stdout.write(`Application servie sur http://127.0.0.1:${address.port}/\n`);
    process.stdout.write(`Stockage local : ${storePath}\n`);
});
