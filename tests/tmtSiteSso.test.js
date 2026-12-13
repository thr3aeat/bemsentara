'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  resolveLoginOrigin,
  resolveAuthOriginForRequest,
  DEFAULT_LOGIN_ORIGIN,
} = require('../server/services/tmtLoginOrigin');

describe('TMT SSO login origin resolution', () => {
  it('uses BASE_URL when it points to the active main domain (eko.hs.vc)', () => {
    assert.equal(
      resolveLoginOrigin({ env: {}, baseUrl: 'https://eko.hs.vc/', hosts: ['tmt.my.to'] }),
      'https://eko.hs.vc'
    );
  });

  it('skips suspended ekoyildiz.duckdns.org BASE_URL and falls back to RENDER_EXTERNAL_URL or eko.hs.vc', () => {
    assert.equal(
      resolveLoginOrigin({ env: {}, baseUrl: 'https://ekoyildiz.duckdns.org', hosts: ['tmt.my.to'] }),
      DEFAULT_LOGIN_ORIGIN
    );
    assert.equal(
      resolveLoginOrigin({
        env: { RENDER_EXTERNAL_URL: 'https://active-render.onrender.com' },
        baseUrl: 'https://ekoyildiz.duckdns.org',
        hosts: ['tmt.my.to'],
      }),
      'https://active-render.onrender.com'
    );
  });

  it('falls back to eko.hs.vc when BASE_URL is localhost or the TMT host itself', () => {
    assert.equal(
      resolveLoginOrigin({ env: {}, baseUrl: 'http://localhost:3000', hosts: ['tmt.my.to'] }),
      'https://eko.hs.vc'
    );
    assert.equal(
      resolveLoginOrigin({ env: {}, baseUrl: 'https://tmt.my.to', hosts: ['tmt.my.to'] }),
      'https://eko.hs.vc'
    );
  });

  it('respects explicit TMT_LOGIN_ORIGIN override when set to a non-TMT host', () => {
    assert.equal(
      resolveLoginOrigin({
        env: { TMT_LOGIN_ORIGIN: 'https://custom-auth.example.com/' },
        baseUrl: 'https://eko.hs.vc',
        hosts: ['tmt.my.to'],
      }),
      'https://custom-auth.example.com'
    );
  });

  it('prefixes /baglan OAuth links with active main origin only when served on TMT host', () => {
    assert.equal(
      resolveAuthOriginForRequest({
        reqHostname: 'tmt.my.to',
        env: {},
        baseUrl: 'https://eko.hs.vc',
        hosts: ['tmt.my.to'],
      }),
      'https://eko.hs.vc'
    );
    assert.equal(
      resolveAuthOriginForRequest({
        reqHostname: 'eko.hs.vc',
        env: {},
        baseUrl: 'https://eko.hs.vc',
        hosts: ['tmt.my.to'],
      }),
      ''
    );
  });

  it('tmtSite.js no longer hardcodes suspended ekoyildiz.duckdns.org as LOGIN_ORIGIN', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'tmtSite.js'), 'utf8');
    assert.ok(src.includes("require('../services/tmtLoginOrigin')"));
    assert.ok(!src.includes("'https://ekoyildiz.duckdns.org'"));
    assert.ok(!src.includes('"https://ekoyildiz.duckdns.org"'));
  });
});
