require("dotenv/config");
const newman = require("newman");
const collection = require("../postman.json");
const live = process.argv.includes("--gemini");
collection.item = collection.item.filter(item => (item.name === "Gemini live") === live);
newman.run(
  {
    collection,
    envVar: [{ key: "ownerKey", value: process.env.OWNER_KEY }],
    reporters: [],
  },
  (err, result) => {
    if (err) throw err;
    const { stats, failures } = result.run;
    console.log(stats.requests, stats.assertions);
    for(const failure of failures) console.error(failure.source.name, failure.error.name);
    if (failures.length || stats.assertions.total < (live ? 20 : 42)) process.exitCode = 1;
  },
).on("request", (err, { item, response }) => {
  if (live) console.log(item.name, response?.code);
});
