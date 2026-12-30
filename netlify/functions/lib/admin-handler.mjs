import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { escapeHtml } from './web-utils.mjs';
import { renderAdminHtml } from './admin-page.mjs';

const SESSION_COOKIE = 'admin_session';
const SESSION_SECONDS = 12 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_ATTEMPT_LIMIT = 5;
const loginAttempts = new Map();
const allowedSections = new Set(['actualites', 'communiques']);
const MAX_BODY_LENGTH = 130_000;
const forbiddenContent = /(^|[^\p{L}\p{N}_])(fictif|fictifs|fictive|fictives|fictivement|factices?|tests?|testée?s?|tester|exemples?|simulations?|simulée?s?|simuler|démos?|demos?|démonstrations?|maquettes?|fake|mock)(?=$|[^\p{L}\p{N}_])/iu;

class InputError extends Error {}

export function adminConfigurationError(env) {
    if (typeof env.ADMIN_PASSWORD !== 'string' || env.ADMIN_PASSWORD.length === 0) {
        return 'Configuration manquante : définissez ADMIN_PASSWORD dans les variables d’environnement.';
    }
    if (typeof env.SESSION_SECRET !== 'string' || Buffer.byteLength(env.SESSION_SECRET, 'utf8') < 32) {
        return 'Configuration invalide : définissez SESSION_SECRET avec au moins 32 caractères.';
    }
    return null;
}

function jsonResponse(status, payload, headers = {}) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
    });
}

function sign(payload, secret) {
    return createHmac('sha256', secret).update(payload).digest('base64url');
}

function createSession(secret) {
    const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const payload = `${expiresAt}.${randomBytes(18).toString('base64url')}`;
    return `${payload}.${sign(payload, secret)}`;
}

function cookieValue(request) {
    const cookieHeader = request.headers.get('cookie') ?? '';
    const cookie = cookieHeader.split(';').map((part) => part.trim())
        .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
    return cookie?.slice(SESSION_COOKIE.length + 1) ?? '';
}

function hasValidSession(request, secret) {
    const parts = cookieValue(request).split('.');
    if (parts.length !== 3 || !/^\d+$/.test(parts[0])) return false;
    const expiresAt = Number(parts[0]);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false;

    const payload = `${parts[0]}.${parts[1]}`;
    const expected = Buffer.from(sign(payload, secret));
    const actual = Buffer.from(parts[2]);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function sameOriginRequest(request) {
    if (request.headers.get('x-admin-request') !== '1') return false;
    const origin = request.headers.get('origin');
    if (!origin) return false;
    try {
        return new URL(origin).origin === new URL(request.url).origin;
    } catch {
        return false;
    }
}

function passwordMatches(provided, expected, secret) {
    if (typeof provided !== 'string') return false;
    const suppliedDigest = createHmac('sha256', secret).update(provided).digest();
    const expectedDigest = createHmac('sha256', secret).update(expected).digest();
    return timingSafeEqual(suppliedDigest, expectedDigest);
}

function consumeLoginAttempt(ip) {
    const now = Date.now();
    for (const [key, record] of loginAttempts) {
        if (record.windowStart + LOGIN_WINDOW_MS <= now) loginAttempts.delete(key);
    }
    const key = ip || 'unknown';
    const current = loginAttempts.get(key);
    if (current && current.attempts >= LOGIN_ATTEMPT_LIMIT
        && current.windowStart + LOGIN_WINDOW_MS > now) {
        return false;
    }
    const next = current && current.windowStart + LOGIN_WINDOW_MS > now
        ? { ...current, attempts: current.attempts + 1 }
        : { attempts: 1, windowStart: now };
    loginAttempts.set(key, next);
    return true;
}

function normalizeText(value) {
    return value.replace(/\r\n?/g, '\n').trim();
}

function validateArticle(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new InputError('Les champs de l’article sont invalides.');
    }
    if (!allowedSections.has(input.section)) {
        throw new InputError('Choisissez une section valide.');
    }
    if (typeof input.title !== 'string') throw new InputError('Le titre est obligatoire.');
    const title = input.title.replace(/\s+/g, ' ').trim();
    if (!title || title.length > 300) throw new InputError('Le titre doit contenir de 1 à 300 caractères.');
    if (typeof input.date !== 'string' || !isValidDate(input.date)) {
        throw new InputError('La date doit être une date réelle au format AAAA-MM-JJ.');
    }
    if (typeof input.text !== 'string') throw new InputError('Le texte est obligatoire.');
    const text = normalizeText(input.text);
    if (!text || text.length > 20_000) throw new InputError('Le texte doit contenir de 1 à 20 000 caractères.');
    const forbidden = forbiddenContent.exec(`${title}\n${text}`);
    if (forbidden) {
        throw new InputError(`Retirez le mot « ${forbidden[2]} » du titre ou du texte.`);
    }
    return { section: input.section, title, date: input.date, text };
}

function isValidDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const [, yearText, monthText, dayText] = match;
    const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
    return date.getUTCFullYear() === Number(yearText)
        && date.getUTCMonth() === Number(monthText) - 1
        && date.getUTCDate() === Number(dayText);
}

export function slugify(title) {
    const normalized = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const slug = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '');
    return slug || 'article';
}

async function parsePayload(request) {
    const body = await request.text();
    if (body.length > MAX_BODY_LENGTH) throw new InputError('La requête dépasse la taille autorisée.');
    try {
        const payload = JSON.parse(body);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new InputError('Le format de la requête est invalide.');
        }
        return payload;
    } catch (error) {
        if (error instanceof InputError) throw error;
        throw new InputError('Le format JSON de la requête est invalide.');
    }
}

function cookieHeader(value, maxAge = SESSION_SECONDS) {
    return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

function inputErrorResponse(error) {
    return jsonResponse(400, { error: error.message });
}

function validateId(id) {
    if (typeof id !== 'string' || id.length > 80 || !/^[a-z0-9-]+$/.test(id)) {
        throw new InputError('L’identifiant de l’article est invalide.');
    }
    return id;
}

export async function handleAdminApi(request, store, env = process.env, ip = 'unknown') {
    const configurationError = adminConfigurationError(env);
    if (configurationError) return jsonResponse(503, { error: configurationError });

    const url = new URL(request.url);
    const action = url.searchParams.get('action') ?? '';
    if (!['GET', 'POST'].includes(request.method)) {
        return jsonResponse(405, { error: 'Méthode non autorisée.' }, { allow: 'GET, POST' });
    }

    if (request.method === 'GET') {
        if (action === 'status') {
            return jsonResponse(200, { authenticated: hasValidSession(request, env.SESSION_SECRET) });
        }
        if (action !== 'list') return jsonResponse(404, { error: 'Action introuvable.' });
        if (!hasValidSession(request, env.SESSION_SECRET)) {
            return jsonResponse(401, { error: 'Connexion requise.' });
        }
        const section = url.searchParams.get('section');
        if (!allowedSections.has(section)) return jsonResponse(400, { error: 'Choisissez une section valide.' });
        return jsonResponse(200, { articles: await store.listArticles(section) });
    }

    if (action !== 'login' && !hasValidSession(request, env.SESSION_SECRET)) {
        return jsonResponse(401, { error: 'Connexion requise.' });
    }

    if (!sameOriginRequest(request)) {
        return jsonResponse(403, { error: 'Requête intersite refusée.' });
    }

    let payload;
    try {
        payload = await parsePayload(request);
    } catch (error) {
        if (error instanceof InputError) return inputErrorResponse(error);
        throw error;
    }

    if (action === 'login') {
        if (!consumeLoginAttempt(ip)) {
            return jsonResponse(429, { error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
        }
        if (!passwordMatches(payload.password, env.ADMIN_PASSWORD, env.SESSION_SECRET)) {
            return jsonResponse(401, { error: 'Mot de passe incorrect.' });
        }
        loginAttempts.delete(ip || 'unknown');
        const cookie = cookieHeader(createSession(env.SESSION_SECRET));
        return jsonResponse(200, { authenticated: true }, { 'set-cookie': cookie });
    }

    if (action === 'logout') {
        return jsonResponse(200, { authenticated: false }, { 'set-cookie': cookieHeader('', 0) });
    }

    if (action === 'create') {
        let article;
        try {
            article = validateArticle(payload);
        } catch (error) {
            if (error instanceof InputError) return inputErrorResponse(error);
            throw error;
        }
        const baseId = slugify(article.title);
        let id = baseId;
        let suffix = 2;
        while (await store.getArticle(id)) {
            const suffixText = `-${suffix}`;
            id = `${baseId.slice(0, 80 - suffixText.length)}${suffixText}`;
            suffix += 1;
        }
        const created = await store.createArticle({ id, ...article });
        return jsonResponse(201, { article: created });
    }

    if (action === 'update') {
        let id;
        let article;
        try {
            id = validateId(payload.id);
            article = validateArticle(payload);
        } catch (error) {
            if (error instanceof InputError) return inputErrorResponse(error);
            throw error;
        }
        const updated = await store.updateArticle(id, { id, ...article });
        return updated
            ? jsonResponse(200, { article: updated })
            : jsonResponse(404, { error: 'Article introuvable.' });
    }

    if (action === 'delete') {
        let id;
        try {
            id = validateId(payload.id);
        } catch (error) {
            if (error instanceof InputError) return inputErrorResponse(error);
            throw error;
        }
        return await store.deleteArticle(id)
            ? jsonResponse(200, { deleted: true })
            : jsonResponse(404, { error: 'Article introuvable.' });
    }

    if (action === 'reorder') {
        const { section, ids } = payload;
        if (!allowedSections.has(section) || !Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
            return jsonResponse(400, { error: 'Les données de réorganisation sont invalides.' });
        }
        let orderedIds;
        try {
            orderedIds = ids.map(validateId);
        } catch (error) {
            if (error instanceof InputError) return inputErrorResponse(error);
            throw error;
        }
        const currentIds = (await store.listArticles(section)).map(({ id }) => id);
        if (orderedIds.length !== currentIds.length
            || new Set(orderedIds).size !== orderedIds.length
            || orderedIds.some((id) => !currentIds.includes(id))) {
            return jsonResponse(400, { error: 'L’ordre fourni ne correspond pas aux articles de la section.' });
        }
        await store.reorderArticles(section, orderedIds);
        return jsonResponse(200, { reordered: true });
    }

    return jsonResponse(404, { error: 'Action introuvable.' });
}

export function handleAdminPage(env = process.env) {
    const configurationError = adminConfigurationError(env);
    if (configurationError) {
        return new Response(escapeHtml(configurationError), {
            status: 503,
            headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow' },
        });
    }
    return new Response(renderAdminHtml(), {
        status: 200,
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'x-robots-tag': 'noindex, nofollow',
            'cache-control': 'no-store',
        },
    });
}
