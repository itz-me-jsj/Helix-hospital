const serverless = require('serverless-http');
const { api } = require('../../server.js');

exports.handler = serverless(api);