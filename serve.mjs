#!/usr/bin/env node
// Serveur statique local, sans dépendance : sert le dossier site/ sur 127.0.0.1 uniquement.
// « /x/ » sert « x/index.html » ; « /x » redirige vers « /x/ » si x est un dossier.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const USAGE = `Site de test fictif — serveur local

Usage :
  node serve.mjs [--port <numéro>] [--root <dossier>]

Options :
  --port <numéro>   Port d'écoute sur 127.0.0.1 (défaut : 8080 ; 0 = port libre au hasard).
  --root <dossier>  Dossier à servir (défaut : site/, à côté de ce script).
  --help, -h        Afficher cette aide.
`;

const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
};

function parseArgs(argv) {
    const options = { port: 8080, root: path.join(SCRIPT_DIR, 'site'), help: false };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--help' || arg === '-h') {
            options.help = true;
        } else if (arg === '--port' || arg === '--root') {
            const value = argv[index + 1];
            index += 1;
            if (value === undefined) throw new Error(`Valeur manquante pour ${arg}`);
            if (arg === '--port') {
                const port = Number(value);
                if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Port invalide : ${value}`);
                options.port = port;
            } else {
                options.root = value;
            }
        } else {
            throw new Error(`Option inconnue : ${arg}`);
        }
    }
    return options;
}

function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers });
    res.end(body);
}

function startServer(root, port) {
    const resolvedRoot = path.resolve(root);
    if (!existsSync(resolvedRoot) || !statSync(resolvedRoot).isDirectory()) {
        throw new Error(`Dossier introuvable : ${resolvedRoot}`);
    }
    const server = createServer((req, res) => {
        let pathname;
        try {
            pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
        } catch {
            send(res, 400, 'requête invalide');
            return;
        }
        const target = path.resolve(resolvedRoot, `.${pathname}`);
        // Aucun fichier hors du dossier servi.
        if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) {
            send(res, 404, 'introuvable');
            return;
        }
        if (existsSync(target) && statSync(target).isDirectory() && !pathname.endsWith('/')) {
            send(res, 301, 'déplacé', { location: `${pathname}/` });
            return;
        }
        const file = pathname.endsWith('/') ? path.join(target, 'index.html') : target;
        if (!existsSync(file) || !statSync(file).isFile()) {
            send(res, 404, 'introuvable');
            return;
        }
        res.writeHead(200, { 'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream' });
        res.end(readFileSync(file));
    });
    server.listen(port, '127.0.0.1', () => {
        const { port: actualPort } = server.address();
        process.stdout.write(`Site servi sur http://127.0.0.1:${actualPort}/ (dossier : ${resolvedRoot})\n`);
        process.stdout.write('Arrêt : Ctrl+C.\n');
    });
    return server;
}

try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        process.stdout.write(USAGE);
    } else {
        startServer(options.root, options.port);
    }
} catch (error) {
    process.stderr.write(`Erreur : ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exitCode = 2;
}
