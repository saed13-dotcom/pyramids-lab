// Hostinger hPanel Node.js entry point wrapper
process.env.NODE_ENV = process.env.NODE_ENV || "production";
require("./dist/server.cjs");
