'use strict';
/*
 * Vercel entry point. Vercel runs this as a serverless function for every /api/* request
 * (see vercel.json). It reuses the same Express app as the local server (server/src/app.js).
 * The MongoDB connection is opened once per function instance and reused between requests.
 * Locally, keep using `npm run dev` inside server/.
 */
const { connect } = require('../server/src/db');
const app = require('../server/src/app');

let ready = null;

module.exports = async (req, res) => {
  try {
    if (!ready) ready = connect();
    await ready;
  } catch (err) {
    ready = null; // try again on the next request
    console.error('Could not connect to MongoDB:', err.message);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'The voucher service is temporarily unavailable. Please try again shortly.' }));
    return;
  }
  return app(req, res);
};
