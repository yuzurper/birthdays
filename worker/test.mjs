import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const { encrypt, vapid, b64u, unb64u } = await import('./push.js');
const { default: worker, localNow, isToday, joinNames, validState, runCron } = await import('./index.js');

// RFC 8291, appendix A
const pub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) };
const ec = { name: 'ECDH', namedCurve: 'P-256' };
const pair = {
  publicKey: await crypto.subtle.importKey('jwk', jwk, ec, true, []),
  privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, ec, true, ['deriveBits'])
};
assert.equal(b64u(await encrypt('When I grow up, I want to be a watermelon',
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
  { pair, salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw') })),
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');

// The VAPID signature verifies with the public key
const vp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const auth = await vapid('https://web.push.apple.com/x', { APP_URL: 'https://example.com/', VAPID_PUBLIC: 'p', VAPID_PRIVATE: JSON.stringify(await crypto.subtle.exportKey('jwk', vp.privateKey)) });
const [h, c, s] = auth.match(/t=([^,]+)/)[1].split('.');
assert(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vp.publicKey, unb64u(s), new TextEncoder().encode(h + '.' + c)));
assert.equal(JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/'))).aud, 'https://web.push.apple.com');

// Dates
assert.deepEqual(localNow('America/Toronto', new Date('2026-12-22T14:00:00Z')), { y: 2026, m: 12, d: 22, hour: 9 });
assert.deepEqual(localNow('America/Toronto', new Date('2026-07-11T13:00:00Z')), { y: 2026, m: 7, d: 11, hour: 9 });
assert(isToday({ m: 2, d: 29 }, { y: 2027, m: 2, d: 28 }));
assert(!isToday({ m: 2, d: 29 }, { y: 2028, m: 2, d: 28 }));
assert.equal(joinNames(['A', 'B', 'C']), 'A, B and C');
assert(validState({ rev: 1, list: [{ id: 'a', name: 'A', m: 2, d: 29 }] }));
assert(!validState({ rev: 1, list: [{ id: 'a', name: 'A', m: 2, d: 30 }] }));

// Cron, with a fake store
const store = new Map();
const env = { APP_KEY: 'k', DATA: {
  get: async (k, t) => { const v = store.get(k); return v === undefined ? null : t === 'json' ? JSON.parse(v) : v; },
  put: async (k, v) => void store.set(k, v), delete: async k => void store.delete(k),
  list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) })
} };
store.set('state', JSON.stringify({ rev: 1, list: [{ id: 'x', name: 'Xan', m: 12, d: 22 }, { id: 'y', name: 'Yui', m: 1, d: 4 }] }));
store.set('sub:1', JSON.stringify({ sub: {}, tz: 'America/Toronto' }));
let out = [], status = 500;
const push = async (_, m) => { out.push(m.title); return new Response('', { status }); };
const at = iso => runCron(env, new Date(iso), push);
await at('2026-12-22T13:00:00Z'); assert.equal(out.length, 0);            // 8 AM: too early
const err = console.error; console.error = () => {};
await at('2026-12-22T14:00:00Z'); assert.equal(out.length, 1);            // 9 AM: the push service fails
console.error = err; status = 201;
await at('2026-12-22T15:00:00Z'); assert.equal(out.length, 2);            // 10 AM: second try works
await at('2026-12-22T16:00:00Z'); assert.equal(out.length, 2);            // no repeat
await at('2026-12-23T14:00:00Z'); assert.equal(out.length, 2);            // next day: nothing
await at('2027-12-22T14:00:00Z'); assert.equal(out.length, 3);            // next year: sent again
assert.equal(out[2], 'Birthday today: Xan');
status = 410; await at('2028-12-22T14:00:00Z'); assert(!store.has('sub:1')); // a dead subscription is removed

// Access and conflicts
const call = (m, p, b, k = 'k') => worker.fetch(new Request('https://w' + p, { method: m, headers: { 'X-Key': k }, body: b && JSON.stringify(b) }), env);
assert.equal((await call('GET', '/state', null, 'bad')).status, 403);
assert.equal((await call('PUT', '/state', { rev: 1, list: [] })).status, 409);
assert.equal((await call('PUT', '/state', { rev: 2, list: [] })).status, 200);
console.log('all tests pass');
