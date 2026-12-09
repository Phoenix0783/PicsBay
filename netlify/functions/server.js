const serverless = require("serverless-http");

process.env.PICSBAY_NETLIFY_FUNCTION = "true";

const app = require("../../app");

exports.handler = serverless(app);
