import { sources } from "./sources.mjs";

const base = process.argv[2];
const ids = sources(base)
  .filter((row) => !row.published)
  .map((row) => row.id);
console.log("ids=" + JSON.stringify(ids));
