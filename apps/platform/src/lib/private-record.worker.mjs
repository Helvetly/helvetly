import { openRecord, sealRecord } from "./private-envelope.mjs";

// This experiment keeps the device key for the lifetime of this dedicated worker.
const device = crypto.subtle.generateKey("ML-KEM-768", false, ["encapsulateKey", "decapsulateKey"]);

self.onmessage = async ({ data, ports }) => {
  const [reply] = ports;
  if (!reply) return;
  try {
    const keys = await device;
    let result;
    switch (data.operation) {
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
