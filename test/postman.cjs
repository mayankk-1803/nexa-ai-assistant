require("dotenv/config");
const newman = require("newman");
newman.run(
  {
    collection: require("../postman.json"),
    envVar: [{ key: "ownerKey", value: process.env.OWNER_KEY }],
    reporters: [],
  },
  (err, result) => {
    if (err) throw err;
    const { stats, failures } = result.run;
    console.log(stats.requests, stats.assertions);
    for(const failure of failures) console.error(failure.source.name, failure.error.name);
    if (failures.length || stats.assertions.total < 42) process.exitCode = 1;
  },
);
