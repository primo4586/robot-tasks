const encoder = new TextEncoder();
const kinds = ['assigned', 'deadline'];

function bytes(...parts) {
    const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    parts.forEach(part => { out.set(part, offset); offset += part.length; });
    return out;
}

function decodeBase64Url(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64Url(value) {
    let binary = '';
    new Uint8Array(value).forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hmac(keyBytes, message, subtle) {
    const key = await subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await subtle.sign('HMAC', key, message));
}

async function hkdfExpand(prk, info, length, subtle) {
    const blocks = [];
    let previous = new Uint8Array(0);
    for (let counter = 1; blocks.length * 32 < length; counter++) {
        previous = await hmac(prk, bytes(previous, info, Uint8Array.of(counter)), subtle);
        blocks.push(previous);
    }
    return bytes(...blocks).slice(0, length);
}

async function hkdf(ikm, salt, info, length, subtle) {
    return hkdfExpand(await hmac(salt, ikm, subtle), info, length, subtle);
}

export async function encryptPush(subscription, payload, cryptoApi = crypto) {
    const subtle = cryptoApi.subtle;
    const userPublicKey = decodeBase64Url(subscription.keys.p256dh);
    const authSecret = decodeBase64Url(subscription.keys.auth);
    if (userPublicKey.length !== 65 || authSecret.length !== 16) throw new Error('invalid subscription keys');

    const userKey = await subtle.importKey('raw', userPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const serverKeys = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const serverPublicKey = new Uint8Array(await subtle.exportKey('raw', serverKeys.publicKey));
    const sharedSecret = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: userKey }, serverKeys.privateKey, 256));
    const keyInfo = bytes(encoder.encode('WebPush: info\0'), userPublicKey, serverPublicKey);
    const inputKey = await hkdf(sharedSecret, authSecret, keyInfo, 32, subtle);
    const salt = cryptoApi.getRandomValues(new Uint8Array(16));
    const contentKey = await hkdf(inputKey, salt, encoder.encode('Content-Encoding: aes128gcm\0'), 16, subtle);
    const nonce = await hkdf(inputKey, salt, encoder.encode('Content-Encoding: nonce\0'), 12, subtle);
    const aesKey = await subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
    const plaintext = bytes(encoder.encode(JSON.stringify(payload)), Uint8Array.of(2));
    const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, plaintext));
    const recordSize = new Uint8Array(4);
    new DataView(recordSize.buffer).setUint32(0, 4096);
    return bytes(salt, recordSize, Uint8Array.of(serverPublicKey.length), serverPublicKey, ciphertext);
}

async function vapidAuthorization(endpoint, env, cryptoApi = crypto) {
    const url = new URL(endpoint);
    const header = encodeBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const claims = encodeBase64Url(encoder.encode(JSON.stringify({
        aud: url.origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: env.VAPID_SUBJECT,
    })));
    const input = header + '.' + claims;
    const key = await cryptoApi.subtle.importKey(
        'pkcs8',
        decodeBase64Url(env.VAPID_PRIVATE_KEY),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign']
    );
    const signature = await cryptoApi.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        encoder.encode(input)
    );
    return 'vapid t=' + input + '.' + encodeBase64Url(signature) + ', k=' + env.VAPID_PUBLIC_KEY;
}

function allowedPushEndpoint(endpoint) {
    let url;
    try { url = new URL(endpoint); } catch (e) { return false; }
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        (host === 'fcm.googleapis.com' ||
         host === 'web.push.apple.com' ||
         host.endsWith('.push.services.mozilla.com') ||
         host.endsWith('.notify.windows.com'));
}

function sameSecret(given, expected) {
    if (typeof given !== 'string' || typeof expected !== 'string') return false;
    let mismatch = given.length ^ expected.length;
    const length = Math.max(given.length, expected.length);
    for (let i = 0; i < length; i++) mismatch |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
    return mismatch === 0;
}

async function sendNotification(subscription, kind, env, fetchImpl = fetch, cryptoApi = crypto) {
    if (!kinds.includes(kind) || !allowedPushEndpoint(subscription.endpoint)) throw new Error('invalid push request');
    const payload = {
        kind,
        url: 'https://primo4586.github.io/robot-tasks/',
    };
    let stage = 'encrypting payload';
    try {
        const body = await encryptPush(subscription, payload, cryptoApi);
        stage = 'signing VAPID request';
        const authorization = await vapidAuthorization(subscription.endpoint, env, cryptoApi);
        stage = 'calling push service';
        return await fetchImpl(subscription.endpoint, {
            method: 'POST',
            headers: {
                Authorization: authorization,
                'Content-Encoding': 'aes128gcm',
                'Content-Type': 'application/octet-stream',
                TTL: '86400',
            },
            body,
        });
    } catch (error) {
        const name = error && typeof error.name === 'string' ? error.name : 'Error';
        const message = error && typeof error.message === 'string'
            ? error.message
                .replaceAll(subscription.endpoint, '[subscription endpoint]')
                .replace(/https?:\/\/[^\s"'<>]+/g, '[URL]')
                .slice(0, 160)
            : '';
        console.error('Push delivery failed while ' + stage + ' (' + name +
            (message ? ': ' + message : '') + ').');
        throw error;
    }
}

export async function handleRequest(request, env, fetchImpl = fetch, cryptoApi = crypto) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/send') return new Response('not found', { status: 404 });
    if (!env.PUSH_SHARED_SECRET || !sameSecret(request.headers.get('Authorization'), 'Bearer ' + env.PUSH_SHARED_SECRET)) {
        return new Response('unauthorized', { status: 401 });
    }
    if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_SUBJECT) {
        return new Response('sender not configured', { status: 503 });
    }
    let data;
    try {
        const body = await request.text();
        if (body.length > 10000) return new Response('request too large', { status: 413 });
        data = JSON.parse(body);
    } catch (e) {
        return new Response('bad request', { status: 400 });
    }
    const subscription = data && data.subscription;
    if (!subscription || !subscription.keys ||
        typeof subscription.endpoint !== 'string' ||
        typeof subscription.keys.p256dh !== 'string' ||
        !/^[A-Za-z0-9_-]{87}$/.test(subscription.keys.p256dh) ||
        typeof subscription.keys.auth !== 'string' ||
        !/^[A-Za-z0-9_-]{22}$/.test(subscription.keys.auth) ||
        !kinds.includes(data.kind) || !allowedPushEndpoint(subscription.endpoint)) {
        return new Response('bad request', { status: 400 });
    }
    try {
        const response = await sendNotification(subscription, data.kind, env, fetchImpl, cryptoApi);
        if (response.status === 404 || response.status === 410) {
            return Response.json({ error: 'subscription_expired' }, { status: response.status });
        }
        if (!response.ok) {
            console.error('Push service returned HTTP ' + response.status + '.');
            return Response.json({ error: 'push_failed' }, { status: 502 });
        }
        return Response.json({ ok: true });
    } catch (e) {
        return Response.json({ error: 'push_failed' }, { status: 502 });
    }
}

export default {
    fetch(request, env) {
        return handleRequest(request, env);
    },
};
