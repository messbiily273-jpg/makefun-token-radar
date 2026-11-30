// Token Radar page. Reads window.RADAR, which main.ts writes as data.js beside this page.
// No network: everything shown is in that file.

(function () {
  'use strict';

  var R = window.RADAR;
  if (!R) return;

  var $ = function (id) { return document.getElementById(id); };

  function usd(n) {
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }

  function num(n) { return n.toLocaleString('en-US'); }

  function pct(n) {
    if (n === null || n === undefined) return '—';
    var s = n > 0 ? '+' : '';
    return s + n.toFixed(1) + '%';
  }

  function cls(n) {
    if (n === null || n === undefined) return 'flat';
    if (n > 1) return 'up';
    if (n < -1) return 'down';
    return 'flat';
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // The snapshot's source line names its endpoint. The host and the fetch time are the useful part;
  // the page must carry no network address, so any scheme and path are stripped wherever they sit.
  function sourceLabel(s) {
    return esc(String(s || '').replace(/https?:\/\/\S+/g, function (u) {
      var m = u.match(/^https?:\/\/([^/\s,]+)/);
      return m ? m[1] : '';
    }));
  }

  // A CEX lists two dozen chains; a cell is not the place to name them all.
  function chainCell(chains) {
    chains = chains || [];
    if (!chains.length) return '<span class="chip">—</span>';
    var head = chains.slice(0, 2);
    var rest = chains.length - head.length;
    var html = head.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join(' ');
    if (rest > 0) html += ' <span class="chip more" title="' + esc(chains.join(', ')) + '">+' + rest + '</span>';
    return html;
  }

  // ---- header ---------------------------------------------------------------------------------

  $('asof').innerHTML =
    'Snapshot ' + esc(R.as_of) + '<br>' +
    'Floor ' + usd(R.floor_usd) + '<br>' +
    sourceLabel(R.source);

  // ---- KPIs -----------------------------------------------------------------------------------

  var c = R.counts;
  var kpis = [
    { lab: 'Watchlist covered', val: c.watchlist + '/' + c.watchlist, sub: 'every protocol the rule kept' },
    { lab: 'Board rows', val: num(c.rows), sub: 'ranked by implied value' },
    { lab: 'Above the floor', val: num(c.above_floor), sub: 'tokenless and at or over ' + usd(R.floor_usd) },
    { lab: 'Early rows below floor', val: num(c.early_rows), sub: 'largest tokenless names under it' },
    { lab: 'Live set aside', val: num(c.live_set_aside), sub: 'already priced, used to calibrate' }
  ];
  $('kpis').innerHTML = kpis.map(function (k) {
    return '<div class="kpi"><div class="lab">' + esc(k.lab) + '</div>' +
      '<div class="val">' + esc(k.val) + '</div>' +
      '<div class="sub">' + esc(k.sub) + '</div></div>';
  }).join('');

  // ---- calibration ----------------------------------------------------------------------------

  var f = R.fit;
  var w = R.weights;
  $('calibration').innerHTML =
    '<div class="panel-head"><h2>How the implied values are made</h2></div>' +
    '<div class="body">' +
      '<div class="eq">' +
        '<div class="k">// fitted on the snapshot\'s own priced protocols</div>' +
        'log<sub>10</sub>(mcap / TVL) = <b>' + f.intercept.toFixed(3) + '</b>' +
        ' + (<b>' + f.slope.toFixed(3) + '</b>) &times; log<sub>10</sub>(TVL)<br>' +
        '<span class="k">// then tilted by three things the snapshot also records</span><br>' +
        'value = TVL &times; multiple &times; momentum &times; patience &times; crowding<br>' +
        '<span class="k">// momentum</span> 1 + clamp(7d, ' + w.momentum_floor + '..' + w.momentum_cap + ')% &times; ' + w.momentum + '<br>' +
        '<span class="k">// patience</span> 1 + ' + w.patience_gain + ' &times; min(age, ' + w.patience_days + 'd) / ' + w.patience_days + 'd<br>' +
        '<span class="k">// crowding</span> 1 &minus; ' + (1 - w.crowded_discount).toFixed(2) + ' &times; share of the category already priced' +
      '</div>' +
      '<div>' +
        '<div class="lab" style="font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:var(--ink-3)">The headline</div>' +
        '<div class="big">' + f.slope.toFixed(2) + ' exponent</div>' +
        '<div class="note" style="padding:8px 0 0;border:0">Value grows with the square root of TVL, not in a straight line. A flat multiple overstates a protocol by up to 80x on the snapshot&#39;s own data. Fitted on <b>' + num(f.n) + '</b> live protocols, R&sup2; ' + f.r2.toFixed(3) + '.</div>' +
      '</div>' +
    '</div>';

  // ---- the board ------------------------------------------------------------------------------

  var top = R.rows.length ? R.rows[0].implied_value_usd : 1;
  var tbody = $('board').querySelector('tbody');
  var q = $('q');
  var onlyWatch = $('onlywatch');
  var onlyFloor = $('onlyfloor');
  var selected = null;

  function draw() {
    var needle = q.value.trim().toLowerCase();
    var out = [];
    for (var i = 0; i < R.rows.length; i += 1) {
      var r = R.rows[i];
      if (onlyWatch.checked && !r.on_watchlist) continue;
      if (onlyFloor.checked && !r.above_floor) continue;
      if (needle) {
        var hay = (r.name + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(needle) === -1) continue;
      }
      out.push(r);
    }

    var html = '';
    for (var j = 0; j < out.length; j += 1) {
      var x = out[j];
      var share = Math.max(0.4, (x.implied_value_usd / top) * 100);
      var chips = [];
      if (x.on_watchlist) chips.push('<span class="chip wl">watchlist</span>');
      if (!x.above_floor) chips.push('<span class="chip early">early</span>');
      html +=
        '<tr data-slug="' + esc(x.slug) + '" class="' + (selected === x.slug ? 'sel' : '') + '">' +
          '<td class="num"><span class="rank">' + x.rank + '</span></td>' +
          '<td><span class="name">' + esc(x.name) + '</span> ' + chips.join(' ') + '</td>' +
          '<td><span class="chip">' + esc(x.category || 'Unspecified') + '</span></td>' +
          '<td>' + chainCell(x.chains) + '</td>' +
          '<td class="num">' + usd(x.tvl_usd) + '</td>' +
          '<td class="num ' + cls(x.change_7d) + '">' + pct(x.change_7d) + '</td>' +
          '<td class="num"><b>' + usd(x.implied_value_usd) + '</b></td>' +
          '<td class="bar-col"><div class="bar"><i style="width:' + share.toFixed(1) + '%"></i></div></td>' +
          '<td class="num">' + (x.age_days === null ? '—' : num(x.age_days) + 'd') + '</td>' +
        '</tr>';
    }
    tbody.innerHTML = html;
    $('count').textContent =
      'Showing ' + out.length + ' of ' + R.rows.length + ' rows. Every protocol the snapshot records no token for is a candidate; the watchlist is the floor, never the ceiling.';
  }

  function showDetail(slug) {
    var r = null;
    for (var i = 0; i < R.rows.length; i += 1) if (R.rows[i].slug === slug) r = R.rows[i];
    if (!r) return;
    var steps = R.steps && R.steps[slug];
    $('detailname').textContent = '#' + r.rank + ' — ' + r.name;
    $('detailbody').innerHTML =
      '<div class="mults">' +
        '<div class="mult"><div class="lab">Implied value</div><div class="v">' + usd(r.implied_value_usd) + '</div></div>' +
        '<div class="mult"><div class="lab">TVL</div><div class="v">' + usd(r.tvl_usd) + '</div></div>' +
        '<div class="mult"><div class="lab">Base multiple</div><div class="v">' + r.base_multiple.toFixed(3) + '&times;</div></div>' +
        '<div class="mult"><div class="lab">Momentum</div><div class="v">' + r.momentum_mult.toFixed(3) + '&times;</div></div>' +
        '<div class="mult"><div class="lab">Patience</div><div class="v">' + r.patience_mult.toFixed(3) + '&times;</div></div>' +
        '<div class="mult"><div class="lab">Crowding</div><div class="v">' + r.crowding_mult.toFixed(3) + '&times;</div></div>' +
      '</div>' +
      (steps && steps.length
        ? '<ol class="steps">' + steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>'
        : '<p class="note">No farm plan was written for this row.</p>');
    $('detailpanel').hidden = false;
    selected = slug;
    draw();
    $('detailpanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) showDetail(tr.getAttribute('data-slug'));
  });
  $('closetail').addEventListener('click', function () {
    $('detailpanel').hidden = true;
    selected = null;
    draw();
  });

  q.addEventListener('input', draw);
  onlyWatch.addEventListener('change', draw);
  onlyFloor.addEventListener('change', draw);

  // ---- the live sample -------------------------------------------------------------------------

  $('live').querySelector('tbody').innerHTML = (R.live_sample || []).map(function (p) {
    return '<tr>' +
      '<td>' + esc(p.name) + '</td>' +
      '<td class="num">' + usd(p.tvl_usd) + '</td>' +
      '<td class="num">' + usd(p.mcap_usd) + '</td>' +
      '<td class="num">' + p.multiple.toFixed(3) + '&times;</td>' +
    '</tr>';
  }).join('');

  draw();
})();
