const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sendGoogleAdsLeadToZapier } = require('../src/services/zapierService');

test('routes AA Tower landing page leads to its dedicated Zapier hook', async () => {
  const envVarName = 'AA_TOWER_ZAPIER_WEBHOOK_URL';
  const hookUrl = 'https://hooks.zapier.com/hooks/catch/test/aa-tower/';
  const previousUrl = process.env[envVarName];
  const originalFetch = global.fetch;
  let requestUrl;

  process.env[envVarName] = hookUrl;
  global.fetch = async (url) => {
    requestUrl = url;
    return { ok: true };
  };

  try {
    const result = await sendGoogleAdsLeadToZapier({
      landingPage: 'AA Tower',
      source: 'Landing Page Lead',
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(requestUrl, hookUrl);
  } finally {
    global.fetch = originalFetch;
    if (previousUrl === undefined) {
      delete process.env[envVarName];
    } else {
      process.env[envVarName] = previousUrl;
    }
  }
});

test('routes Mauritius landing page leads to its dedicated Zapier hook', async () => {
  const envVarName = 'MAURITIUS_ZAPIER_WEBHOOK_URL';
  const hookUrl = 'https://hooks.zapier.com/hooks/catch/test/mauritius/';
  const previousUrl = process.env[envVarName];
  const originalFetch = global.fetch;
  let requestUrl;

  process.env[envVarName] = hookUrl;
  global.fetch = async (url) => {
    requestUrl = url;
    return { ok: true };
  };

  try {
    const result = await sendGoogleAdsLeadToZapier({
      landingPage: 'Mauritius',
      source: 'Landing Page Lead',
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(requestUrl, hookUrl);
  } finally {
    global.fetch = originalFetch;
    if (previousUrl === undefined) {
      delete process.env[envVarName];
    } else {
      process.env[envVarName] = previousUrl;
    }
  }
});
