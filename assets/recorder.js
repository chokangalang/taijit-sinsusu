// recorder.js — C738：團隊錄音（詞目發音＋例句朗讀）。規格＝操作者 2026-12-18 裁定六條、2026-12-25 准之計畫。
// ・詞條頁：`entry.js` 畫好頁面後呼 `tjssRecorder.mount({root, entry, team})`；一般讀者只看得到上線版的播放鈕（C745／U457）。
// ・待處理頁（pending.html）：有 `#reclist` 才動；審核者才看得到清單。
// ・後台沒設好（503）、鑰匙無效、連不上＝不顯示任何錄音鈕，詞條頁其他功能不受影響。
// ・錄音只在瀏覽器裡處理：錄 → 剪空白 → 試聽 → 按「送出」才上傳（WAV、單聲道、16 kHz）。
// ・鑰匙只走標頭、不進網址 ⇒ 音檔以 fetch 取回再播，不把網址直接交給 <audio>。
(function (root) {
  'use strict';

  // 開放給一般讀者之開關；`functions/api/recording.js` 有同名常數，兩邊必須同值（`test_recorder.py` 驗）。
  var REC_PUBLIC = true;
  var API = '/api/recording';
  var KEY = 'tjss_team_token';                  // ＝entry.js TEAM_KEY
  var SR = 16000;
  var MAX_SEC = 60;
  var MIN_SEC = 0.2;

  // 剪空白參數（秒／分貝）。
  var TRIM = {
    frame: 0.01,       // 每 10 毫秒算一次音量
    above: 10,         // 比底噪大這麼多才算有聲
    aboveMin: 6,       // 底噪很高時至少要大這麼多
    belowPeak: 25,     // 但不必高過「最大音量減這麼多」
    floor: -55,        // 再安靜的環境，低於此值也不算有聲
    silent: -50,       // 整段最大音量不到此值＝沒有聲音
    blip: 0.03,        // 短於此、且離其他聲音超過 blipGap 的＝雜響，不算
    blipGap: 0.2,
    pad: 0.2,          // 頭尾各留
    gapMax: 0.3,       // 句中停頓超過此值才縮
    gapKeep: 0.15,     // 縮成
    fade: 0.005        // 接點淡入淡出（只做在無聲處）
  };

  // ══ 純函式（無 DOM）══════════════════════════════════════════════════════════
  // → {pcm, kept: [[起, 迄)…], from: 原秒數, to: 剪後秒數}；整段沒有聲音＝null
  function trimSilence(pcm, sr, opt) {
    var o = opt || TRIM, F = Math.round(o.frame * sr), nf = Math.floor(pcm.length / F), db = [], i, k;
    if (nf < 3) return null;
    for (i = 0; i < nf; i++) {
      var e = 0;
      for (k = i * F; k < (i + 1) * F; k++) e += pcm[k] * pcm[k];
      db.push(10 * Math.log10(e / F + 1e-12));
    }
    var sorted = db.slice().sort(function (a, b) { return a - b; });
    var noise = sorted[Math.floor(nf * 0.1)], peak = sorted[Math.max(0, nf - 1 - Math.floor(nf * 0.01))];
    if (peak < o.silent) return null;
    var thr = Math.max(o.floor, noise + o.aboveMin, Math.min(noise + o.above, peak - o.belowPeak));
    if (thr >= peak) thr = peak - o.aboveMin;            // 從頭到尾都是聲音（沒有可當底噪的一段）
    var runs = [];
    for (i = 0; i < nf; i++) {
      if (db[i] <= thr) continue;
      if (runs.length && runs[runs.length - 1][1] === i) runs[runs.length - 1][1] = i + 1;
      else runs.push([i, i + 1]);
    }
    runs = runs.filter(function (r, j) {
      if ((r[1] - r[0]) * o.frame >= o.blip - 1e-9) return true;
      var near = (j > 0 && (r[0] - runs[j - 1][1]) * o.frame <= o.blipGap)
              || (j < runs.length - 1 && (runs[j + 1][0] - r[1]) * o.frame <= o.blipGap);
      return near;
    });
    if (!runs.length) return null;
    var pad = Math.round(o.pad * sr), half = Math.round(o.gapKeep / 2 * sr), kept = [];
    var end = function (r) { return r[1] === nf ? pcm.length : r[1] * F; };
    var a = Math.max(0, runs[0][0] * F - pad);
    for (i = 1; i < runs.length; i++) {
      var g0 = end(runs[i - 1]), g1 = runs[i][0] * F;
      if (g1 - g0 > o.gapMax * sr) { kept.push([a, g0 + half]); a = g1 - half; }
    }
    kept.push([a, Math.min(pcm.length, end(runs[runs.length - 1]) + pad)]);
    var total = kept.reduce(function (s, r) { return s + r[1] - r[0]; }, 0), out = new Float32Array(total), p = 0;
    var fd = Math.round(o.fade * sr);
    for (i = 0; i < kept.length; i++) {
      out.set(pcm.subarray(kept[i][0], kept[i][1]), p);
      if (i > 0) for (k = 0; k < fd; k++) out[p + k] *= k / fd;
      p += kept[i][1] - kept[i][0];
      if (i < kept.length - 1) for (k = 0; k < fd; k++) out[p - 1 - k] *= k / fd;
    }
    return { pcm: out, kept: kept, from: pcm.length / sr, to: total / sr };
  }

  function encodeWav(pcm, sr) {
    var N = pcm.length * 2, b = new ArrayBuffer(44 + N), v = new DataView(b);
    var tag = function (o, s) { for (var i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    tag(0, 'RIFF'); v.setUint32(4, 36 + N, true); tag(8, 'WAVE'); tag(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
    v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data');
    v.setUint32(40, N, true);
    for (var i = 0; i < pcm.length; i++) {
      var x = Math.max(-1, Math.min(1, pcm[i]));
      v.setInt16(44 + i * 2, Math.round(x * 32767), true);
    }
    return b;
  }

  // 比對用原文：漢字＋原書假名＋聲調。**不用白話字**——轉寫規則日後一改，全部錄音會一起變「待確認」。
  function headSnap(e) {
    var h = (e && e.head) || {};
    return (h.kanji || '') + '〔' + (h.kana || []).map(function (t) {
      return t.k + (t.tn || '') + (t.asp ? '’' : '') + (t.sep || '');
    }).join('') + '〕';
  }
  // 例句裡的「ー」代表詞目 ⇒ 詞目改讀音，這句的錄音也要重新確認，故把詞目一併記入。
  function exSnap(e, x) {
    var s = (x.tw || []).map(function (u) {
      return (u.u || '') + (u.r ? '〔' + (u.r.k || '') + (u.r.tn || '') + '〕' : '');
    }).join('');
    var usesHead = (x.tw || []).some(function (u) { return /^[ー—―]+$/.test(u.u || ''); });
    return s + (usesHead ? '｜' + headSnap(e) : '');
  }
  // 條目 → [{slot, snap, si, xi}…]（詞目在前）
  function slotsOf(e) {
    var out = [{ slot: 'head', snap: headSnap(e), si: -1, xi: -1 }];
    ((e && e.senses) || []).forEach(function (s, si) {
      (s.examples || []).forEach(function (x, xi) {
        out.push({ slot: 's' + si + '.e' + xi, snap: exSnap(e, x), si: si, xi: xi });
      });
    });
    return out;
  }
  function slotLabel(slot) {
    var m = /^s(\d+)\.e(\d+)$/.exec(slot);
    return m ? '義 ' + (+m[1] + 1) + ' 例 ' + (+m[2] + 1) : '詞目';
  }
  function snapWords(snap) { return String(snap || '').split('｜')[0].replace(/〔[^〕]*〕/g, ''); }
  function fmtWhen(s) {                          // 資料庫存的是世界標準時間
    var d = new Date(String(s || '').replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtSec(ms) { return (Math.round(ms / 100) / 10).toFixed(1) + ' 秒'; }

  var ST_NAME = { pending: '待審', live: '上線版', replaced: '被換掉', rejected: '退回', withdrawn: '自刪' };
  var ST_ORDER = ['pending', 'live', 'replaced', 'rejected', 'withdrawn'];
  var ACTS = {                                   // 狀態 → 審核者可按的鈕（自刪＝錄音者自己的決定，只能聽）
    pending: [['approve', '通過'], ['reject', '退回']],
    live: [['takedown', '下架']],
    replaced: [['restore', '恢復']],
    rejected: [['approve', '改為通過']]
  };
  var ERR = {
    unauthorized: '團隊鑰匙失效，請重新登入。', 'not-reviewer': '只有審核者可以做這個動作。',
    stale: '這份錄音剛被別人處理過，已重新載入。', 'not-found': '找不到這份錄音。',
    'too-large': '錄音太長，請縮短後重錄。', 'bad-wav': '錄音格式不對，請重錄。',
    'no-binding': '錄音後台還沒設好。', 'no-table': '錄音後台還沒設好。'
  };
  function errText(j) { return ERR[j && j.err] || '網路或伺服器問題，請稍後再試。'; }
  function micErr(e) {
    var n = String((e && e.name) || '');
    if (n === 'NotAllowedError' || n === 'SecurityError') return '瀏覽器沒有允許使用麥克風。請在網址列旁的權限設定裡允許，再試一次。';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return '找不到麥克風。請接上後再試一次。';
    if (n === 'NotReadableError') return '麥克風正被其他程式使用。';
    return '沒辦法開始錄音，請換用新版的 Chrome 或 Safari。';
  }

  // ══ 連線 ═════════════════════════════════════════════════════════════════════
  var token = '';
  function call(q, init) {                       // → {st, j}；連不上＝{st: 0, j: null}
    var o = init || {};
    o.headers = Object.assign({}, o.headers || {}, token ? { Authorization: 'Bearer ' + token } : {});
    o.cache = 'no-store';
    return fetch(API + q, o).then(function (r) {
      return r.json().then(function (j) { return { st: r.status, j: j }; }, function () { return { st: r.status, j: null }; });
    }, function () { return { st: 0, j: null }; });
  }
  function patch(body) {
    return call('', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  // ══ 播放（全頁共用一個播放器）════════════════════════════════════════════════
  var player = null, urls = {}, playing = '', onStop = null, real = false;   // real＝正在播的是錄音本身，不是起頭那段無聲
  function stopPlay() {
    if (player) { try { player.pause(); } catch (e) { /* 尚未載入 */ } }
    var f = onStop;
    playing = ''; onStop = null;
    if (f) f();
  }
  // src＝() → Promise<網址>；done(訊息)＝播完或失敗時呼（訊息空＝正常）
  function playToggle(id, src, done) {
    if (playing === id) { stopPlay(); return; }
    stopPlay();
    if (!player) {
      player = new Audio();
      player.addEventListener('ended', function () { if (real) stopPlay(); });
    }
    playing = id;
    real = false;
    onStop = function () { done(''); };
    if (!urls[id]) {                             // iPhone：要在點按當下就先播一次，等檔案抓回來才不會被擋
      player.src = URL.createObjectURL(new Blob([encodeWav(new Float32Array(160), SR)], { type: 'audio/wav' }));
      player.muted = true;
      var p0 = player.play();
      if (p0 && p0.catch) p0.catch(function () {});
    }
    src().then(function (u) {
      if (playing !== id) return;
      player.muted = false;
      real = true;
      player.src = u;
      return player.play();
    }).catch(function (e) {
      if (playing !== id || (e && e.name === 'AbortError')) return;
      playing = ''; onStop = null;
      done((e && e.recMsg) || '沒辦法播放這份錄音。');
    });
  }
  function audioUrl(id) {
    if (urls[id]) return Promise.resolve(urls[id]);
    return fetch(API + '?audio=' + id, { headers: token ? { Authorization: 'Bearer ' + token } : {}, cache: token ? 'no-store' : 'default' })
      .then(function (r) {
        if (!r.ok) { var e = new Error('audio'); e.recMsg = r.status === 404 ? ERR['not-found'] : errText(null); throw e; }
        return r.blob();
      }).then(function (b) { return (urls[id] = URL.createObjectURL(b)); });
  }

  // ══ 小工具 ═══════════════════════════════════════════════════════════════════
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function btn(label, cls, fn) {
    var b = el('button', 'recbtn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.addEventListener('click', function (ev) { ev.stopPropagation(); fn(b); });
    return b;
  }
  function playBtn(id, label, src, say) {
    var b = btn('▶ ' + label, 'play', function () {
      playToggle(id, src || function () { return audioUrl(id); }, function (msg) {
        b.textContent = '▶ ' + label;
        if (msg && say) say(msg);
      });
      if (playing === id) b.textContent = '■ 停止';
    });
    return b;
  }

  // ══ 錄音 ═════════════════════════════════════════════════════════════════════
  // take＝{slot, phase: 'ask'｜'rec'｜'work'｜'ready'｜'send', …}；一次只有一段（麥克風只有一支）
  var S = null;                                  // {root, entry, slots, items, me, reviewer, open: {}, msg: {}, ask: {}, take}
  function newId() {
    var a = crypto.getRandomValues(new Uint8Array(16)), s = '';
    for (var i = 0; i < 16; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16);
    return s;
  }
  function dropTake() {
    var t = S && S.take;
    if (!t) return;
    clearInterval(t.timer);
    if (t.stream) t.stream.getTracks().forEach(function (k) { k.stop(); });
    if (playing === t.id) stopPlay();
    if (t.id && urls[t.id]) { URL.revokeObjectURL(urls[t.id]); delete urls[t.id]; }
    S.take = null;
  }
  function fail(slot, msg) { dropTake(); S.msg[slot] = msg; paint(slot); }

  function startRec(slot) {
    var md = root.navigator && root.navigator.mediaDevices;
    stopPlay();
    dropTake();
    S.msg[slot] = '';
    if (!md || !md.getUserMedia || typeof MediaRecorder === 'undefined') { fail(slot, micErr(null)); return; }
    var t = S.take = { slot: slot, phase: 'ask', id: newId() };
    paintAll();
    // 降噪、回音消除、自動音量都關：這三項會把輕的字尾吃掉
    md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
      if (S.take !== t) { stream.getTracks().forEach(function (k) { k.stop(); }); return; }
      t.stream = stream;
      var chunks = [], mr = t.mr = new MediaRecorder(stream);
      mr.addEventListener('dataavailable', function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); });
      mr.addEventListener('stop', function () {
        stream.getTracks().forEach(function (k) { k.stop(); });
        if (S.take === t) finishRec(t, new Blob(chunks, { type: mr.mimeType || '' }));
      });
      mr.start();
      t.phase = 'rec';
      t.t0 = Date.now();
      t.timer = setInterval(function () {
        var s = (Date.now() - t.t0) / 1000;
        if (t.clock) t.clock.textContent = clockText(s);
        if (s >= MAX_SEC) stopRec(t);
      }, 200);
      paint(slot);
    }).catch(function (e) { if (S.take === t) { fail(slot, micErr(e)); paintAll(); } });
  }
  function clockText(s) {
    var x = Math.min(MAX_SEC, Math.floor(s)), p = function (n) { return Math.floor(n / 60) + ':' + (n % 60 < 10 ? '0' : '') + (n % 60); };
    return '● 錄音中 ' + p(x) + ' / ' + p(MAX_SEC);
  }
  function stopRec(t) {
    if (t.phase !== 'rec') return;
    clearInterval(t.timer);
    t.phase = 'work';
    t.mr.stop();
    paint(t.slot);
  }
  function decode(blob) {                        // 各家格式不同 → 一律解成 16 kHz 單聲道
    var C = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    return blob.arrayBuffer().then(function (ab) {
      return new Promise(function (ok, no) {
        var p = new C(1, 1, SR).decodeAudioData(ab, ok, no);
        if (p && p.then) p.then(ok, no);
      });
    }).then(function (buf) {
      var n = buf.numberOfChannels, out = new Float32Array(buf.length);
      for (var c = 0; c < n; c++) {
        var d = buf.getChannelData(c);
        for (var i = 0; i < out.length; i++) out[i] += d[i] / n;
      }
      return out;
    });
  }
  function finishRec(t, blob) {
    decode(blob).then(function (pcm) {
      if (S.take !== t) return;
      var r = trimSilence(pcm.length > MAX_SEC * SR ? pcm.subarray(0, MAX_SEC * SR) : pcm, SR);
      if (!r) { fail(t.slot, '沒有錄到聲音。請檢查麥克風後重錄。'); paintAll(); return; }
      if (r.to < MIN_SEC) { fail(t.slot, '錄音太短，請重錄。'); paintAll(); return; }
      t.wav = new Blob([encodeWav(r.pcm, SR)], { type: 'audio/wav' });
      t.from = r.from; t.to = r.to;
      t.phase = 'ready';
      urls[t.id] = URL.createObjectURL(t.wav);
      paint(t.slot);
    }).catch(function () { if (S.take === t) { fail(t.slot, '這段錄音讀不出來，請重錄。'); paintAll(); } });
  }
  function sendTake(t) {
    var info = S.slots.filter(function (x) { return x.slot === t.slot; })[0];
    t.phase = 'send';
    S.msg[t.slot] = '';
    stopPlay();
    paint(t.slot);
    var f = new FormData();
    f.append('id', t.id);
    f.append('eid', S.entry.id);
    f.append('slot', t.slot);
    f.append('text_snap', info.snap);
    f.append('audio', t.wav, 'a.wav');
    call('', { method: 'POST', body: f }).then(function (r) {
      if (S.take !== t) return;
      if (!(r.j && r.j.ok)) {                    // 錄音留在畫面上，可以再按一次送出（同一編號，不會變兩份）
        t.phase = 'ready';
        S.msg[t.slot] = '沒有送出去。' + errText(r.j);
        paint(t.slot);
        return;
      }
      S.take = null;                             // 網址留著：剛送出的這份馬上可以聽
      S.msg[t.slot] = '已送出，待審。';
      load();
    });
  }

  // ══ 詞條頁 ═══════════════════════════════════════════════════════════════════
  function load() {
    return call('?eid=' + encodeURIComponent(S.entry.id)).then(function (r) {
      if (!(r.j && r.j.ok)) { if (S.items) paintAll(); return; }     // 第一次就拿不到＝不顯示任何錄音鈕
      S.items = r.j.items || [];
      S.me = r.j.me || '';
      S.reviewer = r.j.reviewer === true;
      paintAll();
    });
  }
  function review(body, slot, say) {
    stopPlay();
    return patch(body).then(function (r) {
      say(r.j && r.j.ok ? '' : errText(r.j));
      return r;
    });
  }
  function recRow(it, snap, opt) {               // 審核者看的一列（詞條頁與審核清單共用）
    var row = el('div', 'recrow'), stale = snap != null && it.text_snap !== snap;
    var gone = opt.gone;
    if (opt.lead) row.appendChild(opt.lead);
    row.appendChild(el('span', 'recst st-' + it.status, ST_NAME[it.status] || it.status));
    row.appendChild(el('span', 'recwho', it.reporter));
    row.appendChild(el('span', 'recdur', fmtSec(it.dur_ms || 0)));
    row.appendChild(el('span', 'recwhen', fmtWhen(it.created)));
    row.appendChild(playBtn(it.id, '播放', null, opt.say));
    var act = function (a, label, extra) {
      row.appendChild(btn(label, a, function (b) {
        b.disabled = true;
        opt.act(Object.assign({ id: it.id, action: a }, extra || {}));
      }));
    };
    (ACTS[it.status] || []).forEach(function (x) { act(x[0], x[1]); });
    if (gone) row.appendChild(el('span', 'recwarn', '原句已不在'));
    else if (stale) {
      var w = el('span', 'recwarn', '待確認');
      w.title = '錄音當時的原文：' + it.text_snap + '\n現在的原文：' + snap;
      row.appendChild(w);
      if (it.status === 'live') act('confirm', '仍適用', { text_snap: snap });
    }
    if (it.reviewed_by) row.title = it.reviewed_by + (it.status === 'withdrawn' ? ' 自刪於 ' : ' 審於 ') + fmtWhen(it.reviewed_at);
    return row;
  }
  function hostOf(info) {                        // 錄音列排在哪個元素後面
    if (info.slot === 'head') return S.root.querySelector('.entryhead');
    return S.root.querySelector('[data-edit="senses[' + info.si + '].examples[' + info.xi + '].modern"]');
  }
  function paintAll() { S.slots.forEach(function (x) { paint(x.slot); }); }
  function paint(slot) {
    if (!S.items) return;
    var info = S.slots.filter(function (x) { return x.slot === slot; })[0], host = info && hostOf(info);
    if (!host) return;
    var old = S.root.querySelector('.recbar[data-rec="' + slot + '"]');
    if (old) old.remove();
    var bar = el('div', 'recbar');
    bar.setAttribute('data-rec', slot);
    var say = function (m) { S.msg[slot] = m; paint(slot); };
    var its = S.items.filter(function (x) { return x.slot === slot; }), t = S.take, mine = t && t.slot === slot;
    var live = its.filter(function (x) { return x.status === 'live'; })[0];
    if (live) {
      if (live.text_snap === info.snap || S.reviewer) bar.appendChild(playBtn(live.id, '播放', null, say));
      if (live.text_snap !== info.snap && S.me) bar.appendChild(el('span', 'recwarn', '錄音待確認（原文改過）'));
    }
    if (!mine && S.me) {
      var rb = btn('● 錄音', 'rec', function () { startRec(slot); });
      if (t) { rb.disabled = true; rb.title = '請先處理完另一段錄音'; }
      bar.appendChild(rb);
    }
    its.filter(function (x) { return x.status === 'pending' && x.reporter === S.me; }).forEach(function (x) {
      bar.appendChild(playBtn(x.id, '我的待審', null, say));
      ownDelete(bar, x, slot);
    });
    if (S.reviewer && its.length) {
      bar.appendChild(btn('全部錄音 ' + its.length + (S.open[slot] ? ' ▴' : ' ▾'), 'all', function () {
        S.open[slot] = !S.open[slot];
        paint(slot);
      }));
    }
    if (S.msg[slot]) bar.appendChild(el('span', 'recmsg', S.msg[slot]));
    if (mine) bar.appendChild(takePanel(t));
    if (S.reviewer && S.open[slot]) {
      var box = el('div', 'recall');
      ST_ORDER.forEach(function (st) {
        its.filter(function (x) { return x.status === st; }).forEach(function (x) {
          box.appendChild(recRow(x, info.snap, { say: say, act: function (body) {
            review(body, slot, function (m) { S.msg[slot] = m; }).then(load);
          } }));
        });
      });
      bar.appendChild(box);
    }
    if (bar.children.length) host.insertAdjacentElement('afterend', bar);   // 讀者頁面沒有錄音的地方不留空白
  }
  // C745（U458）：刪自己待審中的＝頁內兩段式，不用 `confirm()`（有些環境會靜默擋掉，按了沒反應）
  function ownDelete(bar, x, slot) {
    var ask = function (on) { S.ask[x.id] = on; paint(slot); };
    if (!S.ask[x.id]) { bar.appendChild(btn('刪除', 'del', function () { ask(true); })); return; }
    bar.appendChild(btn('確定刪除', 'del sure', function (b) {
      b.disabled = true;
      delete S.ask[x.id];
      review({ id: x.id, action: 'withdraw' }, slot, function (m) { S.msg[slot] = m || '已刪除。'; }).then(load);
    }));
    bar.appendChild(btn('不刪', '', function () { ask(false); }));
  }
  function takePanel(t) {
    var p = el('div', 'rectake'), cancel = function () { dropTake(); paintAll(); };
    if (t.phase === 'ask') p.appendChild(el('span', 'recmsg', '等候麥克風授權…'));
    if (t.phase === 'rec') {
      t.clock = el('span', 'recclock', clockText((Date.now() - t.t0) / 1000));
      p.appendChild(t.clock);
      p.appendChild(btn('■ 停止', 'stop', function () { stopRec(t); }));
    }
    if (t.phase === 'work') p.appendChild(el('span', 'recmsg', '處理中…'));
    if (t.phase === 'send') p.appendChild(el('span', 'recmsg', '送出中…'));
    if (t.phase === 'ready') {
      p.appendChild(el('span', 'recmsg', '錄了 ' + fmtSec(t.from * 1000) + '，剪成 ' + fmtSec(t.to * 1000)));
      p.appendChild(playBtn(t.id, '試聽'));
      p.appendChild(btn('送出', 'send', function () { sendTake(t); }));
      p.appendChild(btn('重錄', 'rec', function () { startRec(t.slot); }));
    }
    if (t.phase !== 'work' && t.phase !== 'send') p.appendChild(btn('取消', 'cancel', cancel));
    return p;
  }
  // 頁面重畫（送出修正後）會再呼一次：同一條目＝保留進行中的錄音，只重新掛上
  function mount(o) {
    if (!(o.team && o.team.on) && !REC_PUBLIC) return Promise.resolve();
    token = (o.team && o.team.token) || '';
    if (S && S.entry.id === o.entry.id) {
      S.root = o.root; S.entry = o.entry; S.slots = slotsOf(o.entry);
      paintAll();
      return Promise.resolve();
    }
    S = { root: o.root, entry: o.entry, slots: slotsOf(o.entry), items: null, me: '', reviewer: false, open: {}, msg: {}, ask: {}, take: null };
    return load();
  }

  // ══ 待處理頁：審核清單 ═══════════════════════════════════════════════════════
  var L = { status: 'pending', offset: 0, msg: '', n: 0 }, pages = {};
  function entryOf(eid) {                        // 條目現行內容（比對原文用）；讀不到＝null＝不標「待確認」
    var pg = eid.split('-')[0];
    if (!pages[pg]) {
      pages[pg] = fetch('data/entries/' + pg + '.json').then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return (j && j.entries) || null; }).catch(function () { return null; });
    }
    return pages[pg].then(function (es) { return (es && es[eid]) || null; });
  }
  function loadList(box) {
    return call('?list=' + L.status + '&offset=' + L.offset).then(function (r) {
      if (!(r.j && r.j.ok)) {
        if (box.children.length) { L.msg = errText(r.j); box.querySelector('.recmsg').textContent = L.msg; }
        return;                                  // 不是審核者、後台沒設好＝整塊不出現
      }
      L.n = r.j.n_pending;
      if (!r.j.items.length && L.offset > 0) { L.offset = Math.max(0, L.offset - 50); return loadList(box); }
      return Promise.all(r.j.items.map(function (it) { return entryOf(it.eid); })).then(function (es) { paintList(box, r.j, es); });
    });
  }
  function paintList(box, j, es) {
    box.textContent = '';
    box.appendChild(el('h2', '', '錄音審核'));
    var tabs = el('div', 'rectabs');
    ST_ORDER.forEach(function (st) {
      var b = btn(ST_NAME[st] + (st === 'pending' ? ' ' + L.n : ''), st === L.status ? 'on' : '', function () {
        L.status = st; L.offset = 0; L.msg = ''; stopPlay(); loadList(box);
      });
      tabs.appendChild(b);
    });
    box.appendChild(tabs);
    var msg = el('p', 'recmsg', L.msg), say = function (m) { msg.textContent = m; };
    box.appendChild(msg);
    if (!j.items.length) box.appendChild(el('p', '', '沒有' + ST_NAME[L.status] + '的錄音。'));
    j.items.forEach(function (it, i) {
      var e = es[i], info = e && slotsOf(e).filter(function (x) { return x.slot === it.slot; })[0];
      var lead = el('span', 'reclead'), a = el('a', '', it.eid);
      a.href = 'entry.html?id=' + encodeURIComponent(it.eid);
      lead.appendChild(a);
      lead.appendChild(el('span', 'recslot', slotLabel(it.slot)));
      lead.appendChild(el('span', 'rectext', snapWords(it.text_snap)));
      box.appendChild(recRow(it, info ? info.snap : null, { lead: lead, say: say, gone: !!e && !info, act: function (body) {
        review(body, it.slot, function (m) { L.msg = m; }).then(function () { return loadList(box); });
      } }));
    });
    var nav = el('div', 'recnav');
    if (L.offset > 0) nav.appendChild(btn('上一頁', '', function () { L.offset -= 50; loadList(box); }));
    if (j.more) nav.appendChild(btn('下一頁', '', function () { L.offset += 50; loadList(box); }));
    box.appendChild(nav);
  }
  function bootList() {
    var box = document.getElementById('reclist');
    if (!box) return null;
    try { token = localStorage.getItem(KEY) || ''; } catch (e) { token = ''; }
    return token ? loadList(box) : null;         // 沒有鑰匙＝零請求
  }

  root.tjssRecorder = { mount: mount };
  root.tjssRecorderPure = { REC_PUBLIC: REC_PUBLIC, TRIM: TRIM, SR: SR, MAX_SEC: MAX_SEC, trimSilence: trimSilence, encodeWav: encodeWav,
    headSnap: headSnap, exSnap: exSnap, slotsOf: slotsOf, slotLabel: slotLabel, snapWords: snapWords };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootList);
  else bootList();
})(typeof window !== 'undefined' ? window : globalThis);
