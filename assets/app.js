// app.js — 搜尋頁（PLAN_WEBSITE W1.5：調號搜尋／POJ 輸入式／條目編號）
// ＋ DESIGN_SEARCH 2026-07-10：詞組形式搜尋（§5 chips/form: 語法）＋內文搜尋（§4 zh/tw/pj/jp 分組）
// 依賴：assets/poj_converter.js 需先載入（parsePoj 單一真相＝review_live 版，build 自動同步）
// 詞目索引欄位見 export_site_data.py：id/kanji/kana/kana_norm/poj/poj_ascii/poj_plain/summary/status/page/seg/form
// 內文索引：data/search/manifest.json ＋ c/content-*.json（{id, zh/tw/pj/jp: [[tag,text(,plain)]],
//   fm: [[tag,sig,pos,len,漢字段(,來源詞目id)]]}——例句 POJ 詞形片段，DESIGN_SEARCH §5.4）
'use strict';

/* ══════════ 純函數（node 可測；勿在此區碰 DOM） ══════════ */

function hira2kata(s) {
  return s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
}
function stripDia(s) {
  return s.normalize('NFD').replace(/[̀-ͯ͘]/g, '')
          .replace(/ⁿ/g, 'n').toLowerCase();
}
// 表頭比對鍵（U413，站主 M083_X6 §七；C680）：去調純字母形，ⁿ→nn、o͘→oo、去連字號／空白／數字
// ＝與 export plain_poj、內文索引 pj 純字母形同規（DESIGN_SEARCH §4.3）。index.json 之 poj_plain
// 濾掉 ⁿ 與 o͘ 之點（thiⁿ→thi）＝表頭不再用它比對，改由 e.poj 現算（entryHeadPlain 快取）。
function headPlain(s) {
  return String(s || '').toLowerCase().normalize('NFD')
          .replace(/͘/g, 'o').replace(/ⁿ/g, 'nn').replace(/[^a-z]/g, '');
}
function normKanaQ(s) {
  return hira2kata(s).replace(/[·̄̅\s0-9a-zA-Z\-ー]/g, '').replace(/ヰ/g, 'イ').replace(/ヱ/g, 'エ').replace(/ヤ/g, 'ア'); // ヰ視同イ（2026-07-22）；ヱ視同エ（2026-08-12 K248th，查詢端漏補、M025 補齊）；ヤ視同ア（M025 2026-09-10）——與 export kana_norm 同步
}
function hasCJK(s) { return /[㐀-鿿豈-﫿□々]/.test(s); }
// 混合缺字表頭：□ 逐位以對應 POJ 音節取代（□□哭 → āuⁿ āuⁿ 哭；2026-07-12 夥伴回饋補充）
// 音節數與字位數不合（IDS 等）＝不替換照舊；全 □ 走 isBlankKanji（POJ 主位）不經此
function mixKanjiParts(kanji, poj) {
  kanji = String(kanji || '');
  if (kanji.indexOf('□') < 0) return null;
  const units = [...kanji];
  if (units.every(u => u === '□' || u === '々')) return null;
  const syls = String(poj || '').split(/-+/).filter(Boolean);
  if (!syls.length || syls.length !== units.length) return null;
  return units.map((u, i) => u === '□' ? { t: syls[i], pj: true } : { t: u, pj: false });
}

// 全 □（殘字）表頭：主位改顯 POJ（2026-07-12 夥伴回饋；々 跟前字同視為空位）
function isBlankKanji(s) {
  s = String(s || '');
  let blank = false;
  for (const ch of s) {
    if (ch === '□') { blank = true; continue; }
    if (ch === '々') continue;
    return false;
  }
  return blank;
}
function hasKana(s) { return /[ぁ-ゖァ-ヺ]/.test(s); }
function hasLatinLoose(s) { return /[a-z]/.test(stripDia(s)); }   // á â ā a̍ 也算拉丁輸入

// ── POJ token 正規化（查詢與索引共用同一條路） ──
const TONE_MARK_RE = /[́̀̂̄̍̋̆̌]/;

function canonTok(raw) {
  let s = (raw || '').trim();
  if (!s) return null;
  const hasDigit = /[1-8]/.test(s);
  const hasMark = TONE_MARK_RE.test(s.normalize('NFD'));
  s = s.replace(/([1-8])(nn|ⁿ)$/i, '$2$1');         // a3nn → ann3（數字位置容錯）
  let p = null;
  try { p = parsePoj(s); } catch (e) { p = null; }
  if (!p) return null;
  const body = p.onset + p.vowels.join('') + p.final;
  if (!body) return null;
  return { body: body, tone: (hasDigit || hasMark) ? p.tone : 0,
           nasal: !!p.nasal, expl: (hasDigit || hasMark) };
}
function canonToks(str) {
  return String(str || '').split(/[-\s]+/).map(canonTok).filter(Boolean);
}

// token 比對：2=同調（strict）、1=異調（body 同、調或鼻音異）、0=不合
function tokMatch(q, t) {
  if (q.body !== t.body) return 0;
  const toneOK = (q.tone === 0) || (q.tone === t.tone);
  const nasalOK = (q.nasal === t.nasal) || (!q.nasal && !q.expl);
  return (toneOK && nasalOK) ? 2 : 1;
}

// 連續 token 子序列比對 → {kind:'strict'|'loose', at} | null
function seqMatch(qToks, iToks) {
  if (!qToks.length || !iToks.length || qToks.length > iToks.length) return null;
  let loose = null;
  for (let st = 0; st + qToks.length <= iToks.length; st++) {
    let min = 2;
    for (let k = 0; k < qToks.length; k++) {
      const m = tokMatch(qToks[k], iToks[st + k]);
      if (m === 0) { min = 0; break; }
      if (m < min) min = m;
    }
    if (min === 2) return { kind: 'strict', at: st };
    if (min === 1 && !loose) loose = { kind: 'loose', at: st };
  }
  return loose;
}

// ── 條目編號查詢 ──
// 規則：有 p 前綴＝掃描頁（p0052-1-01；p52 亦可）；無 p＝書頁，自動 +51 換算
//（0001-上-01／0001-1-01／0001 → p0052…）。段可用 123 或 上中下；序可不補零。
// 純數字無段序時須 ≥3 位（避免打字途中誤觸發）。
const SEGMAP = { '上': '1', '中': '2', '下': '3' };
function parseIdQuery(qRaw) {
  const s = qRaw.trim();
  let m = s.match(/^p(\d{1,4})(?:-([123上中下]))?(?:-(\d{1,3}))?$/i);
  let page;
  if (m) {
    page = m[1].padStart(4, '0');                                   // 掃描頁
  } else {
    m = s.match(/^(\d{1,4})(?:-([123上中下]))?(?:-(\d{1,3}))?$/);   // 書頁 → +51
    if (!m) return null;
    if (!m[2] && !m[3] && m[1].length < 3) return null;
    page = String(parseInt(m[1], 10) + 51).padStart(4, '0');
  }
  const seg = m[2] ? (SEGMAP[m[2]] || m[2]) : null;
  const num = m[3] || null;
  let prefix = 'p' + page;
  if (seg) {
    prefix += '-' + seg;
    if (num) prefix += '-' + num.padStart(2, '0');
  }
  return { full: !!(seg && num), prefix: prefix };
}

// ── 查詢上下文（每次輸入算一次） ──
function buildQueryCtx(qRaw) {
  const q = qRaw.trim();
  const ctx = { q: q, idQ: null, cjk: false, kana: false, latin: false,
                qk: '', qplain: '', qhead: '', qToks: [], toned: false };
  if (!q) return ctx;
  ctx.idQ = parseIdQuery(q);
  ctx.cjk = hasCJK(q);
  ctx.kana = hasKana(q);
  ctx.latin = hasLatinLoose(q);
  if (ctx.kana) ctx.qk = normKanaQ(q);
  if (ctx.latin) {
    ctx.qplain = stripDia(q).replace(/[^a-z]/g, '');   // 詞形模式片段比對（formSpanMatch）用；舊規 ⁿ→n，不動
    ctx.qhead = headPlain(q);                          // 條目組（表頭，U413）＋內文組（U421）用
    ctx.qToks = canonToks(q);
    ctx.toned = ctx.qToks.length > 0 && ctx.qToks.some(t => t.expl);
  }
  return ctx;
}

// 索引條目快取 token
function entryToks(e) {
  if (!e._toks) e._toks = canonToks(e.poj_ascii || '');
  return e._toks;
}
// 索引條目快取表頭比對鍵（U413）
function entryHeadPlain(e) {
  if (e._hp === undefined) e._hp = headPlain(e.poj);
  return e._hp;
}

/* ── 詞組形式搜尋（DESIGN_SEARCH §5） ── */

const FORM_RE = /(?:^|\s)form[:：]\s*([A-Za-z]{2,4})(?=\s|$)/;

// 'form:AAB 甜' → {form:'AAB', rest:'甜'}；無 form: → {form:null, rest:原字串}
function parseFormQuery(qRaw) {
  const m = String(qRaw || '').match(FORM_RE);
  if (!m) return { form: null, rest: String(qRaw || '') };
  return { form: m[1].toUpperCase(),
           rest: String(qRaw).replace(FORM_RE, ' ').trim() };
}

// 疊字符展開：〳〵/〱/々 → 前一字（含字比對用；IDS 序列以尾字近似，§5.3）
function expandIterK(s) {
  s = String(s || '').replace(/〳〵/g, '々').replace(/〱/g, '々');
  let out = '';
  let prev = '';
  for (const ch of s) {
    if (ch === '々' && prev) out += prev;
    else { out += ch; prev = ch; }
  }
  return out;
}

// 詞形過濾：e.form 全等 ＋（空查詢｜含漢字｜POJ 音節相符｜一般比對）
function formMatch(e, ctx, form) {
  if (!e.form || e.form !== form) return false;
  if (!ctx.q) return true;
  if (ctx.idQ) return e.id.startsWith(ctx.idQ.prefix);
  if (ctx.cjk) {
    return e.kanji.includes(ctx.q) || expandIterK(e.kanji).includes(ctx.q);
  }
  if (ctx.latin && ctx.qToks.length === 1) {
    const qt = ctx.qToks[0];
    const need = qt.expl ? 2 : 1;               // 帶調＝同調；無調＝body（＋鼻音旗標寬鬆）
    return entryToks(e).some(t => tokMatch(qt, t) >= need);
  }
  return !!matchEntry(e, ctx, 'fuzzy');
}

/* ── 內文搜尋（DESIGN_SEARCH §4）：欄位權重／徽章／掃描／摘錄 ── */

// U384（站主 M083_X1 §五；發包單 M082 v2 第二節第 1 件）：依語種「台→中→日」八級
//   0 參照詞目（tw 欄 r）／1 例句台文／2 例句 POJ／3 參照註中譯（zh 欄 r）／
//   4 中譯釋義／5 中譯例句、中譯註／6 日文釋義／7 日文例句、日文註
function contentWeight(field, tag) {
  const isRef = (tag || '').charAt(0) === 'r';
  const isGloss = /^s\d+$/.test(tag || '');
  if (field === 'tw') return isRef ? 0 : 1;
  if (field === 'pj') return 2;
  if (field === 'zh') return isRef ? 3 : (isGloss ? 4 : 5);
  return isGloss ? 6 : 7;                                      // jp
}

// 級 → 語種（語種篩選用）：0–2 台、3–5 中、6–7 日
function contentLang(w) {
  return w <= 2 ? 'tw' : (w <= 5 ? 'zh' : 'jp');
}

function contentBadge(field, tag) {
  if ((tag || '').charAt(0) === 'r') return field === 'zh' ? '參照註' : '參照';
  const isGloss = /^s\d+$/.test(tag || '');
  const isNote = /n\d+$/.test(tag || '');
  if (field === 'zh') return isGloss ? '中譯釋義' : (isNote ? '中譯註' : '中譯例句');
  if (field === 'jp') return isGloss ? '日釋' : (isNote ? '日文註' : '日文例句');
  if (field === 'tw') return '例句台文';
  return '例句POJ';
}

// 單一內文條目掃描 → 全部命中 [{field, tag, text, pos, len, w, seq}]（無命中＝[]）
// 路由（§4.3）：漢字→zh/tw/jp 子字串；假名→jp（正規化後）；拉丁→pj plain
// U384（發包單第二節第 2 件）：所搜之欄裡含查詢字的每一列各一筆；seq＝本條內之列序（同條同級之先後）
function contentScan(ce, ctx) {
  const out = [];
  const take = h => { h.seq = out.length; out.push(h); };
  if (ctx.cjk) {
    for (const f of ['zh', 'tw', 'jp']) {
      for (const row of ce[f] || []) {
        const pos = row[1].indexOf(ctx.q);
        if (pos >= 0) take({ field: f, tag: row[0], text: row[1],
                             pos: pos, len: ctx.q.length, w: contentWeight(f, row[0]) });
      }
    }
    return out;
  }
  if (ctx.kana && ctx.qk) {
    for (const row of ce.jp || []) {
      if (normKanaQ(row[1]).indexOf(ctx.qk) >= 0) {
        take({ field: 'jp', tag: row[0], text: row[1], pos: -1, len: 0,
               w: contentWeight('jp', row[0]) });
      }
    }
    return out;
  }
  // U421（站主 M083_X8 §三；C694）：查詢鍵與表頭同規（headPlain：ⁿ→nn、o͘→oo）＝與 row[2]（export plain_poj）同一規則；
  // 修前用 qplain（ⁿ→單 n、o͘ 之點濾掉）＝查 thiⁿ 誤中 ìn-thīn、查 o͘ 等於查 o
  if (ctx.latin && ctx.qhead) {
    for (const row of ce.pj || []) {
      if ((row[2] || '').indexOf(ctx.qhead) >= 0) {
        take({ field: 'pj', tag: row[0], text: row[1], pos: -1, len: 0,
               w: contentWeight('pj', row[0]) });
      }
    }
    return out;
  }
  return out;
}

// U384：內文組命中收集（純函式；不碰 DOM／模式）——排除已在條目組者；先級、再冊序、同條同級依列序
// entries＝內文索引條目陣列；seenIds＝條目組之 id 集合；ordOf(id)→冊序（無＝1e9）
function collectContentHits(entries, ctx, seenIds, ordOf) {
  const hits = [];
  for (const ce of entries) {
    if (seenIds.has(ce.id)) continue;
    const ord = ordOf(ce.id);
    for (const h of contentScan(ce, ctx)) {
      hits.push({ id: ce.id, ord: ord, field: h.field, tag: h.tag, text: h.text,
                  pos: h.pos, len: h.len, w: h.w, seq: h.seq });
    }
  }
  hits.sort((a, b) => (a.w - b.w) || (a.ord - b.ord) || (a.seq - b.seq));
  return hits;
}

// U384：內文組之畫法（純函式）——lang＝''（全部）／'tw'／'zh'／'jp'；expanded＝已按「顯示其餘」
// → {n＝該畫的筆數（篩選後）, rows＝要畫的列, rest＝還沒畫的筆數}
const CONTENT_CAP = 100;
function contentView(chits, lang, expanded) {
  const all = lang ? chits.filter(h => contentLang(h.w) === lang) : chits;
  const rows = expanded ? all : all.slice(0, CONTENT_CAP);
  return { n: all.length, rows: rows, rest: all.length - rows.length };
}
function contentHeadText(n) { return `內文符合（${n} 筆）`; }
function contentMoreText(n) { return `顯示其餘 ${n} 筆`; }
const CONTENT_LANGS = [['tw', '只看台文'], ['zh', '只看中譯'], ['jp', '只看日文']];

/* ── 內文詞形命中（DESIGN_SEARCH §5.4）：例句 POJ 疊詞片段 ── */

// 詞形片段 vs 查詢：空＝過；漢字＝漢字段含字（々展開）；
// 單 POJ 音節＝tokMatch（帶調同調、無調寬鬆）；其他拉丁＝片段純字母子字串；假名＝不合
function formSpanMatch(spanText, kanji, ctx) {
  if (!ctx.q) return true;
  if (ctx.cjk) {
    const kj = kanji || '';
    return kj.includes(ctx.q) || expandIterK(kj).includes(ctx.q);
  }
  if (ctx.latin && ctx.qToks.length === 1) {
    const qt = ctx.qToks[0];
    const need = qt.expl ? 2 : 1;               // 帶調＝同調；無調＝body 寬鬆
    return canonToks(spanText).some(t => tokMatch(qt, t) >= need);
  }
  if (ctx.latin && ctx.qplain) {
    return stripDia(spanText).replace(/[^a-z]/g, '').includes(ctx.qplain);
  }
  return false;
}

// 內文條目 → 詞形命中列（每例句每形式一列；span 取第一個符合查詢者）
// ce.fm 列：[tag, sig, pos, len, 漢字段(, 來源詞目id)]
function contentFormMatch(ce, ctx, form) {
  if (!ce.fm || !ce.fm.length) return [];
  if (ctx.idQ && !ce.id.startsWith(ctx.idQ.prefix)) return [];
  const fctx = ctx.idQ ? { q: '' } : ctx;       // 編號查詢＝已過濾條目，不再比片段
  const out = [];
  const done = new Set();
  for (const r of ce.fm) {
    if (r[1] !== form || done.has(r[0])) continue;
    const pjrow = (ce.pj || []).find(p => p[0] === r[0]);
    if (!pjrow) continue;
    const spanText = pjrow[1].slice(r[2], r[2] + r[3]);
    if (!formSpanMatch(spanText, r[4], fctx)) continue;
    done.add(r[0]);
    out.push({ tag: r[0], text: pjrow[1], pos: r[2], len: r[3], src: r[5] || null });
  }
  return out;
}

// 摘錄窗（±rad 字）；pos<0（正規化比對，無法定位）→ 只截頭
function snippet(text, pos, len, rad) {
  rad = rad || 20;
  text = String(text || '');
  if (pos < 0) {
    return { pre: text.length > 60 ? text.slice(0, 60) + '…' : text, hit: '', post: '' };
  }
  const a = Math.max(0, pos - rad);
  const b = Math.min(text.length, pos + len + rad);
  return { pre: (a > 0 ? '…' : '') + text.slice(a, pos),
           hit: text.slice(pos, pos + len),
           post: text.slice(pos + len, b) + (b < text.length ? '…' : '') };
}

// ── 主比對：回 {tier, other} | null ──
// tier：7=編號全中、6=編號前綴、5=精確、4=起首、3=包含、1=異調
function matchEntry(e, ctx, mode) {
  if (!ctx.q) return null;
  if (ctx.idQ) {
    if (ctx.idQ.full && e.id === ctx.idQ.prefix) return { tier: 7, other: false };
    if (!ctx.idQ.full && e.id.startsWith(ctx.idQ.prefix)) return { tier: 6, other: false };
    return null;                                    // 編號型查詢不混其他比對
  }
  const qlow = ctx.q.toLowerCase();

  if (mode === 'exact') {
    if (ctx.cjk && e.kanji === ctx.q) return { tier: 5, other: false };
    if (ctx.kana && ctx.qk) {
      const kq = hira2kata(ctx.q).replace(/\s/g, '');
      if (e.kana.replace(/\s/g, '') === kq) return { tier: 5, other: false };
      if (!/[1-8]/.test(kq) && e.kana_norm === ctx.qk) return { tier: 5, other: false };
    }
    if (ctx.latin) {
      if (ctx.toned) {
        const it = entryToks(e);
        if (it.length === ctx.qToks.length) {
          const r = seqMatch(ctx.qToks, it);
          if (r && r.kind === 'strict' && r.at === 0) return { tier: 5, other: false };
        }
      } else {
        if (e.poj.normalize('NFC') === qlow.normalize('NFC') ||
            (ctx.qhead && entryHeadPlain(e) === ctx.qhead)) {   // U413：thinn＝thiⁿ、oo＝o͘
          return { tier: 5, other: false };
        }
      }
    }
    return null;
  }

  // fuzzy
  let best = null;
  const take = (tier, other) => {
    if (!best || tier > best.tier) best = { tier: tier, other: !!other };
  };
  if (ctx.cjk) {
    if (e.kanji.startsWith(ctx.q)) take(4);
    else if (e.kanji.includes(ctx.q)) take(3);
  }
  if (ctx.kana && ctx.qk) {
    if (e.kana_norm.startsWith(ctx.qk)) take(4);
    else if (e.kana_norm.includes(ctx.qk)) take(3);
  }
  if (ctx.latin) {
    if (ctx.toned) {
      const r = seqMatch(ctx.qToks, entryToks(e));
      if (r) {
        if (r.kind === 'strict') take(r.at === 0 ? 4 : 3);
        else take(1, true);
      }
    } else if (ctx.qhead) {                          // U413：表頭與內文同規（ⁿ→nn、o͘→oo）
      const hp = entryHeadPlain(e);
      if (hp.startsWith(ctx.qhead)) take(4);
      else if (hp.includes(ctx.qhead)) take(3);
    }
  }
  return best;
}

/* ── 腔口組（DESIGN_SEARCH §4.6；C429／U242，站主 M069_X3 §四）── */
// 查詢字→全稱表不在前端另抄：export `dial_query_table()` 經 index.json 頂層 `dial_query` 交來；
// 條目側比對鍵＝index 條目 `dial_full`（表頭各段＋參照槽級腔口註記之全稱，export `dial_search_keys`）。
// 只認全等（去前後空白）：表內的短寫／全稱／全稱去「腔」才觸發；「安」「腔」「漳音」等不在表內＝不觸發。
function dialQueryFull(q, table) {
  const k = String(q || '').trim();
  return (table && k && Object.prototype.hasOwnProperty.call(table, k)) ? table[k] : '';
}
// 腔口組命中：任一段全稱相符即中；組內照條目編號序（不跨組去重——組數即全庫該腔口條數）
function dialCollect(index, full) {
  if (!full) return [];
  return (index || []).filter(e => (e.dial_full || []).indexOf(full) >= 0)
    .sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
}
// 結果分組順序（§4.4／§4.6）：詞目→內文→腔口（最後一組）
const RESULT_GROUPS = ['entry', 'content', 'dial'];
// 腔口組外框：預設收合（open 只在使用者本查詢已點開時才帶）、只露標題與數量
function dialGroupHTML(n, open) {
  return `<details class="dialgrp"${open ? ' open' : ''}>` +
    `<summary class="group-hd">腔口符合（${n} 條）</summary><ul class="dialrows"></ul></details>`;
}

// ── 內文索引分片載入（U385／C641；站主 M082_X1 §七.2 ㈠；不碰 DOM，node 測試直接跑本尊） ──
// ・逐片各自 try：一片失敗只記下該片（st.failed），其後各片照載；status＝ready（全到）／partial（部分到）／error（manifest 失敗或一片都沒到）。
// ・回應要 r.ok＋content-type 含 json＋解得開才算到：線上對不存在之檔名可能回 200＋text/html 首頁（㈡），不得當分片吞下。
// ・已到之片以檔名記在 st.got；st.entries 每次依 manifest 片序重組＝重新載入不重複入列、順序仍是冊序。
//   manifest 版本換了（站上重出）＝st.got 清空、整批照新版載，不混兩版。
// ・opts.reload（按「重新載入內文索引」）：manifest 帶 cache:'no-cache'、分片帶 cache:'reload'＝繞過瀏覽器已存之壞快取。
const shardResOk = r => !!r && !!r.ok &&
  /json/i.test(String((r.headers && typeof r.headers.get === 'function' && r.headers.get('content-type')) || ''));

async function loadShards(fetchFn, st, opts) {
  opts = opts || {};
  let man;
  try {
    const r = await fetchFn('data/search/manifest.json', opts.reload ? { cache: 'no-cache' } : undefined);
    if (!shardResOk(r)) throw new Error('manifest');
    man = await r.json();
  } catch (e) {
    st.status = 'error';
    return st;
  }
  if (!st.got || st.version !== man.version) { st.got = {}; st.version = man.version; }
  st.total = man.total || 0;
  st.files = (man.shards || []).map(s => s.file);
  const rebuild = () => {
    const ents = [];
    let n = 0;
    for (const f of st.files) {
      if (!st.got[f]) continue;
      n += 1;
      for (const ce of st.got[f]) ents.push(ce);
    }
    st.entries = ents;
    st.done = n;
  };
  st.failed = [];
  for (const f of st.files) {
    if (st.got[f]) continue;
    try {
      const r = await fetchFn('data/search/' + f, opts.reload ? { cache: 'reload' } : undefined);
      if (!shardResOk(r)) throw new Error('shard');
      const d = await r.json();
      st.got[f] = (d && Array.isArray(d.entries)) ? d.entries : [];
    } catch (e) {
      st.failed.push(f);
    }
    rebuild();
    if (opts.onShard) opts.onShard();               // 分片到齊一片補一片
  }
  rebuild();
  st.status = !st.failed.length ? 'ready' : (st.done ? 'partial' : 'error');
  return st;
}

/* ══════════ 以下 DOM（瀏覽器限定） ══════════ */

if (typeof document !== 'undefined') {

  let INDEX = [];
  let DIALQ = {};                       // C429：腔口查詢字→全稱（index.json 頂層 dial_query）
  let DIAL_OPEN = '';                   // C429：使用者點開腔口組時的全稱（分片陸續到齊重繪時保持展開）
  let META = {};
  let BYID = new Map();                 // id → {e, ord}（內文命中顯示詞目用）
  let FORM = '';                        // 詞形 chip 狀態（''＝未啟用）
  let mode = 'fuzzy';
  let timer = null;
  // U384：內文組之展開與語種篩選。CEXP_KEY＝查詢字＋詞形＋模式，一變就收回前 100 筆（篩選一變亦收回）
  let CEXPAND = false;
  let CEXP_KEY = '';
  let CLANG = '';                       // ''＝不篩／'tw'／'zh'／'jp'；只在一般查詢模糊模式之漢字查詢顯示與套用
  let LAST_RENDER = null;               // 最近一次 render 之引數（按展開／篩選時重畫用）
  const CSTATE = { status: 'idle', entries: [], done: 0, total: 0, files: [], failed: [] };   // 內文索引（files／failed：U385）

  const $q = s => document.querySelector(s);

  const escH = s => String(s == null ? '' : s).replace(/[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // 主位組：漢字→POJ（全□＝POJ 主位、□ 退次要；混合□＝逐位 POJ 取代）——2026-07-12 夥伴回饋
  const mixHTML = parts => parts.map(x =>
    x.pj ? `<span class="pjsub">${escH(x.t)}</span>` : escH(x.t)).join('');
  const headSpans = e => {
    // 腔口升表頭（2026-07-25 rid 115）：index.dial → POJ 右側淺色（腔）
    const dial = e.dial ? `<span class="dial">（${escH(e.dial)}）</span>` : '';
    if (isBlankKanji(e.kanji)) {
      return `<span class="hz pjhz">${escH(e.poj)}</span>${dial}<span class="dimk">${escH(e.kanji)}</span>`;
    }
    const mix = mixKanjiParts(e.kanji, e.poj);
    const hz = mix ? mixHTML(mix) : escH(e.kanji_disp || e.kanji);
    return `<span class="hz">${hz}</span><span class="pj">${escH(e.poj)}</span>${dial}`;
  };

  const rowHTML = (e, m) => {
    const skel = e.status === 'skeleton';
    return `<a class="row${m.other ? ' othertone' : ''}" href="entry.html?id=${encodeURIComponent(e.id)}">` +
      headSpans(e) +
      `<span class="kn">${escH(e.kana)}</span>` +
      (e.form ? `<span class="badge form">${escH(e.form)}</span>` : '') +
      (m.other ? '<span class="badge other">異調</span>' : '') +
      (skel ? '<span class="badge skel">內容建置中</span>'
            : '<span class="badge">完整</span>') +
      `<span class="eid">${escH(e.id)}</span>` +
      `<button type="button" class="reportbtn rowreport" data-id="${escH(e.id)}" title="回報這條資料的問題">回報錯誤</button>` +
      (skel || !e.summary ? '' : `<span class="sm">${escH(e.summary)}</span>`) +
      '</a>';
  };

  const contentRowHTML = hit => {
    const rec = BYID.get(hit.id);
    if (!rec) return '';
    const e = rec.e;
    const sn = snippet(hit.text, hit.pos, hit.len);
    const snipHTML = escH(sn.pre) +
      (sn.hit ? `<mark>${escH(sn.hit)}</mark>` : '') + escH(sn.post);
    return `<a class="row crow" href="entry.html?id=${encodeURIComponent(e.id)}">` +
      headSpans(e) +
      `<span class="kn">${escH(e.kana)}</span>` +
      (hit.sig ? `<span class="badge form">${escH(hit.sig)}</span>` : '') +
      `<span class="badge fld">${escH(contentBadge(hit.field, hit.tag))}</span>` +
      `<span class="eid">${escH(e.id)}</span>` +
      `<button type="button" class="reportbtn rowreport" data-id="${escH(e.id)}" title="回報這條資料的問題">回報錯誤</button>` +
      `<span class="sm snip">${snipHTML}</span>` +
      '</a>';
  };

  // ── 回報（2026-07-17 站主需求：搜尋頁也要有回報入口；線上直送 /api/feedback、失敗退回複製） ──
  let reportId = '';
  const openReport = id => {
    reportId = id;
    $q('#reportctx').textContent = `【回報】條目 ${id}／區塊：搜尋列表`;
    $q('#reporttext').value = '';
    try { $q('#reportname').value = localStorage.getItem('tjss_reporter') || ''; } catch (e) {}
    $q('#reportbox').classList.add('on');
  };
  const fallbackCopy = async txt => {
    try {
      await navigator.clipboard.writeText(txt);
      alert('線上送出暫時不可用，回報內容已複製——請把這段文字用 LINE 或 Email 傳給站主，謝謝！');
    } catch (e) {
      prompt('請手動複製以下回報內容：', txt);
    }
  };
  const sendReport = async () => {
    const note = $q('#reporttext').value.trim();
    if (!note) { alert('請先描述問題內容。'); return; }
    const reporter = $q('#reportname').value.trim();
    try { localStorage.setItem('tjss_reporter', reporter); } catch (e) {}
    const rec = { source: 'online', ts: new Date().toISOString(), id: reportId,
                  block: '搜尋列表', note: note, reporter: reporter };
    let okd = false;
    try {
      const r = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rec),
      });
      okd = r.ok && (await r.json()).ok === true;
    } catch (e) { okd = false; }
    if (okd) {
      alert('已送出，感謝回報！');
    } else {
      await fallbackCopy(`【回報】條目 ${reportId}／區塊：搜尋列表\n回報者：${reporter}\n說明：${note}`);
    }
    $q('#reportbox').classList.remove('on');
  };

  const hintLi = (ul, html) => {
    const li = document.createElement('li');
    li.className = 'hint';
    li.innerHTML = html;
    ul.appendChild(li);
  };

  const contentStateText = () => {
    if (CSTATE.status === 'loading') return `內文索引載入中（${CSTATE.done} 片）…`;
    if (CSTATE.status === 'error') return '內文索引載入失敗';
    if (CSTATE.status === 'partial') return `內文索引不全（已載 ${CSTATE.done}／${CSTATE.files.length} 片）`;   // U385
    return '';
  };

  // ── 主渲染：條目組（現行邏輯）＋內文組（§4.4 分組不混排）＋腔口組（§4.6，最後一組、預設收合） ──
  const render = (list, ctx, chits, dhits, dfull) => {
    LAST_RENDER = [list, ctx, chits, dhits, dfull];
    const ul = $q('#results');
    const st = $q('#stats');
    ul.innerHTML = '';
    dhits = dhits || [];
    if (!ctx.q && !FORM) {
      st.textContent = META.total
        ? `收錄 ${META.total} 條（完整 ${META.complete}・建置中 ${META.skeleton}）` : '';
      return;
    }
    const cload = contentStateText();
    if (!list.length && !(chits && chits.length) && !dhits.length) {
      st.textContent = '查無結果' + (cload ? `（${cload}）` : '');
      hintLi(ul, '查無結果。可以試試：改用<b>模糊</b>模式、拿掉調號（如 a 代替 á）、' +
        '檢查輸入式（a5＝â、ann3＝àⁿ、oo2＝ó͘）、或用條目編號（如 p0052-1-01）。');
      return;
    }
    const nStrict = list.filter(x => !x.m.other).length;
    const nOther = list.length - nStrict;
    let stat = FORM
      ? `詞形 ${FORM}：條目 ${list.length}・內文 ${(chits || []).length}`
      : (ctx.toned
        ? `條目 ${list.length}（同調 ${nStrict}・異調 ${nOther}）`
        : `條目 ${list.length}`);
    if (!FORM && chits && chits.length) stat += `・內文 ${chits.length}`;
    if (dhits.length) stat += `・腔口 ${dhits.length}`;
    if (cload && (FORM || (ctx.q && mode === 'fuzzy'))) stat += `・${cload}`;
    st.textContent = stat;

    const groups = {
      entry: () => {
        const frag = document.createDocumentFragment();
        for (const hit of list.slice(0, 200)) {
          const li = document.createElement('li');
          li.innerHTML = rowHTML(hit.e, hit.m);
          frag.appendChild(li);
        }
        ul.appendChild(frag);
        if (list.length > 200) hintLi(ul, '條目僅顯示前 200 條，請縮小關鍵字。');
      },
      content: () => {
        if (chits && chits.length) {
          // U384：語種篩選只在一般查詢模糊模式之漢字查詢（假名／拉丁只搜一欄＝不顯示、不套用；操作者 C667 裁）
          const showLang = !FORM && mode === 'fuzzy' && !!ctx.cjk;
          const lang = showLang ? CLANG : '';
          const v = contentView(chits, lang, CEXPAND);
          const hd = document.createElement('li');
          hd.className = 'group-hd';
          hd.textContent = contentHeadText(v.n);
          ul.appendChild(hd);
          if (showLang) {
            const fl = document.createElement('li');
            fl.className = 'clangs';
            const box = document.createElement('div');
            box.className = 'chips';
            for (const [k, label] of CONTENT_LANGS) {
              const b = document.createElement('button');
              b.type = 'button';
              b.dataset.clang = k;
              b.textContent = label;
              if (k === CLANG) b.className = 'on';
              b.addEventListener('click', () => {
                CLANG = CLANG === k ? '' : k;            // 再按一次＝取消
                CEXPAND = false;                         // 篩選一變＝回到前 100 筆
                if (LAST_RENDER) render(...LAST_RENDER);
              });
              box.appendChild(b);
            }
            fl.appendChild(box);
            ul.appendChild(fl);
          }
          const cfrag = document.createDocumentFragment();
          for (const h of v.rows) {
            const li = document.createElement('li');
            li.innerHTML = contentRowHTML(h);
            cfrag.appendChild(li);
          }
          ul.appendChild(cfrag);
          if (v.rest > 0) {
            const ml = document.createElement('li');
            ml.className = 'hint cmore';
            const box = document.createElement('div');
            box.className = 'chips';
            const b = document.createElement('button');
            b.type = 'button';
            b.id = 'cmore';
            b.textContent = contentMoreText(v.rest);
            b.addEventListener('click', () => {
              CEXPAND = true;
              if (LAST_RENDER) render(...LAST_RENDER);
            });
            box.appendChild(b);
            ml.appendChild(box);
            ul.appendChild(ml);
          }
        } else if ((FORM || (ctx.q && mode === 'fuzzy')) && CSTATE.status === 'error') {
          hintLi(ul, '內文索引載入失敗。<a href="#" id="cretry">重新載入內文索引</a>');
        }
        // U385（C641）：部分分片沒到＝有無命中都出提示與重新載入入口
        if ((FORM || (ctx.q && mode === 'fuzzy')) && CSTATE.status === 'partial') {
          hintLi(ul, `內文結果不全（${CSTATE.failed.length} 片內文索引未載入）。<a href="#" id="cretry">重新載入內文索引</a>`);
        }
      },
      dial: () => {
        if (!dhits.length) return;
        const li = document.createElement('li');
        li.className = 'dialgrp-li';
        const open = DIAL_OPEN === dfull;
        li.innerHTML = dialGroupHTML(dhits.length, open);
        const det = li.querySelector('details');
        const fill = () => {                 // 點開才畫列（收合時不畫＝單字「漳」數百條也不拖慢打字）
          const box = det.querySelector('.dialrows');
          if (box.childElementCount) return;
          box.innerHTML = dhits.map(e => `<li>${rowHTML(e, { tier: 0, other: false })}</li>`).join('');
        };
        if (open) fill();
        det.addEventListener('toggle', () => {
          DIAL_OPEN = det.open ? dfull : '';
          if (det.open) fill();
        });
        ul.appendChild(li);
      },
    };
    for (const g of RESULT_GROUPS) groups[g]();
  };

  // ── 內文命中收集（模糊模式限定；排除已在條目組者；八級→冊序→列序；每處一筆＝U384） ──
  const collectContent = (ctx, seenIds) => {
    if (mode !== 'fuzzy' || FORM || !ctx.q || ctx.idQ) return [];
    if (!CSTATE.entries.length) return [];
    return collectContentHits(CSTATE.entries, ctx, seenIds, id => {
      const rec = BYID.get(id);
      return rec ? rec.ord : 1e9;
    });
  };

  const syncURL = (qRaw, effForm) => {
    const p = new URLSearchParams();
    if (qRaw.trim()) p.set('q', qRaw.trim());
    if (effForm) p.set('form', effForm);
    const qs = p.toString();
    history.replaceState(null, '', qs ? ('?' + qs) : location.pathname);
  };

  const updateChips = effForm => {
    document.querySelectorAll('#formchips button').forEach(b =>
      b.classList.toggle('on', b.dataset.form === effForm));
  };

  const doSearch = () => {
    const raw = $q('#q').value;
    const fq = parseFormQuery(raw);
    const effForm = fq.form || FORM;
    const ctx = buildQueryCtx(fq.form ? fq.rest : raw);
    syncURL(raw, effForm);
    updateChips(effForm);
    // U384：查詢字、詞形或模式一變＝內文組回到前 100 筆（分片陸續到齊之重畫鍵不變＝保持展開）
    const ckey = [(fq.form ? fq.rest : raw).trim(), effForm, mode].join('\u0001');
    if (ckey !== CEXP_KEY) { CEXP_KEY = ckey; CEXPAND = false; }
    if (effForm) {
      const hits = [];
      for (const e of INDEX) {
        if (formMatch(e, ctx, effForm)) hits.push({ e: e, m: { tier: 3, other: false } });
      }
      FORM = effForm;                    // form: 語法回寫 chip 狀態
      const chits = [];                  // 內文組：例句詞形片段（§5.4）
      for (const ce of CSTATE.entries) {
        for (const h of contentFormMatch(ce, ctx, effForm)) {
          const rec = BYID.get(ce.id);
          chits.push({ id: ce.id, ord: rec ? rec.ord : 1e9, field: 'pj',
                       tag: h.tag, text: h.text, pos: h.pos, len: h.len,
                       w: 5, sig: effForm });
        }
      }
      chits.sort((a, b) => a.ord - b.ord);
      if (CSTATE.status === 'idle') loadContent();   // chip 先於閒置預抓時主動載
      render(hits, ctx, chits);
      return;
    }
    const hits = [];
    for (const e of INDEX) {
      const m = matchEntry(e, ctx, mode);
      if (m) hits.push({ e: e, m: m });
    }
    hits.sort((a, b) => b.m.tier - a.m.tier);       // 同 tier 保持冊序
    const seen = new Set(hits.map(h => h.e.id));
    // C429（§4.6）：腔口組——精確／模糊兩模式都出（查詢字全等才觸發）；編號查詢不出
    const dfull = ctx.idQ ? '' : dialQueryFull(ctx.q, DIALQ);
    if (dfull !== DIAL_OPEN) DIAL_OPEN = '';        // 換了腔口（或不再是腔口查詢）＝回到預設收合
    render(hits, ctx, collectContent(ctx, seen), dialCollect(INDEX, dfull), dfull);
  };

  // ── 內文索引：閒置預抓、逐片漸進、失敗可重試（§4.5） ──
  // U385（C641）：逐片獨立、不全可重載、不重複入列＝loadShards（上方，不碰 DOM）
  const loadContent = async (reload) => {
    if (CSTATE.status === 'loading' || CSTATE.status === 'ready') return;
    CSTATE.status = 'loading';
    await loadShards(fetch, CSTATE, {
      reload: !!reload,
      onShard: () => { if ($q('#q').value.trim() || FORM) doSearch(); },
    });
    if ($q('#q').value.trim() || FORM) doSearch();
  };

  const buildChips = () => {
    const box = $q('#formchips');
    if (!box) return;
    const forms = META.forms || {};
    const cf = META.cforms || {};                  // 例句層計數（§5.4）
    const tot = {};
    for (const k in forms) tot[k] = (tot[k] || 0) + forms[k];
    for (const k in cf) tot[k] = (tot[k] || 0) + cf[k];
    const pref = ['AA', 'AAB', 'ABB', 'AABB', 'ABAB'];
    const names = pref.filter(f => tot[f])
      .concat(Object.keys(tot).filter(f => pref.indexOf(f) < 0).sort());
    if (!names.length) { box.style.display = 'none'; return; }
    box.innerHTML = '<span class="chiplabel">疊詞形式：</span>' + names.map(f =>
      `<button type="button" data-form="${escH(f)}">${escH(f)}` +
      `<span class="cnt">${tot[f]}</span></button>`).join('') +
      '<span class="chiphint">點選後輸入單一漢字或 POJ 音節可過濾；不輸入＝瀏覽全部（計數含條目與例句）</span>';
    box.querySelectorAll('button').forEach(b => {
      b.addEventListener('click', () => {
        const f = b.dataset.form;
        FORM = (FORM === f) ? '' : f;
        const fq = parseFormQuery($q('#q').value);
        if (fq.form) $q('#q').value = fq.rest;     // 清掉輸入框的 form: 語法避免打架
        doSearch();
        $q('#q').focus();
      });
    });
  };

  const init = async () => {
    try {
      const rs = await Promise.all([fetch('data/index.json'), fetch('data/meta.json')]);
      const ij = await rs[0].json();
      INDEX = ij.entries;
      DIALQ = ij.dial_query || {};           // C429：舊資料無此鍵＝腔口組不出（不報錯）
      META = await rs[1].json();
    } catch (e) {
      $q('#stats').textContent = '索引載入失敗（請經由本機伺服器開啟，不能直接雙擊檔案）';
      return;
    }
    BYID = new Map(INDEX.map((e, i) => [e.id, { e: e, ord: i }]));
    $q('#stats').textContent =
      `收錄 ${META.total} 條（完整 ${META.complete}・建置中 ${META.skeleton}）` +
      `・資料版本 ${META.generated}`;
    buildChips();
    $q('#q').addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(doSearch, 150);
    });
    $q('#q').addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        const first = document.querySelector('#results a.row');
        if (first) location.href = first.getAttribute('href');
      }
    });
    document.querySelectorAll('.mode button').forEach(b => {
      b.addEventListener('click', () => {
        mode = b.dataset.mode;
        document.querySelectorAll('.mode button').forEach(x =>
          x.classList.toggle('on', x === b));
        doSearch();
      });
    });
    $q('#results').addEventListener('click', ev => {
      const rb = ev.target.closest && ev.target.closest('.rowreport');
      if (rb) {                              // 回報鈕在 <a> 內：擋導航、開回報框
        ev.preventDefault();
        ev.stopPropagation();
        openReport(rb.dataset.id);
        return;
      }
      if (ev.target && ev.target.id === 'cretry') {
        ev.preventDefault();
        CSTATE.status = 'idle';
        loadContent(true);                   // U385：繞過壞快取重抓、已到之片不重抓
      }
    });
    if ($q('#reportsend')) {
      $q('#reportsend').addEventListener('click', sendReport);
      $q('#reportcancel').addEventListener('click', () => $q('#reportbox').classList.remove('on'));
    }
    const params = new URLSearchParams(location.search);
    if (params.get('form')) FORM = params.get('form').toUpperCase();
    if (params.get('q')) $q('#q').value = params.get('q');
    if (params.get('q') || FORM) doSearch();
    $q('#q').focus();
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1200));
    idle(() => loadContent());                     // 閒置預抓內文索引
  };
  document.addEventListener('DOMContentLoaded', init);
}

/* node 測試掛鉤 */
if (typeof globalThis !== 'undefined') {
  globalThis.__searchTest = { canonTok: canonTok, canonToks: canonToks, tokMatch: tokMatch,
                              seqMatch: seqMatch, parseIdQuery: parseIdQuery,
                              buildQueryCtx: buildQueryCtx, matchEntry: matchEntry,
                              stripDia: stripDia, isBlankKanji: isBlankKanji, mixKanjiParts: mixKanjiParts,
                              headPlain: headPlain,
                              parseFormQuery: parseFormQuery, expandIterK: expandIterK,
                              formMatch: formMatch, contentWeight: contentWeight,
                              contentBadge: contentBadge, contentScan: contentScan,
                              contentLang: contentLang, collectContentHits: collectContentHits,   // U384（C667）
                              contentView: contentView, contentHeadText: contentHeadText,
                              contentMoreText: contentMoreText, CONTENT_LANGS: CONTENT_LANGS,
                              CONTENT_CAP: CONTENT_CAP,
                              snippet: snippet, normKanaQ: normKanaQ,
                              formSpanMatch: formSpanMatch,
                              contentFormMatch: contentFormMatch,
                              dialQueryFull: dialQueryFull, dialCollect: dialCollect,
                              RESULT_GROUPS: RESULT_GROUPS, dialGroupHTML: dialGroupHTML,
                              loadShards: loadShards, shardResOk: shardResOk };   // U385（C641）
}
