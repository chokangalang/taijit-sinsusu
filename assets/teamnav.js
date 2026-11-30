// teamnav.js — C591（U316 第 5／7 支；M077 Q4／Q5、§四 工項 ④）：每頁上方連結「待處理（N）」＋清單頁
// 規格＝協作規畫/M077_待裁回報上站定案_20261119.md：團隊模式才出、N＝未結張數；無鑰匙者看不到連結。
// ・無鑰匙（localStorage 沒有 `tjss_team_token`）＝立刻返回：零連結、零清單請求、零 `/api/team` 請求。
// ・entry.html：等 entry.js 的 `teamBoot()` 判完再由它呼 `window.tjssTeamNav(on)`（不重打 `/api/team`）；
//   本檔 `<script>` 帶 `data-wait="entry"` 即走這條。其他頁自己打一次 `/api/team`（Functions；不讀 D1）。
// ・清單資料不在（404，或線上 fallback 回 200 `text/html` 首頁）＝不插連結（不看狀態碼、看型與能否解析）。
// ・N＝0 照顯示「待處理（0）」（C591 操作者裁）。不指派、不設期限、不催。
// ・資料形狀只在 `listUrl`／`listOf` 兩處（第 4 支產；C591 計畫 §二.3）。
(function () {
  'use strict';
  var KEY = 'tjss_team_token';                  // ＝entry.js TEAM_KEY
  var LABEL = '待處理';
  var me = document.currentScript;
  var waitEntry = !!(me && me.getAttribute('data-wait') === 'entry');
  var done = false;

  function token() {
    try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }
  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r || !r.ok) return null;
      var ct = String((r.headers && r.headers.get && r.headers.get('content-type')) || '');
      if (!/json/i.test(ct)) return null;
      return r.json().then(function (j) { return (j && typeof j === 'object') ? j : null; },
                           function () { return null; });
    }, function () { return null; });
  }
  // 資料合約＝C590 計畫（操作者 2026-11-29 准）§三：`data/reports/index.json`＝
  //   `{v, live: {mech, trans}, n, n_mech, n_trans, pages: [{page, mech, trans, oneclick}]}`；兩類皆關＝檔不出。
  //   下列函式是唯一依賴形狀之處。
  var DATA_V = 'tjss-report-cards-v1';
  function listUrl() { return 'data/reports/index.json'; }
  function cnt(x) { var v = parseInt(x, 10); return (v > 0) ? v : 0; }
  // → {total, live: {mech, trans}, pages: [{page, mech, trans, n}]}；形狀不合＝null
  function listOf(j) {
    if (!j || j.v !== DATA_V || !Array.isArray(j.pages) || !j.live || typeof j.live !== 'object') return null;
    var pages = [];
    for (var i = 0; i < j.pages.length; i++) {
      var p = j.pages[i] || {};
      if (!/^p\d{4}$/.test(String(p.page || ''))) return null;
      var mech = cnt(p.mech), trans = cnt(p.trans);
      pages.push({ page: String(p.page), mech: mech, trans: trans, n: mech + trans });
    }
    pages.sort(function (a, b) { return a.page < b.page ? -1 : a.page > b.page ? 1 : 0; });
    var total = 0;
    for (var k = 0; k < pages.length; k++) total += pages[k].n;
    // N＝逐頁合計（M077 ④「清單逐頁張數合計＝N」）；資料自帶 `n` 與它不合＝不信這份（不出連結）
    if (j.n != null && cnt(j.n) !== total) return null;
    return { total: total, live: { mech: j.live.mech === true, trans: j.live.trans === true }, pages: pages };
  }
  // 「點列跳到該頁」＝該頁第一張未結卡的條目（清單檔不帶條目號＝點下去才讀該頁檔；讀不到＝退該頁第一條）
  function firstEntry(page) {
    return getJson('data/reports/' + page + '.json').then(function (j) {
      var cs = (j && j.v === DATA_V && Array.isArray(j.cards)) ? j.cards : [];
      for (var i = 0; i < cs.length; i++) {
        var e = String((cs[i] && cs[i].entry) || '');
        if (/^p\d{4}-[\w-]+$/.test(e)) return e;
      }
      return page + '-1-01';
    });
  }
  function entryOf(p) { return p.page + '-1-01'; }

  function paintLink(L) {
    var nav = document.querySelector('header.top nav');
    if (!nav || nav.querySelector('.pendlink')) return;
    var a = document.createElement('a');
    a.href = 'pending.html';
    a.className = 'pendlink';
    a.textContent = LABEL + '（' + L.total + '）';
    nav.appendChild(a);
  }
  function paintList(L) {                        // 清單頁才有 #pendlist
    var box = document.getElementById('pendlist');
    if (!box) return;
    var rows = L.pages.filter(function (p) { return p.n > 0; });
    var h = '<p>' + (rows.length ? ('共 ' + L.total + ' 張未結，分在 ' + rows.length + ' 頁。點一列跳到該頁。')
                                  : '目前沒有未結的回報卡。') + '</p>';
    if (rows.length) {
      h += '<table class="pendtab"><thead><tr><th>頁</th><th>機械類</th><th>翻譯類</th><th>合計</th></tr></thead><tbody>';
      for (var i = 0; i < rows.length; i++) {
        var p = rows[i], href = 'entry.html?id=' + encodeURIComponent(entryOf(p));
        h += '<tr data-page="' + p.page + '"><td><a href="' + href + '">' + p.page + '</a></td><td>' + p.mech
           + '</td><td>' + p.trans + '</td><td>' + p.n + '</td></tr>';
      }
      h += '</tbody></table>';
    }
    box.innerHTML = h;
    var trs = box.querySelectorAll('tr[data-page]');
    for (var t = 0; t < trs.length; t++) {
      trs[t].addEventListener('click', function (ev) {     // 點列（含頁號連結）＝跳該頁第一張未結卡的條目
        if (ev.preventDefault) ev.preventDefault();
        var tr = this;
        if (tr.getAttribute('data-busy')) return;
        tr.setAttribute('data-busy', '1');
        firstEntry(tr.getAttribute('data-page')).then(function (e) {
          location.href = 'entry.html?id=' + encodeURIComponent(e);
        });
      });
    }
  }
  function run(on) {
    if (done || !on) return Promise.resolve(null);
    done = true;
    return getJson(listUrl()).then(function (j) {
      var L = listOf(j);
      if (!L) {                                   // 清單頁＋團隊模式＋資料不在＝寫明（其他頁零記號）
        var box = document.getElementById('pendlist');
        if (box) box.textContent = '目前沒有清單資料（回報卡尚未上線）。';
        return null;
      }
      paintLink(L);
      paintList(L);
      return L;
    });
  }
  function teamOk(tok) {
    return fetch('/api/team?token=' + encodeURIComponent(tok), { cache: 'no-store' }).then(function (r) {
      if (!r || !r.ok) return false;
      return r.json().then(function (j) { return !!(j && j.ok && j.name); }, function () { return false; });
    }, function () { return false; });
  }
  window.tjssTeamNav = function (on) { return run(!!on); };
  window.tjssTeamNavPure = { listOf: listOf, entryOf: entryOf, firstEntry: firstEntry };   // 測試用
  if (waitEntry) return;
  function boot() {
    var tok = token();
    if (!tok) return null;                        // 無鑰匙＝零連結、零請求
    return teamOk(tok).then(function (ok) { return ok ? run(true) : null; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
