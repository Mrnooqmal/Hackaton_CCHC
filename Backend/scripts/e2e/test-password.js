const crypto = require('crypto');

const testPassword = (prefix) => `${prefix}-${crypto.randomBytes(5).toString('hex')}${crypto.randomInt(10)}`;

module.exports = { testPassword };
