/* Shared fetch helper for the voucher API. Errors carry the server message and HTTP status. */
(function () {
  'use strict';

  // Pages hosted elsewhere (Live Server, later Squarespace) set window.SOSPIRI_API_BASE to the voucher server URL.
  // Pages served by the voucher server itself leave it empty and use relative URLs.
  var base = String(window.SOSPIRI_API_BASE || '').replace(/\/$/, '');
  if (base === window.location.origin) base = '';

  function request(method, path, body) {
    var url = base + path;
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).catch(function () {
      var err = new Error('Cannot reach the voucher server at ' + (base || window.location.origin) +
        '. Make sure "npm start" is running in the server folder.');
      err.status = 0;
      throw err;
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var msg = data.error;
          if (!msg && (res.status === 404 || res.status === 405)) {
            msg = 'The request did not reach the voucher server (' + res.status + ' from ' + url + '). Check SOSPIRI_API_BASE on this page.';
          }
          var err = new Error(msg || 'Request failed (' + res.status + ').');
          err.status = res.status;
          if (data.code) err.code = data.code;
          throw err;
        }
        return data;
      });
    });
  }

  window.SospiriApi = {
    get: function (url) { return request('GET', url); },
    post: function (url, body) { return request('POST', url, body || {}); },
    put: function (url, body) { return request('PUT', url, body || {}); },
    patch: function (url, body) { return request('PATCH', url, body || {}); },
    del: function (url) { return request('DELETE', url); }
  };
})();
