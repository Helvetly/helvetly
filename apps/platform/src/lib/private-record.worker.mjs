import { openRecord, sealRecord } from "./private-envelope.mjs";

// This experiment keeps the device key for the lifetime of this dedicated worker.
const device = crypto.subtle.generateKey("ML-KEM-768", false, ["encapsulateKey", "decapsulateKey"]);

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let storage;
async function openStorage() {
  const request = indexedDB.open("helvetly-private-record-experiment", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("keys");
    request.result.createObjectStore("records");
  };
  return requestResult(request);
}

async function storeOnce(db, store, id, value) {
  const tx = db.transaction(store, "readwrite");
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  tx.objectStore(store).add(value, id);
  await done;
}

async function localOperation(data) {
  const db = await (storage ??= openStorage());
  const { workspace, record, revision } = data.context;
  const id = [workspace, record, revision];
  const read = (store, key) => requestResult(db.transaction(store).objectStore(store).get(key));
  // Serialize enrollment across tabs so concurrent first writes keep the same device key.
  const keys = await navigator.locks.request("helvetly-private-record-key:" + workspace, async () => {
    const existing = await read("keys", workspace);
    if (existing) return existing;
    if (data.operation === "load" || data.operation === "openShared") throw new Error("Missing device key");
    const pair = await crypto.subtle.generateKey("ML-KEM-768", false, ["encapsulateKey", "decapsulateKey"]);
    await storeOnce(db, "keys", workspace, pair);
    return pair;
  });
  if (data.operation === "recipient") {
    const publicKey = await crypto.subtle.exportKey("spki", keys.publicKey);
    const fingerprint = await crypto.subtle.digest("SHA-256", publicKey);
    return { publicKey, fingerprint };
  }
  if (data.operation === "openShared") {
    return openRecord(keys.privateKey, data.context, data.envelope);
  }
  if (data.operation === "load") {
    return openRecord(keys.privateKey, data.context, await read("records", id));
  }
  const envelope = await sealRecord(keys.publicKey, data.context, data.plaintext);
  await storeOnce(db, "records", id, envelope);
}

self.onmessage = async ({ data, ports }) => {
  const [reply] = ports;
  if (!reply) return;
  try {
    const keys = await device;
    let result;
    switch (data.operation) {
      case "recipient":
      case "openShared":
      case "save":
      case "load":
        result = await localOperation(data);
        break;
      case "share": {
        // The sender obtains this fingerprint directly from the recipient through a trusted channel.
        const publicKey = new Uint8Array(data.publicKey);
        const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey));
        const expected = new Uint8Array(data.expectedFingerprint);
        if (expected.length !== actual.length || !actual.every((byte, i) => byte === expected[i])) {
          throw new Error("Recipient key mismatch");
        }
        const recipient = await crypto.subtle.importKey("spki", publicKey, "ML-KEM-768", false, ["encapsulateKey"]);
        result = await sealRecord(recipient, data.context, data.plaintext);
        break;
      }
      case "seal":
        result = await sealRecord(keys.publicKey, data.context, data.plaintext);
        break;
      case "open":
        result = await openRecord(keys.privateKey, data.context, data.envelope);
        break;
      default:
        throw new Error("Unknown private record operation");
    }
    reply.postMessage({ result });
  } catch {
    reply.postMessage({ error: "Private record operation failed" });
  } finally {
    reply.close();
  }
};
