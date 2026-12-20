import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { openCatalog } from "./catalog.mjs";

const key = createPrivateKey({
  key: Buffer.from(process.env.CATALOG_SIGNING_KEY, "base64"),
  format: "der",
  type: "pkcs8",
});
const bytes = readFileSync("index.json");
const envelope = {
  payload: bytes.toString("base64"),
  signature: sign(null, bytes, key).toString("base64"),
};
openCatalog(envelope);
writeFileSync("catalog.json", JSON.stringify(envelope) + "\n", { flag: "wx" });
