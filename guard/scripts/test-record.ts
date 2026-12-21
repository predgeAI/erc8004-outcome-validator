// The record checks behind the "Verified" pill: which key signed, over what, and is that key still good.
// Fixtures are the SDK's live records and key list (21 Dec 2026) and one October 2026 batch record. No network.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { checkKey, isHistorical } from "../src/lib/api";
import { decide } from "../src/lib/decide";
import { verifyEd25519, type SignedRecord } from "../src/lib/verify";

const root = new URL("../../../", import.meta.url); // bundled to guard/node_modules/.cache
const json = (p: string) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
const v2: SignedRecord = json("sdk/test/fixtures/settlement-risk-v2.json").attestation;
const v1: SignedRecord = json("sdk/test/fixtures/settlement-risk-v1-retired-key.json").attestation;
const old: SignedRecord = json("monad/batch/records/1137824.json").attestation;
const keys = json("sdk/test/fixtures/predge-keys.json");
const serve = (doc: unknown) => { globalThis.fetch = (async () => { if (!doc) throw new Error("offline"); return new Response(JSON.stringify(doc)); }) as typeof fetch; };
let n = 0;
const t = async (name: string, f: () => Promise<void>) => { await f(); console.log(`ok ${++n} ${name}`); };

serve(keys);
await t("a live v2 record verifies under the current key, a v1 record under the retired key", async () => {
  assert.equal(v2.version, "predge-attest-v2");
  for (const r of [v2, v1]) { assert.equal((await verifyEd25519(r)).ok, true); assert.equal((await checkKey(r)).ok, true); }
});
await t("the version is enforced", async () => {
  for (const version of ["predge-attest-v1", undefined, "predge-attest-v3", ""]) assert.equal((await verifyEd25519({ ...v2, version })).ok, false);
  assert.equal((await verifyEd25519({ ...v1, version: "predge-attest-v2" })).ok, false);
  assert.equal((await verifyEd25519({ ...v2, canonical: v2.canonical.replace('"No"', '"Yes"') })).ok, false);
});
await t("a record under the revoked key is historical, online or not, and never safe to act on", async () => {
  for (const doc of [keys, null]) {
    serve(doc);
    const k = await checkKey(old);
    assert.equal(k.ok, false);
    assert.equal(k.revokedAt, "2026-10-21T00:00:00.000Z");
  }
  assert.equal((await verifyEd25519(old)).ok, true);
  assert.equal(isHistorical(old), true);
  assert.equal(decide(JSON.parse(old.canonical), false, null, true).safe, false);
});
await t("a pinned key that the registry later revokes stops verifying; an unknown key never does", async () => {
  serve({ keys: keys.keys.map((k: { public_key: string }) => (k.public_key === v2.public_key ? { ...k, status: "revoked", active: false, revoked_at: "2027-01-01T00:00:00Z" } : k)) });
  assert.deepEqual(await checkKey(v2).then((k) => [k.ok, k.revokedAt]), [false, "2027-01-01T00:00:00Z"]);
  serve(keys);
  assert.equal((await checkKey({ ...v2, public_key: "ab".repeat(32) })).ok, false);
});
console.log(`\n${n} tests passed`);
