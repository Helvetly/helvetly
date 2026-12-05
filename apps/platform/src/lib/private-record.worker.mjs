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

async function put(db, store, id, value) {
  const tx = db.transaction(store, "readwrite");
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  tx.objectStore(store).put(value, id);
  await done;
}

async function localRecord(data) {
  const db = await (storage ??= openStorage());
  const { workspace, record, revision } = data.context;
  const id = [workspace, record, revision];
  const read = (store, key) => requestResult(db.transaction(store).objectStore(store).get(key));
  // Serialize enrollment across tabs so concurrent first writes keep the same device key.
  const keys = await navigator.locks.request("helvetly-private-record-key:" + workspace, async () => {
    const existing = await read("keys", workspace);
    if (existing) return existing;
    if (data.operation === "load") throw new Error("Missing device key");
    const pair = await crypto.subtle.generateKey("ML-KEM-768", false, ["encapsulateKey", "decapsulateKey"]);
    await put(db, "keys", workspace, pair);
    return pair;
  });
  if (data.operation === "load") {
    return openRecord(keys.privateKey, data.context, await read("records", id));
  }
  const envelope = await sealRecord(keys.publicKey, data.context, data.plaintext);
  await put(db, "records", id, envelope);
}

self.onmessage = async ({ data, ports }) => {
  const [reply] = ports;
  if (!reply) return;
  try {
    const keys = await device;
    let result;
    switch (data.operation) {
      case "save":
      case "load":
        result = await localRecord(data);
        break;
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
