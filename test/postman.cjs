require("dotenv/config");
const newman = require("newman");
const collection = require("../postman.json");
const queries = process.argv.includes("--queries");
const memory = process.argv.includes("--memory");
const records = process.argv.includes("--records");
const live = records || memory || queries || process.argv.includes("--gemini");
const folder = records
  ? "Intelligent Record Management"
  : memory
    ? "Conversational Memory"
    : queries
      ? "AI Queries"
      : "Gemini live";
collection.item = collection.item.filter((item) =>
  live ? item.name === folder : !item.item,
);
newman
  .run(
    {
      collection,
      envVar: [{ key: "ownerKey", value: process.env.OWNER_KEY }],
      reporters: [],
    },
    (err, result) => {
      if (err) throw err;
      const { stats, failures } = result.run;
      console.log(stats.requests, stats.assertions);
      for (const failure of failures)
        console.error(failure.source.name, failure.error.name);
      if (
        failures.length ||
        stats.assertions.total <
          (records ? 20 : memory ? 12 : queries ? 7 : live ? 20 : 42)
      )
        process.exitCode = 1;
    },
  )
  .on("request", (err, { item, response }) => {
    if (live) console.log(item.name, response?.code);
  });
