const serverless = require("serverless-http");
const path = require("path");

process.env.PICSBAY_NETLIFY_FUNCTION = "true";

const app = require("../../app");
app.set("views", path.join(__dirname, "..", "..", "views"));

exports.handler = serverless(app);
