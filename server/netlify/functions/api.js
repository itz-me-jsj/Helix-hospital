const express = require('express');
const serverless = require('serverless-http');
const { api } = require('../../server.js');

const app = express();
app.use(api);

exports.handler = serverless(app);