'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const workerModule = require('../push-worker.mjs');
const { handleRequest } = workerModule;
const worker = workerModule.default;

const encoder = new TextEncoder();

function concat(...parts) {
    const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    parts.forEach(part => { result.set(part, offset); offset += part.length; });
    return result;
}

function encodeBase64Url(value) {
    return Buffer.from(value).toString('base64url');
}

function decodeBase64Url(value) {
    return new Uint8Array(Buffer.from(value, 'base64url'));
}

async function fixture() {
    const userKeys = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const vapidKeys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const userPublicKey = new Uint8Array(await webcrypto.subtle.exportKey('raw', userKeys.publicKey));
    const vapidPublicKey = new Uint8Array(await webcrypto.subtle.exportKey('raw', vapidKeys.publicKey));
    const vapidPrivateKey = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', vapidKeys.privateKey));
    const auth = webcrypto.getRandomValues(new Uint8Array(16));
    const env = {
        PUSH_SHARED_SECRET: 'test-secret',
        VAPID_PRIVATE_KEY: encodeBase64Url(vapidPrivateKey),
        VAPID_PUBLIC_KEY: encodeBase64Url(vapidPublicKey),
        VAPID_SUBJECT: 'mailto:team@example.invalid',
    };
    const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-endpoint',
        keys: { p256dh: encodeBase64Url(userPublicKey), auth: encodeBase64Url(auth) },
    };
    return { env, subscription, userKeys, userPublicKey, vapidPublicKey, auth };
}

test('Worker authenticates requests and rejects non-push endpoints', async () => {
    const { env, subscription } = await fixture();
    const unauthorized = await handleRequest(new Request('https://worker.test/send', {
        method: 'POST',
        body: JSON.stringify({ subscription, kind: 'assigned' }),
    }), env, fetch, webcrypto);
    assert.strictEqual(unauthorized.status, 401);

    const request = new Request('https://worker.test/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-secret' },
        body: JSON.stringify({
            subscription: Object.assign({}, subscription, { endpoint: 'https://attacker.example/send' }),
            kind: 'assigned',
        }),
    });
    const rejected = await handleRequest(request, env, fetch, webcrypto);
    assert.strictEqual(rejected.status, 400);
});

test('Worker encrypts a generic payload and signs a VAPID request that decrypts', async () => {
    const { env, subscription, userKeys, userPublicKey, vapidPublicKey, auth } = await fixture();
    let sent;
    const response = await handleRequest(new Request('https://worker.test/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-secret' },
        body: JSON.stringify({ subscription, kind: 'deadline' }),
    }), env, async (endpoint, options) => {
        sent = { endpoint, options };
        return new Response(null, { status: 201 });
    }, webcrypto);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(sent.endpoint, subscription.endpoint);
    assert.strictEqual(sent.options.headers['Content-Encoding'], 'aes128gcm');
    assert.strictEqual(sent.options.headers.TTL, '86400');

    const record = new Uint8Array(sent.options.body);
    const salt = record.slice(0, 16);
    const serverKeyLength = record[20];
    assert.strictEqual(serverKeyLength, 65);
    const serverPublicKey = record.slice(21, 21 + serverKeyLength);
    const ciphertext = record.slice(21 + serverKeyLength);
    const senderPublicKey = await webcrypto.subtle.importKey(
        'raw', serverPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []
    );
    const sharedSecret = new Uint8Array(await webcrypto.subtle.deriveBits(
        { name: 'ECDH', public: senderPublicKey }, userKeys.privateKey, 256
    ));
    const keyInfo = concat(encoder.encode('WebPush: info\0'), userPublicKey, serverPublicKey);
    const hkdfKey = await webcrypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveBits']);
    const inputKey = new Uint8Array(await webcrypto.subtle.deriveBits({
        name: 'HKDF', hash: 'SHA-256', salt: auth, info: keyInfo,
    }, hkdfKey, 256));
    const contentKey = await webcrypto.subtle.deriveBits({
        name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('Content-Encoding: aes128gcm\0'),
    }, await webcrypto.subtle.importKey('raw', inputKey, 'HKDF', false, ['deriveBits']), 128);
    const nonce = await webcrypto.subtle.deriveBits({
        name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('Content-Encoding: nonce\0'),
    }, await webcrypto.subtle.importKey('raw', inputKey, 'HKDF', false, ['deriveBits']), 96);
    const aesKey = await webcrypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['decrypt']);
    const plaintext = new Uint8Array(await webcrypto.subtle.decrypt({
        name: 'AES-GCM', iv: nonce, tagLength: 128,
    }, aesKey, ciphertext));
    assert.strictEqual(plaintext[plaintext.length - 1], 2, 'RFC 8291 delimiter is present');
    const payload = JSON.parse(new TextDecoder().decode(plaintext.slice(0, -1)));
    assert.deepStrictEqual(payload, {
        kind: 'deadline',
        url: 'https://primo4586.github.io/robot-tasks/',
    });

    const authorization = sent.options.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.ok(authorization);
    assert.strictEqual(authorization[2], env.VAPID_PUBLIC_KEY);
    const [header, claims, signature] = authorization[1].split('.');
    const publicVapidKey = await webcrypto.subtle.importKey(
        'raw', vapidPublicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    assert.strictEqual(await webcrypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' }, publicVapidKey,
        decodeBase64Url(signature), encoder.encode(header + '.' + claims)
    ), true);
    const decodedClaims = JSON.parse(new TextDecoder().decode(decodeBase64Url(claims)));
    assert.strictEqual(decodedClaims.aud, 'https://fcm.googleapis.com');
    assert.strictEqual(decodedClaims.sub, env.VAPID_SUBJECT);
    assert.ok(decodedClaims.exp > Math.floor(Date.now() / 1000));
});

test('Worker preserves expired-subscription status so Apps Script can remove it', async () => {
    const { env, subscription } = await fixture();
    const response = await handleRequest(new Request('https://worker.test/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-secret' },
        body: JSON.stringify({ subscription, kind: 'assigned' }),
    }), env, async () => new Response(null, { status: 410 }), webcrypto);
    assert.strictEqual(response.status, 410);
    assert.deepStrictEqual(await response.json(), { error: 'subscription_expired' });
});

test('Worker entrypoint ignores Cloudflare execution context when sending pushes', async () => {
    const { env, subscription } = await fixture();
    const originalFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
        called = true;
        return new Response(null, { status: 201 });
    };
    try {
        const response = await worker.fetch(new Request('https://worker.test/send', {
            method: 'POST',
            headers: { Authorization: 'Bearer test-secret' },
            body: JSON.stringify({ subscription, kind: 'assigned' }),
        }), env, { waitUntil() {} });
        assert.strictEqual(response.status, 200);
        assert.strictEqual(called, true);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Worker logs safe diagnostics for crypto and push-service failures', async () => {
    const { env, subscription } = await fixture();
    const messages = [];
    const originalError = console.error;
    console.error = message => messages.push(String(message));
    try {
        const invalidKey = Object.assign({}, env, { VAPID_PRIVATE_KEY: 'invalid' });
        const cryptoFailure = await handleRequest(new Request('https://worker.test/send', {
            method: 'POST',
            headers: { Authorization: 'Bearer test-secret' },
            body: JSON.stringify({ subscription, kind: 'assigned' }),
        }), invalidKey, fetch, webcrypto);
        assert.strictEqual(cryptoFailure.status, 502);
        assert.match(messages[0], /signing VAPID request/);
        assert.ok(!messages[0].includes(env.PUSH_SHARED_SECRET));

        const providerFailure = await handleRequest(new Request('https://worker.test/send', {
            method: 'POST',
            headers: { Authorization: 'Bearer test-secret' },
            body: JSON.stringify({ subscription, kind: 'assigned' }),
        }), env, async () => new Response(null, { status: 403 }), webcrypto);
        assert.strictEqual(providerFailure.status, 502);
        assert.match(messages[1], /push service returned HTTP 403/i);
        assert.ok(!messages[1].includes(env.PUSH_SHARED_SECRET));

        const fetchFailure = await handleRequest(new Request('https://worker.test/send', {
            method: 'POST',
            headers: { Authorization: 'Bearer test-secret' },
            body: JSON.stringify({ subscription, kind: 'assigned' }),
        }), env, async () => {
            throw new TypeError('fetch failed for ' + subscription.endpoint);
        }, webcrypto);
        assert.strictEqual(fetchFailure.status, 502);
        assert.match(messages[2], /calling push service \(TypeError: fetch failed for \[subscription endpoint\]\)/i);
        assert.ok(!messages[2].includes(subscription.endpoint));
        assert.ok(!messages[2].includes('test-endpoint'));
        assert.ok(!messages[2].includes(env.PUSH_SHARED_SECRET));
    } finally {
        console.error = originalError;
    }
});
