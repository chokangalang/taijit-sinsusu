// entry.js — 詳細頁渲染（PLAN_WEBSITE W1.5）
// 三區塊：(a) 現代化對照（POJ＋日文中譯）、(b) 原冊數位化（照印）、(c) 原冊書影 crop
// W1.5：上一條/下一條導覽（鍵盤 ←→）
// C324（M050 場 2）：團隊模式（鑰匙）＋雙擊編輯直送 `/api/feedback` ＋疊加層
// 資料：data/entries/{page}.json（一頁一檔，DESIGN_SEARCH §6.1；entries[id] 取條目，含 prev/next）
//      ＋ data/opsrc/{page}.json（團隊模式才抓；產 op 用的 v2 原值，見 export_site_data.py）
'use strict';

const $ = s => document.querySelector(s);
// 圖床基底（PLAN_WEBSITE 裁決 5／S0）：R2 公開網址；空字串＝退回站內 img/（git 圖）。
// C324（定案 §二 15）：`LOCAL` 旗標退場，本機圖床分支一併拿掉——`圖床伺服器.bat` 同批移除，
//   留著那個判斷式只會讓 localhost 預覽去抓一個已經沒人在服務的 img/。
const R2_BASE = 'https://pub-71b2d9166d2e4a9aa42c76a5f89a94a2.r2.dev/';
const IMG_BASE = R2_BASE || 'img/';

// ══ C324：團隊模式與 op 白名單（M050 定案 §二 3／4／12、§四 場 2 之 3）══════════
// 一把型鑰匙、無特權角色（站主亦同）。`TEAM.on` 取代舊的 `LOCAL`。
// ⚠ **鑰匙不賦予直接發布或繞過驗證的權力**（定案 §二 3）：它只讓伺服器蓋 `role='team'`，
//   送出的 op 照樣要過每小時工作的驗證器與 export gate 才寫得進 canonical。
const TEAM = { on: false, name: '', token: '', reviewer: false };   // C597：reviewer＝/api/team 回 reviewer:true
let TEAM_REVIEWER_SEEN = false;          // C597：最近一次 teamCheck 看到的 reviewer 旗（teamBoot 據此設 TEAM.reviewer）
const TEAM_KEY = 'tjss_team_token';

// 產 op 用的 v2 原值（`data/opsrc/{page}.json`）；抓不到＝整頁退描述模式。
let OPSRC = null;

// ⚠ **本戳與 `website/build/export_site_data.py` 的 `PATH_SYNTAX_VERSION` 必須相等**；
//   下面兩張形狀表必須逐項等於 `review_live/feedback_daily.py` 的 `OP_LEAF_SHAPES`／
//   `OP_TOKEN_SHAPES`（**那一份是驗證器、是單一真相**，本表只是瀏覽器端的前置篩）。
//   三份由 `website/build/test_op_syntax.py` 機械對版——照定案 §三「path 互轉 JS／Python
//   各一份、無法單一來源 ⇒ 設同步戳」之處置（體例同 `AN_DOM_SYNC`）。
//   **改任一邊必同批改另外兩邊並 bump 戳。**
const PATH_SYNTAX_VERSION = 'C426';  // C426（M065 第 8 件）：白名單加 head.dial、opsrc 加 dial（C338：gr／jr、拿掉 .c 葉）
const OP_LEAF_SHAPES = [            // 葉型：old/new＝整個字串葉值（帶注音的三種文字葉另收整葉型，見 WHOLE_LEAF_SHAPES）
  ['head', 'kanji'],
  ['head', 'sep', '#'],
  ['head', 'dial'],
  ['senses', '#', 'gloss', 'jp'],
  ['senses', '#', 'gloss', 'ruby', '#', 'k'],
  ['senses', '#', 'examples', '#', 'tw'],
  ['senses', '#', 'examples', '#', 'jp'],
  ['senses', '#', 'examples', '#', 'jp_ruby', '#', 'k'],
];
const OP_TOKEN_SHAPES = [           // token 型：old/new＝整個假名 token 物件，鍵組不增不減
  ['head', 'kana', '#'],
  ['senses', '#', 'examples', '#', 'tw_ruby', '#'],
];

// 'senses[0].examples[1].tw' → ['senses',0,'examples',1,'tw']
function pathToArr(s) {
  const out = [];
  for (const seg of String(s || '').split('.')) {
    const m = /^([A-Za-z_]\w*)((?:\[\d+\])*)$/.exec(seg);
    if (!m) return null;
    out.push(m[1]);
    for (const b of (m[2].match(/\d+/g) || [])) out.push(parseInt(b, 10));
  }
  return out;
}
function shapeMatch(arr, shapes) {
  for (const sh of shapes) {
    if (sh.length !== arr.length) continue;
    let ok = true;
    for (let i = 0; i < sh.length; i++) {
      if (sh[i] === '#') {
        if (!(Number.isInteger(arr[i]) && arr[i] >= 0)) { ok = false; break; }
      } else if (arr[i] !== sh[i]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
// → 'leaf'｜'token'｜''（空＝不在白名單，只能走描述模式）
function opKind(pathStr) {
  const arr = pathToArr(pathStr);
  if (!arr) return '';
  if (shapeMatch(arr, OP_TOKEN_SHAPES)) return 'token';
  if (shapeMatch(arr, OP_LEAF_SHAPES)) return 'leaf';
  return '';
}

// 顯示層調記：`display_tn`（export_site_data.py）的 JS 對應——第1調（非鼻音）不標。
// ⚠ 疊加層要把 token 型 op 的新值畫回站面，就得自己算這個字串（站面上的 `tn` 是算過的結果）。
function tnOf(tok) {
  const tn = String((tok && tok.tone) || '') + ((tok && tok.nasal) ? 'n' : '');
  return tn === '1' ? '' : tn;
}
function tokDisp(tok) {
  return String((tok && tok.k) || '') + tnOf(tok);
}

// 渲染層 → v2 槽位的掛鉤屬性（editor 與疊加層共用同一組）。
//   data-v2 ＝該元素承載的 v2 文字葉路徑；data-rb ＝該元素內 ruby 陣列的 v2 路徑；
//   data-rbk＝該 ruby 陣列的 op 型別（token／leaf）；帶 ruby 的單位另掛 data-ri＝陣列索引。
function v2Attr(leafPath, rubyPath, rubyKind) {
  let s = ` data-v2="${esc(leafPath)}"`;
  if (rubyPath) s += ` data-rb="${esc(rubyPath)}" data-rbk="${esc(rubyKind || 'leaf')}"`;
  return s;
}

function ellipCenter(s) {
  // fid14（2026-07-13 裁決）：U+2026「…」為文學/一般文本正字（非 ⋯ 數學符號），依中文排版慣例顯示置中；
  // 僅顯示層以 .ellip 上抬，底本字元不動。輸入須為已 esc 之字串（… 非 HTML 特殊字元，安全）。
  return s.indexOf('\u2026') < 0 ? s : s.replace(/\u2026+/g, m => `<span class="ellip">${m}</span>`);
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// 組字式（IDS）判定：⿰⿱⿸… 起首＝原書合字無碼位（J50 D5 2026-07-14 夥伴回饋 fid18/20）
function isIdsUnit(s) {
  s = String(s || '');
  if (s.length < 2) return false;
  const c = s.codePointAt(0);
  return c >= 0x2FF0 && c <= 0x2FFF;
}

// 缺字底字（J50 D5）：□／IDS 合字→POJ 音節；rubyModern／twModernHTML／zhHTML 共用＝三處同一底字（M062-2）
function pjBase(u, poj) {
  return (u === '□' || isIdsUnit(u)) ? `<span class="pjsub">${esc(poj)}</span>` : esc(u);
}

// IDS 感知字位切分——照 `validate_v2._kunit`（單一真相；export `ksplit` 亦取它）移植：
//   ⿲⿳ 吃 3 個部件、其餘 ⿰–⿻ 吃 2 個，部件可巢狀。M062-2：中譯標記 `t` 是整個詞（之□、門⿵門丨），
//   要逐字位對 POJ 音節。test_zh_tw_sync 對全站中譯標記比對本支與 Python klen 的字位數。
function kunits(s) {
  s = String(s || '');
  const cps = Array.from(s);
  const eat = i => {
    if (i >= cps.length) return i;
    const c = cps[i].codePointAt(0);
    if (c === 0x2FF2 || c === 0x2FF3) { i += 1; for (let k = 0; k < 3; k++) i = eat(i); return i; }
    if (c >= 0x2FF0 && c <= 0x2FFB) { i += 1; for (let k = 0; k < 2; k++) i = eat(i); return i; }
    return i + 1;
  };
  const out = [];
  let i = 0;
  while (i < cps.length) {
    const j = eat(i);
    out.push(cps.slice(i, j).join(''));
    i = j;
  }
  return out;
}

// 全 □（殘字）表頭：主位改顯 POJ（2026-07-12 夥伴回饋；與 app.js 同規）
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

// 混合缺字：□ 逐位以對應 POJ 音節取代（□□哭 → āuⁿ āuⁿ 哭）；kanji_units＝IDS 感知字位
function mixKanjiParts(units, poj) {
  if (!units || units.indexOf('□') < 0) return null;
  if (units.every(u => u === '□' || u === '々')) return null;
  const syls = String(poj || '').split(/-+/).filter(Boolean);
  if (!syls.length || syls.length !== units.length) return null;
  return units.map((u, i) => u === '□' ? { t: syls[i], pj: true } : { t: u, pj: false });
}
function mixHTML(parts) {
  return parts.map(x => x.pj ? `<span class="pjsub">${esc(x.t)}</span>` : esc(x.t)).join('');
}

// ── ruby 渲染 ───────────────────────────────────────────
function annBox(cls, attr, base, ann, extra) {
  return `<span class="rb ${cls}"${attr}${extra || ''}><span class="ann">${ann}</span>${base}</span>`;
}

// C324：`ri`＝該 ruby 在 v2 陣列裡的索引。**為什麼推得出來**：`attach_ruby`（export）以單一
//   指標依序消耗 ruby 陣列 ⇒ 文件序第 n 個帶 `r` 的單位恰為 `ruby[n]`；未掛完的只會留在尾端，
//   不會插隊。⚠ 只有掛著 `data-rb` 的宿主裡這個索引才有意義（參照槽等處是別的陣列）。
function riAttr(ri) {
  return (typeof ri === 'number' && ri >= 0) ? ` data-ri="${ri}"` : '';
}

function rubyOrig(unit, ri) {
  if (!unit.r) return ellipCenter(esc(unit.u));
  const r = unit.r;
  let rt = esc(r.k) + (r.tn ? `<sup class="tn">${esc(r.tn)}</sup>` : '');
  let cls = r.lang === 'tw' ? 'tw' : 'jp';
  let attr = '';
  let base = esc(unit.u);
  if (r.ed) {
    rt += '*';
    attr = ` title="校訂：${r.ed.corr ? esc(r.ed.corr) + '｜' : ''}${esc(r.ed.note)}"`;
    cls += ' ed';
  }
  if (r.orig) {                        // 173rd：校改存印（底本已依裁決校改；＊ 的鏡像機制）
    if (r.orig.at === 'kana') rt += '†'; else base += '<sup class="em">†</sup>';
    attr = ` title="校改存印：原印面「${esc(r.orig.was)}」｜${esc(r.orig.note)}"`;
    cls += ' emend';
  }
  return annBox(cls, attr, base, rt, riAttr(ri));
}

function rubyModern(unit, ri) {
  if (!unit.r) return ellipCenter(esc(unit.u));
  const r = unit.r;
  if (r.poj == null) return esc(unit.u);      // 日文振假名：現代區不注（待中譯）
  let rt = esc(r.poj) + (r.star ? '*' : '');
  let attr = '';
  if (r.star) attr = ` title="採校訂值（見原冊區＊註）"`;
  else if (r.uncertain) attr = ` title="原書調記留空，調待考"`;
  const cls = 'poj' + (r.uncertain ? ' unc' : '') + (r.star ? ' ed' : '');
  // 缺字底字：□／IDS 合字→POJ 音節（ruby 照印保留；原冊視圖 rubyOrig 不動；J50 D5）
  const base = pjBase(unit.u, r.poj);
  return annBox(cls, attr, base, rt, riAttr(ri));
}

function unitsHTML(units, modern) {
  // 註／日釋內參照連結（2026-07-12 夥伴回饋；兩區共標）。
  // M033（C274）：**相鄰同 ref 之單位併成單一 <a>**——多字段參照（荖藤 型）export 端逐格掛 ref，
  // 若逐格各包一個 <a>，畫面上會是兩個並排的連結而非一個詞。單字案（連續長度 1）輸出與舊制逐字相同。
  const arr = units || [];
  const parts = [];
  let i = 0;
  let rc = 0;                                // C324：已掛載 ruby 數＝下一個單位的 v2 陣列索引
  const one = u => {
    const ri = u.r ? rc++ : -1;              // ⚠ 兩條分支共用同一個計數器＝維持文件序
    return modern ? rubyModern(u, ri) : rubyOrig(u, ri);
  };
  while (i < arr.length) {
    const u = arr[i];
    if (!u.ref) {
      parts.push(one(u));
      i += 1;
      continue;
    }
    let inner = '';
    let j = i;
    while (j < arr.length && arr[j].ref === u.ref) {
      inner += one(arr[j]);
      j += 1;
    }
    if (parts.length && parts[parts.length - 1] === 'ー') {
      inner = parts.pop() + inner;         // 前一個裸 ー 併入連結
    }
    parts.push(`<a class="reflink" href="entry.html?id=${encodeURIComponent(u.ref)}" title="前往參照條目">${inner}</a>`);
    i = j;
  }
  return parts.join('');
}

// M062-2：中譯標記 `{台文|POJ}` 的底字。標記是整個詞＝逐字位走 pjBase（與日釋現代化區同一底字）；
//   □／IDS 字位取對應 POJ 音節（之□ chi-bai → 之 bai）。字位數與音節數對不上時整段改 POJ，
//   寧可少一個漢字也不出破字。不含 □／IDS 的標記原樣輸出（與改前逐字相同）。
function zhMarkBase(t, poj) {
  const parts = kunits(t);
  if (!parts.some(p => p === '□' || isIdsUnit(p))) return esc(t);
  const syls = String(poj || '').split(/[-\s]+/).filter(Boolean);
  if (syls.length !== parts.length) return `<span class="pjsub">${esc(poj)}</span>`;
  return parts.map((p, i) => pjBase(p, syls[i])).join('');
}

function zhHTML(zh, units) {
  // 中譯內台文引用：zh_units 有 poj 的段落渲染 POJ ruby（export parse_zh 產）
  // 帶 ref＝可解析的參照詞 → 超連結（2026-07-12 夥伴回饋）
  if (!units) return esc(zh);
  return units.map(u => {
    if (u.poj == null) return esc(u.t);
    let h = annBox('poj', '', zhMarkBase(u.t, u.poj), esc(u.poj));
    if (u.ref) h = `<a class="reflink" href="entry.html?id=${encodeURIComponent(u.ref)}" title="前往參照條目">${h}</a>`;
    return h;
  }).join('');
}

function twModernHTML(items) {
  return (items || []).map(it => {
    if (it.poj == null) return esc(it.u);
    let cls = 'poj' + (it.fromHead ? ' fh' : '') + (it.uncertain ? ' unc' : '');
    let attr = it.fromHead ? ' title="由標頭字補回（原書作ー）"' : '';
    if (it.star) attr = ' title="採校訂值（見原冊區＊註）"';
    if (it.uncertain && !attr) attr = ' title="原書調記留空，調待考"';
    // 缺字底字：□／IDS 合字→POJ 音節（ruby 照印保留；2026-07-12 夥伴回饋＋J50 D5）
    const base = pjBase(it.u, it.poj);
    return annBox(cls, attr, base, esc(it.poj) + (it.star ? '*' : ''));
  }).join('');
}

function headKanaHTML(head) {
  // C324：每個假名 token 包一層 `.kt`（帶 v2 索引），token 之間的分隔包一層 `.ksep`
  //   ——音節編輯器與 `head.sep[i]` 切換鈕都靠這兩個索引定位（定案 §四 場 2 之 3）。
  //   ⚠ 對一般讀者是零視覺變化（span 不帶樣式），但 DOM 變了 ⇒ 站面要實看一次。
  let out = '';
  const ks = head.kana || [];
  for (let i = 0; i < ks.length; i++) {
    const t = ks[i];
    let one = esc(t.k) + (t.tn ? `<sup class="tn">${esc(t.tn)}</sup>` : '');
    if (t.orig && t.orig.at !== 'kanji') {   // 173rd：head 校改存印（遊 J150-9／窩 J150-16）；M019：at=kanji 者 † 改掛漢字（見 headKanjiHTML；p0127-1-04 換審→換蕃 曾掛錯到假名）
      one += `<sup class="em" title="校改存印：原印面「${esc(t.orig.was)}」｜${esc(t.orig.note)}">†</sup>`;
    }
    out += `<span class="kt" data-kt="${i}">${one}</span>`;
    if (i >= ks.length - 1) continue;
    // ⚠ 站面只分得出 `--` 與「不是 --」（export `head_view` 把 '-'／'|'／'' 壓成空格）
    //   ⇒ 切換鈕的 `old` 一律取自 `opsrc.sep[i]`，不從這裡讀。
    const body = (t.sep === '--') ? '--' : (t.sep ? ' ' : '');
    out += `<span class="ksep" data-ksep="${i}">${body}</span>`;
  }
  return out;
}

const CIRC = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
function markerOf(sense, i, total) {
  if (sense.marker) return sense.marker;
  return total > 1 ? (CIRC[i] || String(i + 1)) : '';
}

// ── 校對模式：原值萃取（供編輯面板 prefill 與 feedback.before） ──
function textOfUnits(units) {
  return (units || []).map(u => u.u).join('');
}
function rubyDump(units, modern) {
  const parts = [];
  for (const u of units || []) {
    if (!u.r) continue;
    if (modern) {
      if (u.r.poj != null) parts.push(`${u.u}=${u.r.poj}`);
    } else {
      parts.push(`${u.u}=${u.r.k}${u.r.tn || ''}`);
    }
  }
  return parts.join('、');
}
function twModernDump(items) {
  return (items || []).filter(it => it.poj != null)
    .map(it => `${it.u}=${it.poj}`).join('、');
}
function origAttr(text, ruby) {
  const v = ruby ? (text + '\n[注音] ' + ruby) : text;
  return ` data-orig="${esc(v)}"`;
}
function editAttr(path) {
  // M050 場 1（定案 §四 場 1 工項 3）：**永遠**輸出 `data-edit`，不再只給 localhost。
  // why：批注錨點 `placeMarkers` 靠它定位，而批注是給所有讀者看的；原本非 LOCAL 回空字串
  //   ⇒ 線上永遠找不到錨點元素、每一則都退成行尾記號。
  // ⚠ 射程只到「屬性出不出」：雙擊進 `#editbox` 那條路自 C324 起由**團隊鑰匙**守著
  //   （`TEAM.on`；場 2 依定案 §二 3 換制），故對一般讀者**行為零變化**。
  return ` data-edit="${esc(path)}"`;
}

// ── 三區塊 ──────────────────────────────────────────────
function blockImages(e) {
  const hasCrops = e.crops && e.crops.length;
  if (!hasCrops && !e.page_image) return '';
  const imgs = hasCrops ? e.crops.map(n =>
    `<img src="${IMG_BASE}crops/${esc(n)}.webp" alt="${esc(n)}" loading="lazy" data-zoom="${IMG_BASE}crops/${esc(n)}.webp">`
  ).join('') : '';
  const crossNote = (hasCrops && e.cross)
    ? `<div class="src">（本條目跨${esc(e.cross.to || '段')}，接續欄書影已列於末端）</div>` : '';
  const cropsDesc = (e.crops || []).join('、')
    + (e.cross ? `｜跨${e.cross.to || '段'}接續` : '')
    + `（掃描頁 ${e.page}・第${e.seg_num || ''}排・欄${(e.cols || []).join('–')}）`;
  // C324：舊「本機校對」鈕（LOCAL）改為團隊鈕。`crops` 不在 op 白名單內
  //   ⇒ 它一律走描述模式，這是設計內、不是退化（切圖問題本來就不是「改某個欄位的值」）。
  const proofBtn = (TEAM.on && hasCrops)
    ? `<button class="reportbtn proofbtn" data-edit="crops" data-orig="${esc(cropsDesc)}" title="回報切圖問題（缺欄、切偏、順序等）">切圖問題</button>` : '';
  const locStr = e.seg_num
    ? `掃描頁 ${esc(e.page)}・第${esc(String(e.seg_num))}排 欄${esc((e.cols || []).join('–'))}`
    : `掃描頁 ${esc(e.page)}`;
  return `<section class="card imgcard">
    <h2>原冊書影<button class="reportbtn" data-block="原冊書影">回報錯誤</button>${proofBtn}</h2>
    ${imgs ? `<div class="strips">${imgs}</div>` : ''}${crossNote}
    <div class="tools"><a href="${IMG_BASE}pages/${esc(e.page_image)}.webp" data-zoom="${IMG_BASE}pages/${esc(e.page_image)}.webp">看整頁書影</a>
    　<span class="src">${locStr}</span></div>
    <div class="src">原冊圖檔來源：<a href="https://das.nlpi.edu.tw/" target="_blank" rel="noopener">國立公共資訊圖書館 數位典藏服務網</a></div>
  </section>`;
}

// 本義項的行內參照（ref.sense_i＝本義項；舊資料以 r.senses＝圈碼對應）——senseHTML 與 collectOrig 共用
function senseRefs(e, i, mk) {
  return ((e && e.refs) || []).map((r, ri) => ({ r, ri }))
    .filter(x => (typeof x.r.sense_i === 'number' ? x.r.sense_i === i : x.r.senses && x.r.senses === mk));
}
// 參照槽之原冊層純文字（照 refLineInner 非現代化分支：槽前註＋＝〔…〕；槽後註不含——orig.was 只記到槽為止）
function refPrintText(r) {
  const pre = r.pre_note ? `（${r.pre_note}）`
            : ((r.note && r.note_pos === 'before') ? `（${r.note}）` : '');
  const inNote = (r.note && r.note_pos === 'in') ? r.note : '';
  return `${pre}＝〔${textOfUnits(r.kanji)}${inNote}〕`;
}

function senseHTML(s, i, total, modern, zhStatus, e) {
  const mk = markerOf(s, i, total);
  const base = `senses[${i}]`;
  const srefs = senseRefs(e, i, mk);
  let gloss;
  let gemAfterRefs = '';
  if (!modern) {
    // M030：gloss 級文字校改存印（SCHEMA_V2 §orig 文字級擴至 gloss）——只標原冊數位化層，現代化層不標
    const gem = (s.orig && s.orig.at === 'jp')
      ? `<sup class="em" title="校改存印：原印面「${esc(s.orig.was)}」｜${esc(s.orig.note)}">†</sup>` : '';
    // C368 病灶：純參照釋義（`（漳）＝〔販賣〕`）export 後 gloss 為空、本文落在 refs[]
    //   ⇒ † 掛在空 gloss 上會跑到參照前面；改掛在行內參照之後。其餘型（gloss 有字）不動。
    const pureRef = !(s.gloss || []).length && srefs.length;
    if (pureRef) gemAfterRefs = gem;
    gloss = `<span class="gloss"${editAttr(base + '.gloss')}${v2Attr(base + '.gloss.jp', base + '.gloss.ruby', 'leaf')}${origAttr(textOfUnits(s.gloss), rubyDump(s.gloss, false))}>${unitsHTML(s.gloss, false)}${pureRef ? '' : gem}</span>`;
  } else if (s.zh) {
    gloss = `<span class="zh"${editAttr(base + '.zh')}${origAttr(s.zh, '')}>${zhHTML(s.zh, s.zh_units)}</span>`;
  } else if ((s.gloss || []).length) {
    gloss = `<span class="pending">中文翻譯建置中——原文暫列：</span>` +
      `<span class="gloss"${editAttr(base + '.gloss_modern')}${v2Attr(base + '.gloss.jp', base + '.gloss.ruby', 'leaf')}${origAttr(textOfUnits(s.gloss_modern), rubyDump(s.gloss_modern, true))}>${unitsHTML(s.gloss_modern, true)}</span>`;
  } else {
    gloss = '';                    // 原書無釋義（直接用例，如 百）：不顯示建置中
  }
  const notes = (s.notes || []).map((n, ni) => {
    const useZh = modern && n.zh;               // sense 註中譯疊加（2026-07-09 裁決；比照 refs note_zh）
    const uu = modern ? (n.units_modern || n.units) : n.units;   // 現代化區：台文註帶 POJ（2026-07-11 回饋）
    const body = useZh ? zhHTML(n.zh, n.zh_units) : unitsHTML(uu, modern);
    const orig = useZh ? origAttr(n.zh, '') : origAttr(textOfUnits(uu), rubyDump(uu, modern));
    return `<span class="notein"${editAttr(base + `.notes[${ni}]`)}${orig}>${body}</span>`;
  }).join('');
  // sense 級參照內嵌：ref.sense_i＝本義項者直接放行內（2026-07-12 使用者補裁：不另立參照行）
  // r.senses＝目標圈碼（亦①、欲②④）→ 行內 chip 顯示
  const inrefs = srefs
    .map(x => {
      const p = refLineInner(x.r, x.ri, modern, (e && e.head && e.head.dial) || '');
      const sn = x.r.senses ? `<span class="chip">${esc(x.r.senses)}</span>` : '';
      return `<span class="refin">${p.body}${sn}${p.nt}</span>`;
    }).join('');
  const exs = (s.examples || []).map((x, xi) => {
    const ep = base + `.examples[${xi}]`;
    if (!modern) {
      const orig = textOfUnits(x.tw) + '＝' + textOfUnits(x.jp);
      const rb = [rubyDump(x.tw, false), rubyDump(x.jp, false)].filter(Boolean).join('；');
      const em = f => (x.orig && x.orig.at === f)   // 194th J194-9：文字級校改存印（欄整段校改）
        ? `<sup class="em" title="校改存印：原印面「${esc(x.orig.was)}」｜${esc(x.orig.note)}">†</sup>` : '';
      // C324：`tw_ruby` 是 **token 型** op（整個假名 token）、`jp_ruby` 是葉型（k／c 各一葉）
      //   ——兩者在白名單裡本來就不同型，掛在元素上才不必在編輯器裡重猜。
      return `<div class="example"${editAttr(ep)}${origAttr(orig, rb)}>` +
             `<span class="tw"${v2Attr(ep + '.tw', ep + '.tw_ruby', 'token')}>${unitsHTML(x.tw, false)}${em('tw')}</span>` +
             `<span class="eqsign">＝</span>` +
             `<span class="jp"${v2Attr(ep + '.jp', ep + '.jp_ruby', 'leaf')}>${unitsHTML(x.jp, false)}${em('jp')}</span></div>`;
    }
    const zh = x.zh
      ? `<span class="zhline">${zhHTML(x.zh, x.zh_units)}</span>`
      : `<span class="pending">翻譯建置中</span>`;
    const orig = textOfUnits(x.tw_modern) + '＝' + (x.zh || '（翻譯建置中）');
    // C420（M065 §二.4① 末句、純畫面）：現代卡台語例句行掛 `data-v2m`＝該例句的 v2 前綴，
    //   讓疊加層（`modernEls`）把同一筆 `…examples[j].tw`／`tw_ruby[k]` 修正的「校對中」也掛到這一行。
    //   ⚠ 刻意**不用 `data-v2`**：`describeSlot` 拿 `data-v2` 判斷開哪種編輯框，掛上去會讓現代卡雙擊改開原冊葉的框。
    return `<div class="example"${editAttr(ep + '.modern')}${origAttr(orig, twModernDump(x.tw_modern))}><span class="tw" data-v2m="${esc(ep)}">${twModernHTML(x.tw_modern)}</span>` +
           `<span class="eqsign">＝</span>${zh}</div>`;
  }).join('');
  // M032：標記級校改存印（SCHEMA_V2 §orig 標記級；首例 p0163-2-07）——只標原冊數位化層；印面無標記時 was 為 null → 顯示「（無）」
  const mkEm = (!modern && s.orig_marker)
    ? `<sup class="em" title="校改存印：原印面「${esc(origWasText(s.orig_marker))}」｜${esc(s.orig_marker.note)}">†</sup>` : '';
  return `<div class="sense">${mk ? `<span class="marker">${esc(mk)}${mkEm}</span>` : mkEm}${gloss}${notes}${inrefs}${gemAfterRefs}${exs}</div>`;
}
function origWasText(o) {               // M032：標記級 orig 之 was 可為 null（印面無標記）
  return (o && o.was != null && o.was !== '') ? o.was : '（無）';
}

function refUnitsModernHTML(units) {
  // fid9（2026-07-13 裁決）：參照現代化 POJ 疊字補連字號。□ 缺字底字＝裸 POJ；
  // 連續 tw-POJ □ 之間於底字尾插連字號（aⁿ-aⁿ），真漢字底字不動。
  const arr = units || [];
  const isBP = u => u.u === '\u25a1' && u.r && u.r.poj != null && (u.r.lang === 'tw' || u.r.lang == null);
  const parts = arr.map((u, i) => {
    if (isBP(u) && i + 1 < arr.length && isBP(arr[i + 1])) {
      const r = u.r;
      const rt = esc(r.poj) + (r.star ? '*' : '');
      const attr = r.star ? ' title="\u63a1\u6821\u8a02\u503c\uff08\u898b\u539f\u518a\u5340\uff0a\u8a3b\uff09"' : (r.uncertain ? ' title="\u539f\u66f8\u8abf\u8a18\u7559\u7a7a\uff0c\u8abf\u5f85\u8003"' : '');
      const cls = 'poj' + (r.uncertain ? ' unc' : '') + (r.star ? ' ed' : '');
      const base = `<span class="pjsub">${esc(r.poj)}-</span>`;
      return annBox(cls, attr, base, rt);
    }
    return rubyModern(u);
  });
  // U237\uff08C457\uff1b\u7ad9\u4e3b M069_X2 \u88c1\uff09\uff1a\u53c3\u7167\u69fd\u591a\u76ee\u6a19\u9010\u6bb5\u9023\u7d50\u2014\u2014\u76f8\u9130\u540c `u.ref` \u4e4b\u55ae\u4f4d\u4f75\u6210\u55ae\u4e00 <a>\uff08\u540c unitsHTML\uff09\u3002
  //   \u6709\u6574\u69fd r.target \u7684\u69fd export \u4e0d\u639b\u55ae\u4f4d ref\uff1d\u4e0d\u6703\u5de2\u72c0\u9023\u7d50\u3002\u7121 ref \u4e4b\u69fd\u8f38\u51fa\u8207\u6539\u524d\u9010\u5b57\u76f8\u540c\u3002
  let out = '';
  for (let i = 0; i < arr.length;) {
    const ref = arr[i].ref;
    if (!ref) { out += parts[i]; i += 1; continue; }
    let inner = '';
    let j = i;
    while (j < arr.length && arr[j].ref === ref) { inner += parts[j]; j += 1; }
    out += `<a class="reflink" href="entry.html?id=${encodeURIComponent(ref)}" title="\u524d\u5f80\u53c3\u7167\u689d\u76ee">${inner}</a>`;
    i = j;
  }
  return out;
}

function refLineInner(r, ri, modern, headDial) {
  const units = modern ? r.kanji_modern : r.kanji;
  // 參照註三型位置（批次二 2026-07-12 J-B2-5／R04·R11 裁決）：in＝括弧內（百）、before＝槽前（閑）、after＝槽後（攬々）
  const noteHTML = (modern && r.note_zh) ? zhHTML(r.note_zh, r.note_zh_units)
                 : (r.note ? esc(r.note) : '');
  // M015 B（C273rd）：槽前註改由 refs.pre_note／pre_note_zh 承載（不論是否腔口白名單），與 note 分兩軸。
  // 現代化視圖＝dial 已升表頭者不前綴（rid 115），否則前綴 pre_note_zh‖pre_note；原冊視圖＝一律照印 pre_note。
  // 無 pre_note 之舊資料（站面尚未重出者）仍走下方 before 分支＝退路，不因先上碼後重出而掉字。
  // before 型之既有 note_zh 即該槽前註之中譯（A 案時期槽前註佔 note 格所致）＝遷 pre 軸時一併帶過來，
  // 否則已上站之 225 筆會由「（同安腔）」退回照印「（同）」。待 W2 補 pre_note_zh 後該欄優先。
  const preZh = r.pre_note_zh || (r.note_pos === 'before' ? r.note_zh : '');
  const preZhUnits = r.pre_note_zh ? r.pre_note_zh_units
                   : (r.note_pos === 'before' ? r.note_zh_units : null);
  const preHTML = r.pre_note
    ? ((modern && preZh) ? zhHTML(preZh, preZhUnits) : esc(r.pre_note))
    : '';
  let inner = `〔${modern ? refUnitsModernHTML(units) : unitsHTML(units, false)}${(noteHTML && r.note_pos === 'in') ? `<span class="src">${noteHTML}</span>` : ''}〕`;
  if (r.target) {                          // 參照超連結（2026-07-12 夥伴回饋；查無目標不連）
    inner = `<a class="reflink" href="entry.html?id=${encodeURIComponent(r.target)}" title="前往參照條目">${inner}</a>`;
  }
  let body = `＝${inner}`;                 // 照印呈現（2026-07-09 fid=3 裁決）
  let nt = '';
  // 槽前註軸（M015 B）：腔口已升表頭（2026-07-25 rid 115）者現代化視圖不前綴；原冊視圖照印
  // 是否已升表頭＝比對本條目 head.dial 與槽前註原文（M015 B 刻意不新增旗、也不借 r.dial——
  // r.dial 屬 note 軸，中譯線條文以它決定不產 note_zh，借用會讓 in-note 說明被連坐跳過不譯）。
  const preUp = !!r.pre_note && (r.dial === true || (!!headDial && r.pre_note === headDial));
  if (preHTML && !(modern && preUp)) {
    body = `<span class="src">（${preHTML}）</span>${body}`;
  }
  if (noteHTML && r.note_pos === 'before') {
    // before 型之 note ＝槽前註副本：pre_note 在時已由上段輸出，不重複；無者走此退路
    if (!preHTML && !(modern && r.dial)) body = `<span class="src">（${noteHTML}）</span>${body}`;
  } else if (noteHTML && r.note_pos === 'after') {
    nt = `<span class="src">（${noteHTML}）。</span>`;
  } else if (noteHTML && r.note_pos !== 'in') {
    nt = `<span class="src">（${noteHTML}）</span>`;
  }
  return { body: `<span${editAttr(`refs[${ri}]`)}${origAttr(textOfUnits(units), rubyDump(units, modern))}>${body}</span>`, nt };
}

function refsHTML(e, modern) {
  // 2026-07-12 使用者補裁：帶 sense_i 的參照一律行內（senseHTML），此處僅殘留無定位者（正常應為零）
  if (!e.refs || !e.refs.length) return '';
  const total = (e.senses || []).length;
  const markers = (e.senses || []).map((s, i) => markerOf(s, i, total));
  return e.refs.map((r, ri) => {
    if (typeof r.sense_i === 'number' && r.sense_i < total) return '';   // 已內嵌於該義項行
    if (r.senses && markers.indexOf(r.senses) >= 0) return '';           // 舊資料 marker 對應保險
    const p = refLineInner(r, ri, modern, (e.head && e.head.dial) || '');
    const sn = r.senses ? `<span class="chip">${esc(r.senses)}</span>` : '';
    return `<div class="refline"><span class="chip">參照</span>${p.body}${sn}${p.nt}</div>`;
  }).join('');
}

function collectEd(e) {
  // 收集本條目所有掛 ed 校訂疊加層的 ruby（fid7/13 2026-07-13：夥伴看不懂「*」→原冊區加可見圖例）
  const out = [];
  const scan = units => (units || []).forEach(u => { if (u && u.r && u.r.ed) out.push({ u: u.u, ed: u.r.ed }); });
  (e.senses || []).forEach(s => {
    scan(s.gloss);
    (s.notes || []).forEach(n => scan(n.units));
    (s.examples || []).forEach(x => { scan(x.tw); scan(x.jp); });
  });
  (e.refs || []).forEach(r => scan(r.kanji));
  (((e.head || {}).kana) || []).forEach(t => { if (t && t.ed) out.push({ u: t.k, ed: t.ed }); });  // head ed（J50-2）
  return out;
}
function collectOrig(e) {
  // 173rd：收集本條目所有掛 orig 校改存印層的 token（底本已依裁決校改，原印面存 was）
  const out = [];
  const scan = units => (units || []).forEach(u => {
    if (u && u.r && u.r.orig) out.push({ now: u.r.orig.at === 'kana' ? (u.r.k || '') + (u.r.tn || '') : u.u, orig: u.r.orig });
  });
  const nSense = (e.senses || []).length;
  (e.senses || []).forEach((s, si) => {
    scan(s.gloss);
    // M030：gloss 級文字校改存印。C368：純參照釋義 gloss 為空 ⇒ 現值退取本義項參照槽之照印文字
    //   （否則圖例寫成 原印面「（漳）＝【販賣】」→「」）
    if (s.orig) out.push({ now: textOfUnits(s.gloss)
      || senseRefs(e, si, markerOf(s, si, nSense)).map(x => refPrintText(x.r)).join(''), orig: s.orig });
    if (s.orig_marker) out.push({ now: markerOf(s, si, nSense),          // M032：標記級（原印面「（無）」→「①」）
                                  orig: Object.assign({}, s.orig_marker, { was: origWasText(s.orig_marker) }) });
    (s.notes || []).forEach(n => scan(n.units));
    (s.examples || []).forEach(x => {
      scan(x.tw); scan(x.jp);
      if (x.orig) out.push({ now: textOfUnits(x.orig.at === 'jp' ? x.jp : x.tw), orig: x.orig });  // 194th：文字級
    });
  });
  (e.refs || []).forEach(r => scan(r.kanji));
  const hu = ((e.head || {}).kanji_units) || [];
  (((e.head || {}).kana) || []).forEach((t, i) => {   // M019：at=kanji 者「現值」取第 i 個漢字單位（原為假名，圖例寫成 原印面「審」→「ホアヌ」）
    if (t && t.orig) out.push({ now: t.orig.at === 'kanji' ? (hu[i] || (e.head || {}).kanji || '') : t.k + (t.tn || ''), orig: t.orig });
  });
  return out;
}
function blockOriginal(e) {
  const total = (e.senses || []).length;
  const senses = (e.senses || []).map((s, i) => senseHTML(s, i, total, false, e.zh_status, e)).join('');
  const eds = collectEd(e);
  const edLegend = eds.length
    ? `<div class="ednote"><b>＊</b>＝校訂註（底本照印存真，另記有依據之音理校訂）：${eds.map(x => `${esc(x.u)}〔${esc(x.ed.note || x.ed.corr)}〕`).join('；')}</div>`
    : '';
  const ems = collectOrig(e);            // 173rd：校改存印圖例（與 ＊ 並列、語意相反不可混）
  const emLegend = ems.length
    ? `<div class="ednote"><b>†</b>＝校改存印（原冊誤植／漏印，底本已依裁決校改，原印面存記於此）：${ems.map(x => `原印面「${esc(x.orig.was)}」→「${esc(x.now)}」〔${esc(x.orig.note)}〕`).join('；')}</div>`
    : '';
  let idsLegend = '';                    // 合字圖例（J50 D5 fid20）：條目含組字式時說明記法
  try {
    if (/[\u2FF0-\u2FFF]/.test(JSON.stringify([(e.head || {}).kanji, e.senses]))) {
      idsLegend = '<div class="ednote">組字式（⿰⿸…起首）＝原書合字無 Unicode 碼位，依部件照印記錄；現代化行以 POJ 音節替代顯示</div>';
    }
  } catch (err) { /* noop */ }
  return `<section class="card" data-blockname="原冊數位化">
    <h2>原冊數位化（照印）<button class="reportbtn" data-block="原冊數位化">回報錯誤</button></h2>
    ${origHead(e)}${senses}${refsHTML(e, false)}${kanjiNotesHTML(e)}${edLegend}${emLegend}${idsLegend}
  </section>`;
}

// ══════════════════════════════════════════════════════════════════════════════
// M050 場 1（批注層 D）——發包單＝`協作規畫/M050_批注層四場定案_20260925.md` §二 5／6／7／8
// 卡名「做工á人批注」＝KB 既有名稱（§九 參數表）；夾在「POJ＋日文中譯」與「原冊數位化」之間；
// 無批注不渲染；`<details open>` 預設展開、摘要列帶計數、不記憶收攏狀態（§二 6）。
// 署名＝**卡標題本身**，每則不標個人（§二 7）⇒ 資料層的 `by` 不上畫面；每則只標最後核定日（§二 8）。
// 2026-10-13（操作者交辦第 6／7 點，已與站主談定）：團隊模式在批注卡上多「加注」「修改」兩種鈕，
//   送出後走快車道（每小時工作直接寫進 annotations/ 上站），站主事後在快車道後審表追認或撤回。
//   一般讀者畫面零變化（無批注仍不渲染、不出鈕）。
// C392（M062-1，站主改口）：團隊模式無批注時也不出卡（原本出一張空卡只為了放「加注」鈕，把本文往下擠），
//   「加注」鈕改放在「POJ＋日文中譯」卡的標題列（`blockModern` 呼 `annotAddBtn`）；鈕的 class／事件不變。
const annotAddBtn = () =>
  `<button type="button" class="anbtn anadd" title="先選取本文的文字（批注要掛在哪裡），再按這裡">加注</button>`;
function blockAnnots(e) {
  const an = e.annots || [];
  if (!an.length) return '';          // §二 6：無批注不渲染（團隊模式的加注鈕在 blockModern 標題列）
  const items = an.map((a, i) => {
    const n = i + 1;
    // 編號回跳（§四 場 1 工項 3）：列號連回本文記號，記號連回本列
    const back = a.path ? `<a class="anback" href="#${esc(a.nid)}-m" title="回到本文記號">${n}</a>`
                        : `<span class="anback off">${n}</span>`;
    const dt = a.date ? `<span class="andate">${esc(a.date)}</span>` : '';
    // C427（站主 M065 §二.3①）：團隊軟刪除＝送刪除件、快車道改 hidden、站主後審表可撤回
    const ed = TEAM.on
      ? `<button type="button" class="anbtn anedit" data-nid="${esc(a.nid)}" title="修改這則批注的文字或性質（快車道直接上站，站主事後追認）">修改</button>`
        + `<button type="button" class="anbtn andel" data-nid="${esc(a.nid)}" title="刪除這則批注（下一個整點下架；站主事後可在後審表撤回）">刪除</button>` : '';
    return `<li class="anitem" id="${esc(a.nid)}">${back}` +
           `<span class="ankind">${esc(a.kind)}</span>` +
           `<span class="antext">${esc(a.text)}</span>${dt}${ed}</li>`;
  }).join('');
  const add = TEAM.on ? annotAddBtn() : '';
  return `<section class="card annots" data-blockname="批注">
    <details open>
      <summary>做工á人批注<span class="ancnt">${an.length}</span>${add}</summary>
      <ul class="anlist">${items}</ul>
    </details>
  </section>`;
}

// 資料路徑 → DOM 落點。**為什麼需要這張表**（C321 逐處實測 `editAttr` 的呼叫面，非推想）：
//   `data-edit` 發出來的詞彙是**版面**的，批注的 `path` 是**資料**的，兩者不是同一組字串——
//   ・中譯住在現代化例句欄，其 `data-edit` 是 `…examples[j].modern`，資料路徑卻是 `…examples[j].zh`；
//     若改用「最長前綴」退讓，`senses[0].examples[1].zh` 會退到**原冊層**的 `senses[0].examples[1]`，
//     而該處的日文釋義字面常與中譯的引文同字（實例：p1006-2-09 的 jp 就是「斬鑪。」）
//     ⇒ 記號會插到原冊層的日文上，看起來還「成功」了。故用明表、不用前綴。
//   ・表頭各欄（`head.kanji`／`head.kana`／`head.poj`）在版面上共用同一個 `data-edit="head"`。
//
// ── C322 補第三欄〈宿主內範圍〉。實案＝p0092-1-06 記號落在台語原句「火油」的「油」後面 ──
//   ⚠ **不是**「`zh` 對不到 DOM 元素」：上表第一列當初就寫了 `zh` → `modern`，`querySelector`
//   找得到。真因是**找到的那個元素太大**——`<div class="example" data-edit="…modern">` 裡同時裝著
//   `<span class="tw">`（台語現代化行）與 `<span class="zhline">`（中譯行），而 `insertAfterQuote`
//   按文件序走文字節點，台語行排在中譯行前面 ⇒ 先撞到。2026-09-29 線上逐頁實測：該枚不只落錯行，
//   還落進了 ruby 注音盒的**底字**（`span.rb.poj` 之內）——底字是 `.ann` 的兄弟節點、不是它的後代，
//   所以下面那道 `.ann, rt` 過濾放它過（那是對的：底字本來就是本文）。
//   ⇒ 治法＝**先把搜尋範圍收窄到該欄自己的元素**，再搜 quote。
//   ⚠ 同批四枚裡 p1006-2-09 之所以沒出事，是「斬鑪」只在中譯出現、台語行是代用符「斬ー」
//   ＝**碰巧過的，不是設計上安全的**；不可拿它當「這條路沒問題」的證據。
//
// ⚠ **本表與 `website/build/export_site_data.py` 的 `ANNOT_DOM_SCOPE` 是同一件事的兩份**
//   （JS＝渲染端、Python＝驗收端）。照 M050 定案 §十一 對「path 互轉 JS／Python 各一份」的處置
//   ＝**改同步戳**：兩邊各帶一個戳，`test_export` 讀本檔原始碼斷言兩戳相等 ⇒ 漂移是機械可見的，
//   不是靠誰記得。**改本表必同時改那一支並 bump 兩邊的戳。**
// C427（站主 M065 §二.2）升戳：錨點擴到台語例句＝多三列（現代卡 `tw_modern`；原冊層 `tw`／`jp`）。
//   收窄寫 `:scope > .tw`＝只取例句 div 的**直接子** `.tw` 行——ruby 盒自己也帶 `rb tw` 類名，寫 `.tw` 會先撞到它。
const AN_DOM_SYNC = 'C427';
const AN_DOM_PATH = [
  // [資料路徑, DOM 宿主之 data-edit 值, 宿主內之範圍選擇器（null＝宿主自己就是該欄）]
  [/^(senses\[\d+\]\.examples\[\d+\])\.zh$/, '$1.modern', '.zhline'],
  [/^(senses\[\d+\]\.examples\[\d+\])\.tw_modern$/, '$1.modern', ':scope > .tw'],
  [/^(senses\[\d+\]\.examples\[\d+\])\.tw$/, '$1', ':scope > .tw'],
  [/^(senses\[\d+\]\.examples\[\d+\])\.jp$/, '$1', ':scope > .jp'],
  [/^head\.[A-Za-z_]\w*$/, 'head', null],
];
function annDomPath(path) {
  for (const [re, to, scope] of AN_DOM_PATH) {
    if (re.test(path)) return { sel: path.replace(re, to), scope: scope || null };
  }
  return { sel: path, scope: null };
}

// 在錨點元素內找 quote，把記號插在該字之後；ruby 注音盒（.ann）與 <rt> 內的文字不算
//（那是注音、不是本文；在注音裡命中會把記號插進假名中間）。
// ⚠ 注音盒的**底字**不在此列——它是 `.ann` 的兄弟節點、是本文，故放行（C322 覆核，行為不變）。
// C427：台語例句每個字是一個 ruby 盒（底字各自一個文字節點）⇒ 引文「較沒大」跨三個節點，
//   逐節點 indexOf 永遠找不到。改成把可接受的文字節點**連起來**找（`annLocate`，純函式、node 可測），
//   再回推落在哪個節點的哪個位置。`sup`（調號上標、校改 †、別則批注的記號數字）也不算本文。
//   引文結束在 ruby 盒底字的尾端時，記號放在**盒子後面**（放進盒內會被當成底字的一部分排版）。
function annLocate(texts, quote) {
  const q = String(quote || '');
  if (!q) return null;
  const k = texts.join('').indexOf(q);
  if (k < 0) return null;
  const end = k + q.length;
  let at = 0;
  for (let i = 0; i < texts.length; i++) {
    const len = texts[i].length;
    if (end > at && end <= at + len) return { i, off: end - at };
    at += len;
  }
  return null;
}
function insertAfterQuote(el, quote, sup) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement && n.parentElement.closest('.ann, rt, sup'))
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  const ns = [];
  let n;
  while ((n = w.nextNode())) ns.push(n);
  const hit = annLocate(ns.map(x => x.nodeValue), quote);
  if (!hit) return false;
  const node = ns[hit.i];
  const rest = node.splitText(hit.off);
  const box = node.parentElement && node.parentElement.closest('.rb');
  if (box && el.contains(box) && rest.nodeValue === '') box.parentNode.insertBefore(sup, box.nextSibling);
  else rest.parentNode.insertBefore(sup, rest);
  return true;
}

// 渲染後放記號（§二 5）：找到 quote → 插在字後；找不到／無 quote／`.gloss`（帶假名 ruby）→ 行尾。
// 錨點元素找不到者不放記號（該則仍在卡內列出）——export 已驗過 path，這裡走到就是版面與
// 上表脫節，寧可少一個記號也不要插到別的欄位上。
// 同一路徑在兩個卡都有 data-edit（表頭即是）時取**文件序第一個**＝現代化卡那一個。
// C322：宿主之內再收窄一層（見上表第三欄）。收窄不到＝該欄此刻沒渲染（例：中譯為「翻譯建置中」
//   時沒有 `.zhline`）⇒ 退行尾，而**不是**回頭在整個宿主裡搜——那正是 p0092 那一枚的成因。
function placeMarkers(e, root) {
  (e.annots || []).forEach((a, i) => {
    if (!a.path) return;
    const dp = annDomPath(a.path);
    const host = root.querySelector(`[data-edit="${dp.sel}"]`);
    if (!host) return;
    const scoped = dp.scope ? host.querySelector(dp.scope) : host;
    const sup = document.createElement('sup');
    sup.className = 'an';
    sup.id = a.nid + '-m';
    sup.innerHTML = `<a href="#${a.nid}" title="做工á人批注 ${i + 1}">${i + 1}</a>`;
    const atEnd = !a.quote || !scoped || host.classList.contains('gloss');
    // C427：退行尾時落在**收窄後那一欄**的尾端（台語行的記號不可跑到同一 div 裡中譯行的後面）
    if (atEnd || !insertAfterQuote(scoped, a.quote, sup)) (scoped || host).appendChild(sup);
  });
}


function blockModern(e) {
  const total = (e.senses || []).length;
  const senses = (e.senses || []).map((s, i) => senseHTML(s, i, total, true, e.zh_status, e)).join('');
  // 2026-07-17 站主裁示：區塊名「現代化對照」5 字自標題拿掉，只留「POJ＋日文中譯」
  //（data-block／data-blockname 內部值不動，修訂紀錄用語連續）
  // C392（M062-1）：團隊模式＋零批注時，「加注」鈕放在本卡標題列（批注卡不出）；其餘情形這裡是空字串
  const add = TEAM.on && !(e.annots || []).length ? annotAddBtn() : '';
  return `<section class="card" data-blockname="現代化對照">
    ${headStrip(e, false)}
    <h2>POJ＋日文中譯${add}<button class="reportbtn" data-block="現代化對照">回報錯誤</button></h2>
    ${senses}${refsHTML(e, true)}
  </section>`;
}

function navHTML(e) {
  // .lbl 文字在手機表頭條隱藏＝只留箭頭（68th 補2 站主回饋）；title/aria 保留語意
  const prev = e.prev
    ? `<a class="navbtn" id="navprev" href="entry.html?id=${encodeURIComponent(e.prev)}" title="上一條（鍵盤 ←）" aria-label="上一條">←<span class="lbl"> 上一條</span></a>`
    : `<span class="navbtn off">←<span class="lbl"> 上一條</span></span>`;
  const next = e.next
    ? `<a class="navbtn" id="navnext" href="entry.html?id=${encodeURIComponent(e.next)}" title="下一條（鍵盤 →）" aria-label="下一條"><span class="lbl">下一條 </span>→</a>`
    : `<span class="navbtn off"><span class="lbl">下一條 </span>→</span>`;
  return `<span class="nav">${prev}${next}</span>`;
}

// 表頭條（2026-07-17 版面改版：獨立表頭卡取消，融入第一個內容卡；
// 完整條目假名移到原冊數位化區 origHead，骨架條目 withKana=true 假名留在此）
function headStrip(e, withKana) {
  const h = e.head || {};
  const unc = h.poj_uncertain ? '<span class="unc" title="部分調記原書留空">ˀ</span>' : '';
  const kanaTxt = (h.kana || []).map(t => t.k + (t.tn || '') + (t.sep === '--' ? '--' : t.sep ? ' ' : '')).join('');
  const proofChip = TEAM.on
    ? `<span class="chip proof" title="團隊模式（${esc(TEAM.name)}）：雙擊任何文字段可直接修正">團隊模式</span>` : '';
  const skelChip = e.status === 'skeleton'
    ? '<span class="chip skel" title="表頭為機器辨識初稿，尚未精校">建置中</span>' : '';
  const blank = isBlankKanji(h.kanji);   // □ 表頭：POJ 主位、□ 退次要（2026-07-12）
  const hzAttrs = `${editAttr('head')}${v2Attr('head.kanji')}${origAttr(h.kanji + '｜' + kanaTxt + '｜' + h.poj, '')}`;
  // C333（U117）：骨架條目的假名畫在這裡、沒有 `origHead` ⇒ 原本不在任何 `[data-edit]` 裡，
  //   雙擊入口（`init` 的 `closest('[data-edit]')`）直接丟掉、音節編輯器開不起來。
  //   比照 `origHead` 給宿主掛 `data-edit="head"`（不掛 `data-v2`：音節槽由 `.kt` 定）。
  //   `.hz` 排在前面 ⇒ `placeMarkers` 取「文件序第一個」宿主仍落在 `.hz`，批注記號位置不變。
  const knAttrs = `${editAttr('head')}${origAttr(h.kanji + '｜' + kanaTxt + '｜' + h.poj, '')}`;
  const mix = blank ? null : mixKanjiParts(h.kanji_units, h.poj);
  const hzHTML = blank
    ? `<span class="hz pjhz"${hzAttrs}>${esc(h.poj)}${unc}</span><span class="dimk">${esc(h.kanji)}</span>`
    : `<span class="hz"${hzAttrs}>${mix ? mixHTML(mix) : esc(h.kanji_disp || h.kanji)}</span>`;
  return `<div class="entryhead">
    ${hzHTML}
    ${blank ? '' : `<span class="pj"${h.poj_star ? ' title="採校訂值（見原冊區＊註）"' : ''}>${esc(h.poj)}${h.poj_star ? '*' : ''}${unc}</span>`}
    ${dialHTML(h)}
    ${withKana ? `<span class="kn"${knAttrs}>${headKanaHTML(h)}</span>` : ''}${skelChip}${proofChip}
    <button class="reportbtn hd" data-block="表頭">回報錯誤</button>${commentLink(e)}
    <span class="loc">${esc(locText(e))}</span>
    ${navHTML(e)}
  </div>`;
}

// C426（M065 第 8 件）：表頭腔口。讀者模式＝與 C426 前逐字相同（有值才畫、不掛 data-edit）；
//   團隊模式＝一律畫（沒值畫「（腔口）」淡字）並掛 `data-edit="head"`，雙擊開腔口選單（`describeSlot` 的 dial 面）。
function dialHTML(h) {
  if (!TEAM.on) {
    return h.dial ? `<span class="dial" title="腔口註記：原冊印於釋義處（照印見原冊數位化區）">（${esc(h.dial)}）</span>` : '';
  }
  return h.dial
    ? `<span class="dial"${editAttr('head')} title="腔口註記：原冊印於釋義處（團隊模式：雙擊可人工設定）">（${esc(h.dial)}）</span>`
    : `<span class="dial dialset"${editAttr('head')} title="團隊模式：雙擊設定表頭腔口（自動／無／白名單組合）">（腔口）</span>`;
}

// C332（M050 場 3 之 3）：條目頁顯示留言數（定案 §四 場 3「批注卡或表頭條」⇒ 取表頭條：
//   批注卡無批注不渲染，掛在那裡會讓「有留言、沒批注」的條目看不到）。
//   `e.comments` 由 export 只在 >0 時寫（C321 README §六：寫 0 是假資料）⇒ 沒有就不畫。
function commentLink(e) {
  const n = parseInt(e && e.comments, 10);
  if (!(n > 0)) return '';
  return `<a class="cmtlink" href="comments.html?id=${encodeURIComponent(e.id)}">留言 ${n} 則 →</a>`;
}

// 表頭漢字判讀註記（head.kanji_notes）→ 可見行（68th 補3 站主回饋：
// 原「字註」chip 只有 hover 提示、手機看不到；改比照校訂註 ednote 明示，
// 同文註記合併不重複——□□哮 兩筆「殘字」→「□＝殘字」一行）
function kanjiNotesHTML(e) {
  const h = e.head || {};
  const notes = h.kanji_notes || [];
  if (!notes.length) return '';
  const units = h.kanji_units || [];
  const groups = new Map();                    // note 全文 → [字位]
  for (const n of notes) {
    const ch = n.char || units[n.pos] || '□';
    const arr = groups.get(n.note) || [];
    if (arr.indexOf(ch) < 0) arr.push(ch);
    groups.set(n.note, arr);
  }
  const parts = [];
  for (const [note, chars] of groups) {
    parts.push(`${esc(chars.join('、'))}＝${esc(note)}`);
  }
  return `<div class="ednote headnote"><b>字註</b>：${parts.join('；')}</div>`;
}

// 原冊數位化區表頭：假名見出し（調記）＋【漢字】——仿原冊樣貌；
// 無漢字／缺字條目 □ 照印恢復方格，不做 POJ 替代（2026-07-17 版面改版）
// M019：表頭漢字 † 掛字（SCHEMA_V2 orig：at=kanji→掛漢字右上）——head.kana[i].orig.at==='kanji' ＝第 i 個漢字單位被校改
function headKanjiHTML(h) {
  const units = (h.kanji_units && h.kanji_units.length) ? h.kanji_units : [h.kanji || ''];
  const kana = h.kana || [];
  return units.map((u, i) => {
    const t = kana[i];
    const em = (t && t.orig && t.orig.at === 'kanji')
      ? `<sup class="em" title="校改存印：原印面「${esc(t.orig.was)}」｜${esc(t.orig.note)}">†</sup>` : '';
    return esc(u) + em;
  }).join('');
}

function origHead(e) {
  const h = e.head || {};
  const kanaTxt = (h.kana || []).map(t => t.k + (t.tn || '') + (t.sep === '--' ? '--' : t.sep ? ' ' : '')).join('');
  const attrs = `${editAttr('head')}${origAttr(h.kanji + '｜' + kanaTxt + '｜' + h.poj, '')}`;
  return `<div class="orighead"${attrs}><span class="okn">${headKanaHTML(h)}</span><span class="ohz"${v2Attr('head.kanji')}>【${headKanjiHTML(h)}】</span></div>`;
}

function locText(e) {
  // p0052-1-01（書頁0001・上段・第1條）
  let out = e.id || '';
  const parts = [];
  if (e.page && /^p\d{4}$/.test(e.page)) {
    parts.push('書頁' + String(parseInt(e.page.slice(1), 10) - 51).padStart(4, '0'));
  }
  if (e.seg) parts.push(e.seg + '段');
  const n = (e.id || '').split('-')[2];
  if (n) parts.push('第' + parseInt(n, 10) + '條');
  return parts.length ? `${out}（${parts.join('・')}）` : out;
}

function skeletonCard(e) {
  // 骨架條目：表頭與建置中說明融合單卡（2026-07-17 版面改版；假名留在表頭條）
  return `<section class="card">
    ${headStrip(e, true)}
    <p class="skelnote">本條目<strong>資料建置中</strong>——表頭（漢字・假名・POJ）為機器辨識初稿，
    尚未精校；日文釋義、用例與現代化對照將於精校完成後上線。
    下方原冊書影可直接閱讀本條原文；發現表頭錯誤，歡迎按「回報錯誤」告訴我們。</p>
    ${kanjiNotesHTML(e)}
  </section>`;
}

// ── 回報（線上直送 /api/feedback；失敗自動退回複製模式） ──
// ══ C332（M050 場 3 之 1）：統一對話框（定案 §二 2／4／9、§四 場 3 之 1）═══════════════
// 四顆區塊鈕留作入口、對話框統一；類別依按鈕預選、可改；類別決定 cls（`feedback_daily.CAT_CLS`）。
// ⚠ 送進 D1 `cat` 的字串必須與 `review_live/feedback_daily.py` 的 `CAT_CLS` 鍵＋`COMMENT_CAT`
//   **逐字相同**（`test_report_dialog.py` 機械對版）。定案 §二 9 稱「留言補充」，D1 值是「留言」（§三）。
const REPORT_CATS = ['表頭', '原冊改錯字', '翻譯意見', '留言'];
const COMMENT_CAT = '留言';
const ANNOT_CAT = '批注';                      // 團隊模式多一類「批注草稿」（定案 §二 9／10）
// 按鈕 → 預選類別。「原冊書影」鈕預選改錯字＝定案 §二 9 明文。
const BLOCK_CAT = { '表頭': '表頭', '原冊數位化': '原冊改錯字', '原冊書影': '原冊改錯字',
                    '現代化對照': '翻譯意見' };
// ⚠ 本表＝`website/build/export_site_data.py` 的 `ANNOT_KINDS`（單一真相）的瀏覽器副本；
//   `test_report_dialog.py` 讀兩邊原始碼斷言相等。批注草稿的 kind 借 D1 `fixkind` 欄送
//   （C330 自裁、`SOP_拉校對` §十 第 2 條）。
const ANNOT_KINDS_UI = ['補充', '異見', '理由'];
// C427：兩個「動作」值借同一個 `fixkind` 欄送（不是批注性質、不進批注檔）：
//   刪除＝對已上站那則送刪除件（`before`＝nid）；取消＝撤回自己還沒落地的批注件（`before`＝那筆的 fid）。
//   單一真相＝`review_live/apply_annots.KIND_HIDE`／`fastlane_hourly.FIXKIND_CANCEL`（test_annot_softdelete 對版）。
const ANNOT_KIND_DEL = '刪除';
const ANNOT_KIND_CANCEL = '取消';
const CAT_HINT = {
  // ⚠ 不寫「一小時內」：每小時工作只在有快車道修正時才發布（`fastlane_hourly` 步 11），
  //   留言要等下一次發布（C332 實查）。
  '留言': '留言會在下一次網站更新後出現在「留言」頁。站方不在留言頁回覆、'
        + '不保證回覆；有價值的意見會引用進「做工á人批注」。',
  // 2026-10-13（第 6／7 點）：批注改快車道直改、站主事後追認（原本＝進收件匣、站主核定後才上站）
  '批注': '批注走快車道：送出後由每小時工作直接上站（通常一小時內），站主事後追認；'
        + '卡標題即署名，不標個人。',
};
// 修改既有批注：目標 nid 借 D1 既有的 `before` 欄送（批注列本來不用 before；不加 D1 欄、不動 Function）。
//   形＝`pNNNN-S-NN-nK`；每小時工作（`fastlane_hourly`）據以判「加注」或「修改」。
const ANNOT_NID_RE = /^p\d{4}-[123]-\d{2}-n\d+$/;

function catForBlock(block) {
  return BLOCK_CAT[block] || '原冊改錯字';
}

// 批注錨點的資料路徑解析——**與 `export_site_data.annot_path_resolve` 同一套語法**
//   （`鍵` 或 `鍵[n]` 以 `.` 相連）。解析不到回 undefined（站面條目上合法的 null 不算失敗）。
function annResolve(entry, path) {
  let cur = entry;
  for (const seg of String(path || '').split('.')) {
    const m = /^([A-Za-z_]\w*)((?:\[\d+\])*)$/.exec(seg);
    if (!m || cur == null || typeof cur !== 'object' || !(m[1] in cur)) return undefined;
    cur = cur[m[1]];
    for (const n of (m[2].match(/\d+/g) || [])) {
      if (!Array.isArray(cur) || +n >= cur.length) return undefined;
      cur = cur[+n];
    }
  }
  return cur;
}

// 選取文字／雙擊入口 → 批注的 `{path, quote}`（定案 §二 5：path 必填、quote 選填）。
//   `hostPath`＝`[data-edit]` 的值（**版面**詞彙），要換成**資料**路徑才是批注的 path
//   （兩者不是同一組字串，見上方 `AN_DOM_PATH` 的長註）：
//   ・現代化例句欄 `…examples[j].modern`：選在中譯行（`.zhline`）＝`…examples[j].zh`；
//     選在台語行＝`…examples[j].tw_modern`（C427：單位陣列、引文比對連起來的字）。
//   ・原冊層例句欄 `…examples[j]`（C427）：選在台語行＝`.tw`、日文行＝`.jp`（`line` 判定）；
//     `line` 不明（雙擊入口）＝引文對得上 `.tw`／`.jp` 才用，否則照舊退宿主路徑、丟引文。
//   ・表頭 `head`：`head.kanji` → `head.poj` 依序找含引文者。
//   ・其餘：宿主路徑本身是字串欄就用它；是物件就在**直接子欄**（不含 `*_units`、**不含 `zh`**）裡找
//     含引文者。⚠ 不含 `zh`：原冊層例句的 `tw`／`jp` 是 units 陣列、只有 `zh` 是字串（C332 實查
//     p0092-1-06），在原冊層選了「油」若往 `zh` 找就會錨到現代層的中譯上——選的明明是日文。
//   找不到含引文的字串欄＝退用宿主本身的路徑、丟引文（解析得出、記號落該欄行尾；定案 §二 5 設計內）。
//   路徑全解析不出＝回空，由站主在卡面補（`apply_annots` 的錨點閘擋空路徑，不會寫壞）。
// C427（站主 M065 §二.2 准）：錨點值是逐字單位陣列時，比對「連起來的字」（各格 `u`；注音／POJ 不算）。
//   **與 `export_site_data.annot_anchor_text` 同一口徑**（`apply_annots` ③ 呼叫那一支）；兩份由
//   `test_annot_units_anchor` 拿真站面條目逐欄對版。不能比對者回 null。
function annAnchorText(v) {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && v.length && v.every(x => x && typeof x === 'object' && typeof x.u === 'string')) {
    return v.map(x => x.u).join('');
  }
  return null;
}
// 只有這幾欄用單位陣列口徑當錨點（站主准的射程＝台語例句；原冊層同一個例句 div 裡的日文行一併，
//   免得在日文行選字被錨到台語行上）。釋義 `gloss` 等其餘單位陣列照舊＝留路徑、丟引文。
const AN_UNITS_ANCHOR = /^senses\[\d+\]\.examples\[\d+\]\.(tw|tw_modern|jp)$/;

// `line`（C427）＝選取落在原冊層例句的哪一行（'tw'／'jp'／''）；`rememberSelection` 由 DOM 判定。
function annDraftAnchor(entry, hostPath, inZh, quote, line) {
  const q = String(quote || '').trim();
  const hp = String(hostPath || '');
  if (!entry || !hp) return { path: '', quote: q };
  let cands;
  let strict = 0;               // 前 strict 個候選只在「引文對得上」時才採用（不當退路）
  const mm = /^(senses\[\d+\]\.examples\[\d+\])\.modern$/.exec(hp);
  const mo = /^senses\[\d+\]\.examples\[\d+\]$/.exec(hp);
  if (mm) cands = inZh ? [mm[1] + '.zh'] : [mm[1] + '.tw_modern'];
  else if (mo && line === 'tw') cands = [hp + '.tw'];
  else if (mo && line === 'jp') cands = [hp + '.jp'];
  else if (mo) { cands = [hp + '.tw', hp + '.jp', hp]; strict = 2; }
  else if (hp === 'head') cands = ['head.kanji', 'head.poj'];
  else cands = [hp];
  let firstOk = '';
  for (let ci = 0; ci < cands.length; ci++) {
    const c = cands[ci];
    const v = annResolve(entry, c);
    if (v === undefined) continue;
    const t = typeof v === 'string' ? v : (AN_UNITS_ANCHOR.test(c) ? annAnchorText(v) : null);
    if (t !== null) {
      if (ci < strict) {
        if (q && t.indexOf(q) >= 0) return { path: c, quote: q };
        continue;
      }
      if (!firstOk) firstOk = c;
      if (!q || t.indexOf(q) >= 0) return { path: c, quote: q };
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v) && q) {
      for (const k of Object.keys(v)) {
        if (k === 'zh' || /_units$/.test(k) || typeof v[k] !== 'string') continue;
        if (v[k].indexOf(q) >= 0) return { path: c + '.' + k, quote: q };
      }
    }
    if (!firstOk && v !== null && typeof v === 'object') firstOk = c;
  }
  // 解析得出但引文對不上＝留路徑、丟引文（`apply_annots` ③ 要求 quote 在錨點值內，帶著必被擋）
  return firstOk ? { path: firstOk, quote: '' } : { path: '', quote: q };
}

// 對話框內容 → POST 的列（純函式；`test_report_dialog.py` 在 node 實跑）。
//   ・`cat` 一律送（之前完全不送、四類全靠 `block` 判 cls）。
//   ・原冊改錯字：「原文→應為」進 D1 既有的 `before`／`after` 欄。
//   ・批注草稿：`path`／`quote`、kind 借 `fixkind`；暱稱不送（團隊列由伺服器蓋章）。
//   ・團隊帶鑰匙（免驗）；一般讀者帶 Turnstile token（沒有就不帶＝伺服器標 missing、照收）。
function buildReportRec(o) {
  const rec = { source: 'online', ts: o.ts, id: o.eid, block: o.block,
                note: o.note, reporter: o.team ? '' : (o.reporter || ''), cat: o.cat };
  if (o.cat === '原冊改錯字') {
    if (o.before) rec.before = o.before;
    if (o.after) rec.after = o.after;
  }
  if (o.cat === ANNOT_CAT) {
    rec.path = o.path || '';
    rec.quote = o.quote || '';
    rec.fixkind = o.kind || '';
    if (o.editNid) rec.before = o.editNid;        // 修改既有批注（見 ANNOT_NID_RE 註）
  }
  if (o.team) rec.token = o.token;
  else if (o.cfToken) rec.cf_turnstile = o.cfToken;
  return rec;
}

// 送出前的空檢查：說明必填；原冊改錯字有「應為」也算有內容（伺服器端判準＝note 或 after 非空）。
function reportEmptyWhy(o) {
  if (o.cat === ANNOT_CAT && o.editNid && !ANNOT_NID_RE.test(o.editNid)) return '要修改的批注編號不正確。';
  if (o.cat === ANNOT_CAT && !o.path && !o.editNid) return '批注草稿需要錨點：先選取本文的文字（或雙擊該欄）再開這個框。';
  if (!o.note && !(o.cat === '原冊改錯字' && o.after)) return '請先描述內容。';
  return '';
}

let reportCtx = '';
let reportBlock = '';
let reportEid = '';
let reportAnn = { path: '', quote: '' };
let LAST_SEL = null;          // 最近一次落在條目本文裡的選取（批注草稿的 quote 與錨點來源）
let tsWidget = null;          // Turnstile widget id（render 一次、之後 reset）
let tsToken = '';

// C427（站主 M065 §二.2「選取略過注音假名與 POJ」）：`sel.toString()` 會把 ruby 盒的注音（`.ann`）、
//   `<rt>`、上標（調號、†、別則批注的記號數字）一起帶進來——台語例句每個字上面都有注音，選三個字
//   就拿到「khah較bōe沒tōa大」。改成複製選取範圍、拿掉這三種元素、只留本文。
function annSelText(frag) {
  if (!frag) return '';
  if (frag.querySelectorAll) frag.querySelectorAll('.ann, rt, sup').forEach(x => x.remove());
  return String(frag.textContent || '');
}

function rememberSelection() {
  try {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = (sel.rangeCount ? annSelText(sel.getRangeAt(0).cloneContents())
                                 : String(sel.toString() || '')).trim();
    if (!text || text.length > 200) return;
    const n = sel.anchorNode;
    const el = n && (n.nodeType === 1 ? n : n.parentElement);
    const host = el && el.closest && el.closest('[data-edit]');
    const root = $('#entry');
    if (!host || !root || !root.contains(host)) return;   // 選在對話框裡等＝不覆蓋
    const ln = el.closest('.example > .tw, .example > .jp');
    LAST_SEL = { quote: text, hostPath: host.getAttribute('data-edit') || '',
                 inZh: !!el.closest('.zhline'),
                 line: ln ? (ln.classList.contains('tw') ? 'tw' : 'jp') : '' };
  } catch (e) {}
}

function tsRender() {
  const box = $('#rturnstile');
  if (!box) return;
  tsToken = '';
  box.style.display = TEAM.on ? 'none' : '';
  if (TEAM.on) return;                                     // 團隊鑰匙免驗（定案 §二 9）
  try {
    const ts = window.turnstile;
    if (!ts || !window.TURNSTILE_SITEKEY) return;          // 沒載到＝不帶 token、照樣送得出去
    if (tsWidget == null) {
      tsWidget = ts.render(box, {
        sitekey: window.TURNSTILE_SITEKEY,
        callback: t => { tsToken = t || ''; },
        'expired-callback': () => { tsToken = ''; },
        'error-callback': () => { tsToken = ''; return true; },
      });
    } else {
      ts.reset(tsWidget);
    }
  } catch (e) { tsToken = ''; }
}

function setReportCat(cat) {
  document.querySelectorAll('#reportcat input[name=rcat]').forEach(r => { r.checked = (r.value === cat); });
  const rf = $('#rfix'), ra = $('#rann');
  if (rf) rf.classList.toggle('on', cat === '原冊改錯字');
  if (ra) ra.classList.toggle('on', cat === ANNOT_CAT);
  $('#rcathint').textContent = CAT_HINT[cat] || '';
  $('#reporttext').placeholder = cat === COMMENT_CAT ? '想補充或討論的內容（純文字）'
    : cat === ANNOT_CAT ? '批注本文（編者按：補充／異見／理由）'
    : '請描述問題（哪個字、哪個注音／翻譯有誤，正確應為…）';
}

function currentReportCat() {
  const r = document.querySelector('#reportcat input[name=rcat]:checked');
  return r ? r.value : catForBlock(reportBlock);
}

// `pre`：{cat, hostPath, inZh, quote}——雙擊入口「改寫批注草稿」帶進來的錨點。
function openReport(block, eid, pre) {
  reportBlock = block;
  reportEid = eid;
  reportCtx = `【回報】條目 ${eid}／區塊：${block}`;
  $('#reportctx').textContent = reportCtx;
  $('#reporttext').value = '';
  $('#rbefore').value = '';
  $('#rafter').value = '';
  try { $('#reportname').value = localStorage.getItem('tjss_reporter') || ''; } catch (e) {}
  $('#rnamebox').style.display = TEAM.on ? 'none' : '';    // 團隊模式暱稱欄隱藏（定案 §二 9）
  // 批注錨點：雙擊入口帶的優先，其次最近一次本文選取
  const src = (pre && pre.hostPath) ? pre : (LAST_SEL || {});
  reportAnn = annDraftAnchor(ENTRY, src.hostPath, !!src.inZh, (pre && pre.quote) || src.quote || '', src.line || '');
  // 修改既有批注（第 6 點）：錨點沿用該則原本的 path／quote，本文與性質預填原值
  const ed = (pre && pre.edit) || null;
  reportAnn.nid = '';
  if (ed) reportAnn = { path: ed.path || '', quote: ed.quote || '', nid: ed.nid || '' };
  $('#rannpath').textContent = reportAnn.path
    ? `錨點：${reportAnn.path}`
    : (ed ? '錨點：（條目級批注，沒有錨點）' : '錨點：（未定——先選取本文的文字或雙擊該欄）');
  // C427：刪除件＝修改件同一條路（before＝nid），性質固定「刪除」、說明欄＝刪除理由（操作者裁：必填）
  const del = !!(ed && pre && pre.del);
  if (del) reportAnn.quote = '';
  $('#rannedit').textContent = del
    ? `刪除批注 ${ed.nid}：在說明欄寫刪除理由後按「送出」（下一個整點下架；站主事後可在後審表撤回）。`
    : ed ? `修改批注 ${ed.nid}：改好本文或性質後按「送出」（快車道直接上站，站主事後追認）。` : '';
  $('#rannquote').value = reportAnn.quote;
  $('#rannkind').innerHTML = (del ? [ANNOT_KIND_DEL] : ANNOT_KINDS_UI).map(k => `<option>${esc(k)}</option>`).join('');
  if (ed && !del) {
    $('#rannkind').value = ed.kind || ANNOT_KINDS_UI[0];
    $('#reporttext').value = ed.text || '';
  }
  let cat = (pre && pre.cat) || catForBlock(block);
  if (cat === ANNOT_CAT && !TEAM.on) cat = COMMENT_CAT;
  setReportCat(cat);
  if (del) $('#reporttext').placeholder = '刪除理由（必填；站主後審時看得到）';
  resetSendUi($('#reportsend'), $('#reportcancel'), $('#reportsent'));   // C438
  tsRender();
  $('#reportbox').classList.add('on');
}
async function fallbackCopy(txt) {
  try {
    await navigator.clipboard.writeText(txt);
    alert('線上送出暫時不可用，回報內容已複製——請把這段文字用 LINE 或 Email 傳給站主，謝謝！');
  } catch (e) {
    prompt('請手動複製以下回報內容：', txt);
  }
}
async function sendReport(eid) {
  const cat = currentReportCat();
  const o = {
    ts: new Date().toISOString(), eid: eid || reportEid, block: reportBlock, cat,
    note: $('#reporttext').value.trim(),
    reporter: TEAM.on ? '' : $('#reportname').value.trim(),
    before: $('#rbefore').value.trim(), after: $('#rafter').value.trim(),
    path: reportAnn.path, quote: $('#rannquote').value.trim(), kind: $('#rannkind').value,
    editNid: (cat === ANNOT_CAT && reportAnn.nid) ? reportAnn.nid : '',
    team: TEAM.on, token: TEAM.token, cfToken: tsToken,
  };
  const why = reportEmptyWhy(o);
  if (why) { $('#rcathint').textContent = why; return; }     // C438：不用 alert，原地寫
  if (!TEAM.on) { try { localStorage.setItem('tjss_reporter', o.reporter); } catch (e) {} }
  const rec = buildReportRec(o);
  const btn = $('#reportsend'), cancelBtn = $('#reportcancel');
  if (btn && btn.disabled) return;                          // C438：送出中／已送出＝不再送
  lockSend(btn, cancelBtn, true);
  let j = null;
  try {
    const r = await fetch('/api/feedback', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, teamAuth()),
      body: JSON.stringify(rec),
    });
    j = r.ok ? await r.json() : null;
  } catch (e) { j = null; }
  if (j && j.ok === true) {
    // C438（U246 ③）：框不自動關、原地改字「已送出，編號 N」；不用 alert（站主原話）
    markSent(btn, cancelBtn);
    tsToken = '';
    $('#reportsent').textContent = reportSentText(j, cat, o.kind);
    if (cat === ANNOT_CAT && TEAM.on) {
      // C427：團隊模式馬上看到「校對中」那一列（未上站批注只在團隊模式顯示）——C438 改重畫、不整頁重新整理
      try { await rerender(); } catch (e) { $('#reportsent').textContent += '（畫面重畫失敗，請重新整理頁面。）'; }
    }
    return;
  }
  lockSend(btn, cancelBtn, false);
  await fallbackCopy(reportCtx + '\n類別：' + cat + '\n回報者：' + o.reporter + '\n說明：' + o.note
    + (o.after ? '\n原文→應為：' + o.before + ' → ' + o.after : ''));
  tsToken = '';
  $('#reportbox').classList.remove('on');
}

// C438：回報對話框送出成功的原地訊息（純函式；test_u246_submit 在 node 實跑）
function reportSentText(j, cat, kind) {
  const fid = (j && j.fid) ? j.fid : '?';
  let tail;
  if (cat === COMMENT_CAT) {
    // 未通過自動驗證的留言照收，但留言頁只在站方看過後才出（export `comment_visible`）
    const unverified = j && j.turnstile && j.turnstile !== 'ok' && j.turnstile !== 'team';
    tail = unverified ? '這則留言沒有通過自動驗證，站方看過之後才會出現在留言頁。'
                      : '下一次網站更新後會出現在「留言」頁。';
  } else if (cat === ANNOT_CAT) {
    tail = kind === ANNOT_KIND_DEL ? '刪除件：下一個整點下架（通常一小時內），站主事後可在後審表撤回。'
                                   : '批注：每小時工作會直接上站（通常一小時內），站主事後追認。';
  } else {
    tail = '感謝回報！';
  }
  return `已送出，編號 ${fid}。${tail}` + ((j && j.dup) ? '（剛才已送出過同一筆，這次沒有重複入列。）' : '');
}

// ══ C324：團隊模式的編輯器（定案 §四 場 2 之 3）════════════════════════════
// 舊的本機校對模式（`LOCAL` ＋ 送 `bridge_server :8765 /feedback` ＋剪貼簿退路）整段退場
// （定案 §二 15）：改為團隊鑰匙 ＋ 直送 `/api/feedback`。
// ⚠ **這裡沒有剪貼簿退路了**——舊退路是給「本機伺服器沒開」的，而線上端點沒有那個狀態；
//   送不出去就照實說送不出去。`sendReport()`（一般讀者的回報鈕）那條退路照舊，不受影響。

let editTarget = null;        // 被雙擊的元素
let editSlot = null;          // 本次編輯的槽位描述（見 describeSlot）
let entryId = '';
let ENTRY = null;             // 本頁條目資料（產 op 時的 old 來源之一）

// ── 團隊鑰匙 ───────────────────────────────────────────────────────────────
function teamAuth() {
  return TEAM.on ? { Authorization: 'Bearer ' + TEAM.token } : {};
}

async function teamCheck(token) {
  // `GET /api/team?token=` → {ok,name}；無效一律 401 且不回 name（team.js）
  try {
    const r = await fetch('/api/team?token=' + encodeURIComponent(token),
                          { cache: 'no-store' });
    if (!r.ok) return '';
    const j = await r.json();
    TEAM_REVIEWER_SEEN = !!(j && j.ok && j.name && j.reviewer === true);   // C597（C585 team.js：審核者多回此鍵）
    return (j && j.ok && j.name) ? String(j.name) : '';
  } catch (e) { return ''; }
}

function teamPaint() {
  const who = $('#teamwho');
  const btn = $('#teambtn');
  if (!who || !btn) return;
  who.textContent = TEAM.on ? `（${TEAM.name}）` : '';
  btn.textContent = TEAM.on ? '登出' : '團隊登入';
  document.body.classList.toggle('team', TEAM.on);
  // `proof` 是既有的樣式鉤（`body.proof [data-edit]` 的游標與虛線框）——換旗標不換樣式，
  // 免得為了改名而動到一批與本場無關的 CSS。
  document.body.classList.toggle('proof', TEAM.on);
}

async function teamBoot() {
  let tok = '';
  try { tok = localStorage.getItem(TEAM_KEY) || ''; } catch (e) { tok = ''; }
  if (!tok) { teamPaint(); return; }
  const name = await teamCheck(tok);
  if (name) {
    TEAM.on = true; TEAM.name = name; TEAM.token = tok;
    TEAM.reviewer = TEAM_REVIEWER_SEEN;     // C597
  } else {
    // 鑰匙被撤銷（定案 §七：撤那一把重佈署）⇒ 本機那把當場作廢，退回一般讀者
    TEAM.on = false; TEAM.name = ''; TEAM.token = '';
    try { localStorage.removeItem(TEAM_KEY); } catch (e) {}
  }
  teamPaint();
}

async function teamToggle() {
  if (TEAM.on) {
    TEAM.on = false; TEAM.name = ''; TEAM.token = '';
    try { localStorage.removeItem(TEAM_KEY); } catch (e) {}
    teamPaint();
    location.reload();
    return;
  }
  const tok = (prompt('貼上團隊鑰匙（只存在這台瀏覽器）：') || '').trim();
  if (!tok) return;
  const name = await teamCheck(tok);
  if (!name) { alert('這把鑰匙無效。'); return; }
  TEAM.on = true; TEAM.name = name; TEAM.token = tok;
  try { localStorage.setItem(TEAM_KEY, tok); } catch (e) {}
  teamPaint();
  location.reload();
}

// ── 產 op 用的 v2 原值（`data/opsrc/{page}.json`）───────────────────────────
async function loadOpsrc(page) {
  try {
    const r = await fetch(`data/opsrc/${page}.json`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || j.v !== PATH_SYNTAX_VERSION) {
      // 戳不合＝站上的 opsrc 是別的版本產的 ⇒ 寧可整片退描述模式，不拿舊格式硬產 op
      console.warn('opsrc 版本戳不符', j && j.v, '≠', PATH_SYNTAX_VERSION);
      return null;
    }
    return (j.entries || {})[entryId] || null;
  } catch (e) { return null; }
}

// ── v2 路徑 → 現值（葉型；token 型一律取自 OPSRC）──────────────────────────
// ⚠ **不從 DOM 取**：畫面上的字混著注音盒、†／＊ 上標與 □ 的 POJ 代字，取出來不等於葉值。
//   這裡一律回推到條目資料本身——`textOfUnits` 把單位接回去就是原葉值（`attach_ruby` 不丟字）。
function leafOld(arr) {
  const e = ENTRY;
  if (!e || !arr) return null;
  try {
    if (arr.length === 2 && arr[0] === 'head' && arr[1] === 'kanji') {
      return String(e.head.kanji == null ? '' : e.head.kanji);
    }
    if (arr.length === 2 && arr[0] === 'head' && arr[1] === 'dial') {
      return OPSRC ? dialOldOf(OPSRC) : null;   // C426：人工欄現值在 opsrc（站面 head.dial 是判完的結果）
    }
    if (arr[0] !== 'senses') return null;
    const sn = (e.senses || [])[arr[1]];
    if (!sn) return null;
    if (arr[2] === 'gloss') {
      const units = sn.gloss || [];
      if (!units.length) return null;          // 整槽參照：gloss 不出文字 ⇒ 產不出 op
      if (arr.length === 4 && arr[3] === 'jp') return textOfUnits(units);
      if (arr[2] === 'gloss' && arr[3] === 'ruby') return rubyLeaf(units, arr[4], arr[5]);
      return null;
    }
    if (arr[2] === 'examples') {
      const x = (sn.examples || [])[arr[3]];
      if (!x) return null;
      if (arr.length === 5 && (arr[4] === 'tw' || arr[4] === 'jp')) {
        return textOfUnits(x[arr[4]]);
      }
      if (arr[4] === 'jp_ruby') return rubyLeaf(x.jp, arr[5], arr[6]);
      return null;
    }
  } catch (err) { return null; }
  return null;
}
// ruby 葉：`k`＝注音本身、`c`＝被注的那個字（`attach_ruby` 掛載時 unit.u 就是 ruby.c）
function rubyLeaf(units, ri, key) {
  let n = 0;
  for (const u of units || []) {
    if (!u.r) continue;
    if (n === ri) return key === 'k' ? String(u.r.k == null ? '' : u.r.k) : String(u.u);
    n += 1;
  }
  return null;
}

// ══ C338：U116 整葉注音編輯器（站主 M053 補函第 4–9 條）══════════════════════════
// 編輯單位＝一片帶注音的文字葉＋它的整份注音清單；op 仍一筆、一條 path（指文字葉），
// old／new＝{t: 文字, r: 注音清單, a: 各條起點}（碼位；掛不上的條 a＝null）。
// 驗證與位置的單一真相在 Python（`feedback_daily.validate_op` 跑 export 的 `attach_ruby`）——
//   這裡**不另寫一份掛載演算法**（M033 §0.3：複製即漂移）。前端的 `a` 是「編輯器裡這條注音黏在
//   哪個字上」的主張；與 attach_ruby 實掛不同＝整筆退（補函第 7 條），不會靜默掛錯。
// ⚠ 起點一律以**碼位**計（`Array.from`），不用 JS 字串長度：擴充區漢字（𧜞 之類）在 JS 長 2。
// ⚠ 必與 `review_live/feedback_daily.py` 的 `WHOLE_LEAF_SHAPES` 逐項相等（test_op_syntax 對版）。
const WHOLE_LEAF_SHAPES = [
  ['senses', '#', 'gloss', 'jp'],
  ['senses', '#', 'examples', '#', 'tw'],
  ['senses', '#', 'examples', '#', 'jp'],
];
function isWholePath(arr) { return !!arr && shapeMatch(arr, WHOLE_LEAF_SHAPES); }
function cpLen(s) { return Array.from(String(s == null ? '' : s)).length; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function isWholeVal(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v) && 't' in v && 'r' in v && 'a' in v;
}

// 站面單位（`entries` 的 units）與 opsrc 的整份注音清單。
function wholeUnits(arr) {
  const e = ENTRY;
  if (!e || !arr) return null;
  const sn = (e.senses || [])[arr[1]];
  if (!sn) return null;
  if (arr[2] === 'gloss') return sn.gloss || null;
  const x = (sn.examples || [])[arr[3]];
  return x ? (x[arr[4]] || null) : null;
}
function wholeRubySrc(arr) {
  if (!OPSRC || !arr) return null;
  if (arr[2] === 'gloss') return (OPSRC.gr || {})[String(arr[1])] || [];
  const key = `${arr[1]}.${arr[3]}`;
  return arr[4] === 'tw' ? ((OPSRC.twr || {})[key] || []) : ((OPSRC.jr || {})[key] || []);
}

// 整葉現值 {t, r, a}。站面文件序第 n 個帶 r 的單位＝r[n]（attach_ruby 單一指標依序消耗；
//   掛不上的只會落在尾段）。站面與 opsrc 對不上（不同版產物）回 null＝不給整葉框。
function wholeOldOf(arr) {
  const refOld = refSlotOldOf(arr);
  if (refOld) return refOld;
  const units = wholeUnits(arr);
  const r = wholeRubySrc(arr);
  if (!units || !units.length || r == null) return null;
  let pos = 0;
  let n = 0;
  const a = [];
  for (const u of units) {
    if (u.r) {
      if (n >= r.length || String(r[n].c) !== String(u.u)) return null;
      a.push(pos);
      n += 1;
    }
    pos += cpLen(u.u);
  }
  while (a.length < r.length) a.push(null);
  return { t: textOfUnits(units), r: clone(r), a };
}

// C406（M062 子單 5）：參照槽義的整葉現值。站面該義 `gloss` 是空的（export「槽文字不出 gloss
//   （由 refs 承載）」），`refs[ri].kanji` 又只有目標詞 ⇒ 整片原字串（含「＝〔」「〕」與註）與起點
//   由 opsrc 的 `gt` 帶（export `op_source`／`ref_slot_starts`，起點口徑＝驗證器 `ruby_starts`）。
//   站面 gloss 有字＝一般釋義，照上面那條路走；`gt` 與 `gr` 條數對不上（不同版產物）回 null。
function refSlotOldOf(arr) {
  if (!arr || arr.length !== 4 || arr[0] !== 'senses' || arr[2] !== 'gloss' || arr[3] !== 'jp') return null;
  const sn = ((ENTRY && ENTRY.senses) || [])[arr[1]];
  if (!sn || (sn.gloss || []).length) return null;
  const gt = (OPSRC && OPSRC.gt) ? OPSRC.gt[String(arr[1])] : null;
  if (!gt || typeof gt.t !== 'string' || !Array.isArray(gt.a)) return null;
  const r = (OPSRC.gr || {})[String(arr[1])] || [];
  if (gt.a.length !== r.length) return null;
  return { t: gt.t, r: clone(r), a: clone(gt.a) };
}

// ── 版面詞彙 → 資料路徑（編輯器方向）────────────────────────────────────────
// `data-edit` 是**版面**的詞彙、op 的 path 是**資料**的（同 `AN_DOM_PATH` 那張的道理，方向相反：
//   那張是批注 path → DOM 落點，這張是雙擊的 DOM → op path）。一列一型；對不到回空字串＝照舊路徑。
//   ・`refs[ri]`（參照槽外框）→ `senses[sense_i].gloss.jp`：site 的 `refs[]` 是 export 從該義
//     `gloss` 衍生的視圖、v2 沒有 `refs` 這個鍵 ⇒ 回到它本來的那一片葉，不在白名單另造「參照」型
//     （M062-5 §一之二）。無 `sense_i` 的舊資料（正常為零）不對映。
// ⚠ 新增列時想清楚：這張只影響「雙擊開哪一種框」，不改渲染（讀者畫面零變化）。
const EDIT_TO_V2 = [
  [/^refs\[(\d+)\]$/, m => {
    const r = ((ENTRY && ENTRY.refs) || [])[parseInt(m[1], 10)];
    return (r && Number.isInteger(r.sense_i)) ? `senses[${r.sense_i}].gloss.jp` : '';
  }],
];
function layoutToV2(editPath) {
  for (const [re, fn] of EDIT_TO_V2) {
    const m = re.exec(String(editPath || ''));
    if (m) return fn(m);
  }
  return '';
}
// 反查：第 si 義的參照槽是哪幾個 `refs[ri]`（疊加層要把整葉新值畫回參照槽那一行）
function refIdxOfSense(si) {
  return ((ENTRY && ENTRY.refs) || []).map((r, ri) => (r && r.sense_i === si ? ri : -1))
    .filter(ri => ri >= 0);
}

// ── 編輯模型（純函式；DOM 層只負責畫與讀回）──
// items：{b:true, el, c0, k0, pend, fresh}＝詞塊（一條注音）｜{b:false, s}＝散字（一個碼位）
// lost ：掛不上的條（old.a 為 null）——要嘛掛到選取的散字上、要嘛刪掉，否則送不出去。
function wholeModel(v) {
  const items = [];
  const lost = [];
  const starts = [];
  (v.a || []).forEach((p, k) => {
    if (p == null) lost.push({ el: clone(v.r[k]) });
    else starts.push([p, k]);
  });
  starts.sort((x, y) => x[0] - y[0]);
  const chars = Array.from(String(v.t || ''));
  let i = 0;
  let si = 0;
  while (i < chars.length) {
    if (si < starts.length && starts[si][0] === i) {
      const el = clone(v.r[starts[si][1]]);
      items.push({ b: true, el, c0: el.c, k0: el.k, pend: false, fresh: false });
      i += Math.max(1, cpLen(el.c));
      si += 1;
      continue;
    }
    items.push({ b: false, s: chars[i] });
    i += 1;
  }
  return { items, lost };
}
function wholeValue(m) {
  let t = '';
  let pos = 0;
  const r = [];
  const a = [];
  for (const it of m.items) {
    if (it.b) {
      // U258（C453）：v2 注音可帶起點欄 `at`；位置一律由 `a` 帶，從舊值複製來的 `at` 不送
      //   （驗證器同樣剝掉、套用端只在照順序會掛錯的條重寫 `at`）。
      const el = clone(it.el);
      delete el.at;
      r.push(el);
      a.push(pos);
      t += it.el.c;
      pos += cpLen(it.el.c);
    } else {
      t += it.s;
      pos += cpLen(it.s);
    }
  }
  return { t, r, a };
}
function wInsert(m, idx, str) {                // ㈦ 散字增
  const add = Array.from(String(str || '').replace(/[\r\n]/g, '')).map(s => ({ b: false, s }));
  m.items.splice(idx, 0, ...add);
  return m;
}
function wDelete(m, from, to) {                // ㈡㈦ 刪：詞塊整塊連注音一起走
  m.items.splice(from, to - from);
  return m;
}
function wAddRuby(m, from, to, el) {           // ㈤ 選取散字 → 加注音
  const seg = m.items.slice(from, to);
  if (!seg.length) return '請先在框裡選取要加注音的字。';
  if (seg.some(x => x.b)) return '選取範圍裡已有帶注音的詞塊；加注音只對沒注音的字。';
  const e = clone(el);
  e.c = seg.map(x => x.s).join('');
  m.items.splice(from, to - from, { b: true, el: e, c0: e.c, k0: e.k, pend: false, fresh: true });
  return '';
}
function wSetBlock(m, idx, patch) {            // ㈢㈣ 詞塊改字／改注音
  const it = m.items[idx];
  if (!it || !it.b) return '那裡不是詞塊。';
  const nc = (patch.c != null) ? String(patch.c) : it.el.c;
  if (!nc) return '詞塊的字不得為空（要刪請按「刪除此詞塊」）。';
  for (const k of Object.keys(patch)) {
    if (k === 'c') continue;
    if (k in it.el) it.el[k] = patch[k];
  }
  it.el.c = nc;
  // ㈢ 改了字、注音沒動＝留舊值、標待確認（不擋送出）；注音也動了＝人已確認過讀音
  it.pend = (nc !== it.c0) && (it.el.k === it.k0);
  return '';
}
const W_NOTE_KEYS = ['ed', 'orig', 'note'];
function wMerge(m, idx) {                      // ㈥ 相鄰兩塊合併：注音接起來、標待確認
  const a = m.items[idx];
  const b = m.items[idx + 1];
  if (!a || !a.b) return '那裡不是詞塊。';
  if (!b) return '這一塊後面沒有東西可以合併。';
  if (!b.b) {
    return `這一塊後面緊接的是沒注音的字「${b.s}」，不是詞塊：合併只收緊鄰的兩個詞塊`
      + '（要讓這個字也帶注音，先選取它按「選取處加注音」）。';
  }
  if ('tone' in a.el || 'tone' in b.el) return '台文音節一個字一個音節，不合併。';
  if (W_NOTE_KEYS.some(k => k in a.el || k in b.el)) return '帶校訂紀錄的詞塊不合併（請改用文字說明）。';
  const el = { c: a.el.c + b.el.c, k: String(a.el.k || '') + String(b.el.k || '') };
  m.items.splice(idx, 2, { b: true, el, c0: el.c, k0: el.k, pend: true, fresh: true });
  return '';
}
function wSplit(m, idx, cut, k1, k2) {         // ㈥ 詞塊拆開：注音由人分兩半
  const it = m.items[idx];
  if (!it || !it.b) return '那裡不是詞塊。';
  const cs = Array.from(it.el.c);
  if (!(cut >= 1 && cut < cs.length)) return `拆開位置要在 1 到 ${cs.length - 1} 之間。`;
  if (W_NOTE_KEYS.some(k => k in it.el)) return '帶校訂紀錄的詞塊不拆（請改用文字說明）。';
  if (!String(k1 || '') || !String(k2 || '')) return '拆開後兩塊都要有注音：「前半注音」與「後半注音」兩格都要填。';
  const e1 = clone(it.el);
  const e2 = clone(it.el);
  e1.c = cs.slice(0, cut).join('');
  e2.c = cs.slice(cut).join('');
  e1.k = String(k1);
  e2.k = String(k2);
  m.items.splice(idx, 1,
    { b: true, el: e1, c0: e1.c, k0: e1.k, pend: false, fresh: true },
    { b: true, el: e2, c0: e2.c, k0: e2.k, pend: false, fresh: true });
  return '';
}
function wAttachLost(m, li, from, to) {        // 掛不上的條 → 掛到選取的散字上（補函第 16 條用例）
  const lo = m.lost[li];
  if (!lo) return '';
  const seg = m.items.slice(from, to);
  if (!seg.length) return '請先在框裡選取要掛上的字。';
  if (seg.some(x => x.b)) return '選取範圍裡已有帶注音的詞塊。';
  const el = clone(lo.el);
  const c = seg.map(x => x.s).join('');
  const pend = c !== el.c;
  el.c = c;
  m.items.splice(from, to - from, { b: true, el, c0: lo.el.c, k0: el.k, pend, fresh: false });
  m.lost.splice(li, 1);
  return '';
}
function wDropLost(m, li) { m.lost.splice(li, 1); return ''; }

// 模型 → op（或 {err}）。驗證只做前置篩；正式判準在伺服器端的 validate_op。
function wholeBuild(path, old, m) {
  if (m.lost.length) {
    return { err: `還有 ${m.lost.length} 條注音沒掛上（框下方灰色那幾條）：請選取要掛的字按「掛到選取處」，或刪掉。` };
  }
  const nv = wholeValue(m);
  if (!nv.t.trim()) return { err: '整葉不得為空。' };
  if (/[\r\n]/.test(nv.t)) return { err: '修正值不得含換行。' };
  if (cpLen(nv.t) > 300) return { err: '修正值過長（>300 字元）＝疑似整段重寫，請改用文字說明。' };
  if (m.items.some(x => x.b && x.fresh && !String(x.el.k || ''))) {
    return { err: '新加的詞塊要有注音（雙擊該詞塊輸入）。' };
  }
  // U258（C453）：起點也比——只把注音搬到另一個相同的字（文字、注音都沒變）也是一筆修改；
  //   舊值的 `at` 不算內容（新值不帶），比對前剝掉。
  const oldR = (old.r || []).map(e => { const x = clone(e); delete x.at; return x; });
  if (nv.t === old.t && JSON.stringify(nv.r) === JSON.stringify(oldR)
      && JSON.stringify(nv.a) === JSON.stringify(old.a)) return { err: '沒有改到東西。' };
  return { op: { path: pathToArr(path), old, new: nv } };
}

// 疊加層：整葉 op 的新值 → 站面單位（起點取 op 自帶的 a；不在瀏覽器重跑 attach_ruby）
function wholeUnitsView(v) {
  const m = wholeModel(v);
  return m.items.map(it => (it.b
    ? { u: it.el.c, r: { k: it.el.k, tn: tnOf(it.el), lang: ('tone' in it.el) ? 'tw' : 'jp' } }
    : { u: it.s }));
}

// ── 整葉框的 DOM 層 ──
let WM = null;          // 目前框裡的模型
let WREG = [];          // 詞塊登記表（DOM 的 data-wi 指這裡）
let WSEL = -1;          // 正在小編輯器裡改的詞塊（items 索引）

function wBlockHTML(it, wi) {
  const tn = tnOf(it.el);
  const rt = esc(it.el.k || '') + (tn ? `<sup class="tn">${esc(tn)}</sup>` : '');
  const tip = it.pend ? '改了字、注音還是舊的（待確認）；雙擊可改'
    : (it.flip ? `剛改成${'tone' in it.el ? '台文音節' : '日文注音'}（待確認）；雙擊可改` : '雙擊改字或注音');
  return `<span class="wblk${it.pend ? ' pend' : ''}${it.fresh ? ' fresh' : ''}${it.flip ? ' flip' : ''}"`
    + ` contenteditable="false" data-wi="${wi}" title="${tip}">`
    + `<ruby>${esc(it.el.c)}<rt>${rt}</rt></ruby></span>`;
}
function wRender() {
  const box = $('#edwtext');
  if (!box || !WM) return;
  WREG = [];
  let h = '';
  let run = '';
  for (const it of WM.items) {
    if (it.b) {
      if (run) { h += esc(run); run = ''; }
      WREG.push(it);
      h += wBlockHTML(it, WREG.length - 1);
    } else {
      run += it.s;
    }
  }
  if (run) h += esc(run);
  box.innerHTML = h;
  const lost = $('#edwlost');
  if (lost) {
    lost.innerHTML = WM.lost.length
      ? '<span class="src">沒掛上的注音：</span>' + WM.lost.map((lo, i) =>
        `<span class="wlost">${esc(lo.el.c)}／${esc(lo.el.k || '（空）')}`
        + `<button type="button" data-lost="${i}" data-act="attach">掛到選取處</button>`
        + `<button type="button" data-lost="${i}" data-act="drop">刪掉</button></span>`).join('')
      : '';
  }
  const pend = WM.items.filter(x => x.b && x.pend).length;
  const flip = WM.items.filter(x => x.b && x.flip).length;
  if ($('#edwstat')) {
    $('#edwstat').textContent = (pend ? `有 ${pend} 個詞塊改了字、注音還是舊的（橘色）：送出前請確認讀音，不改也可以送。` : '')
      + (flip ? `有 ${flip} 個詞塊改了類（日文注音↔台文音節，紫色虛線）：送出前請確認。` : '');
  }
}

// DOM → items。文字節點＝散字；`.wblk`＝詞塊（同一塊第二次出現＝複製貼上的副本，當散字）；
//   其他元素（瀏覽器打字時可能包出 div／span）往下走；`<br>` 略過。
function wParseNodes(nodes, out, seen) {
  for (const nd of nodes || []) {
    if (nd.nodeType === 3) {
      for (const s of Array.from(String(nd.nodeValue || '').replace(/[\r\n]/g, ''))) out.push({ b: false, s });
      continue;
    }
    if (nd.nodeType !== 1) continue;
    const wi = nd.getAttribute ? nd.getAttribute('data-wi') : null;
    if (wi != null && WREG[+wi] && !seen.has(+wi)) {
      seen.add(+wi);
      out.push(WREG[+wi]);
      continue;
    }
    if (wi != null) {                            // 副本：只留它的字
      const it = WREG[+wi];
      for (const s of Array.from(String(it ? it.el.c : ''))) out.push({ b: false, s });
      continue;
    }
    if ((nd.tagName || '').toUpperCase() === 'BR') continue;
    wParseNodes(nd.childNodes, out, seen);
  }
  return out;
}
function wSync() {
  const box = $('#edwtext');
  if (box && WM) WM.items = wParseNodes(box.childNodes, [], new Set());
}
// DOM 位置 → items 索引（文字節點每個碼位一格、詞塊一格）
function wIsBlk(nd) { return nd.nodeType === 1 && nd.getAttribute && nd.getAttribute('data-wi') != null; }
function wIndexOf(box, node, offset) {
  let idx = 0;
  let res = -1;
  const visit = nd => {
    if (nd === node) {
      if (nd.nodeType === 3) {
        res = idx + cpLen(String(nd.nodeValue || '').slice(0, offset).replace(/[\r\n]/g, ''));
        return true;
      }
      let k = 0;                                   // 元素節點：offset＝第幾個子節點之前
      for (const ch of nd.childNodes) {
        if (k >= offset) break;
        idx += wCount(ch);
        k += 1;
      }
      res = idx;
      return true;
    }
    if (nd.nodeType === 3) { idx += cpLen(String(nd.nodeValue || '').replace(/[\r\n]/g, '')); return false; }
    if (nd.nodeType !== 1) return false;
    if (wIsBlk(nd)) {
      if (nd.contains && nd.contains(node)) { res = idx; return true; }   // 選取落在詞塊裡＝該塊之前
      idx += 1;
      return false;
    }
    for (const ch of nd.childNodes) if (visit(ch)) return true;
    return false;
  };
  visit(box);
  return res;
}
function wCount(nd) {
  if (nd.nodeType === 3) return cpLen(String(nd.nodeValue || '').replace(/[\r\n]/g, ''));
  if (nd.nodeType !== 1) return 0;
  if (wIsBlk(nd)) return 1;
  let n = 0;
  for (const ch of nd.childNodes) n += wCount(ch);
  return n;
}
function wSelection() {
  const box = $('#edwtext');
  const sel = window.getSelection ? window.getSelection() : null;
  if (!box || !sel || !sel.rangeCount) return null;
  const rg = sel.getRangeAt(0);
  if (!box.contains(rg.startContainer) || !box.contains(rg.endContainer)) return null;
  const a = wIndexOf(box, rg.startContainer, rg.startOffset);
  const b = wIndexOf(box, rg.endContainer, rg.endOffset);
  if (a < 0 || b < 0) return null;
  return [Math.min(a, b), Math.max(a, b)];
}
// 2026-10-13（操作者交辦第 3 點）：提示原本只寫在框底 `#edithint`（備註欄下方），框一捲動就看不到
//   ⇒「拆開」被擋時像是按了沒反應。改寫在按鈕旁：小編輯器開著＝寫在小編輯器裡，否則寫在框頂按鈕列下。
function wHint(msg) {
  const inBlk = !!($('#edwblk') && $('#edwblk').classList.contains('on'));
  if ($('#edwblkmsg')) $('#edwblkmsg').textContent = inBlk ? (msg || '') : '';
  if ($('#edwmsg')) $('#edwmsg').textContent = inBlk ? '' : (msg || '');
}

// C338（操作者本機實測回報）：在框裡用鍵盤刪掉／蓋掉一個詞塊＝那條注音跟著刪（補函 ㈡），但人多半是
//   想「改字」（先刪再打），注音就這樣靜靜沒了——改字留舊注音要從「雙擊詞塊→字欄」做。
//   ⇒ 每次鍵盤輸入前先留一份快照；輸入後若有詞塊不見了，框下方立刻講清楚刪了哪幾條注音，並給「復原」。
let W_SNAP = null;      // 最近一次輸入之前的 items／lost
let W_UNDO = null;      // 刪掉詞塊那一次輸入之前的快照（「復原」回到這裡）
function wGoneBlocks(prevItems, nowItems) {
  const now = new Set((nowItems || []).filter(x => x.b));
  return (prevItems || []).filter(x => x.b && !now.has(x));
}
function wGoneNote(gone) {
  const el = $('#edwgone');
  if (!el) return;
  if (!gone || !gone.length) { el.innerHTML = ''; el.classList.remove('on'); return; }
  el.innerHTML = `剛才刪掉了帶注音的詞塊：${gone.map(x => `「${esc(x.el.c)}／${esc(x.el.k || '（空）')}」`).join('')}，`
    + '注音也一起刪了。若是要<b>改字</b>而不是刪詞：按「復原」，再雙擊該詞塊、在「字」欄改。'
    + '<button type="button" id="edwundo">復原</button>';
  el.classList.add('on');
}
// C406（M062 子單 5 §三 邊界 3）：參照槽開整葉框時的提示。元素只在開框時才建（`entry.html` 不加），
//   讀者模式的頁面 DOM 因此一個字都不變；其他葉開框時藏起來。
const W_REF_NOTE = '這是參照槽：框裡是這一義的整片原文。〔〕外的字是參照註（dissect_ref_slot 以字串形判槽）'
  + '——改目標詞請改〔〕裡的字；拿掉「＝〔」或「〕」會讓這一義不再被當成參照。';
function wRefNote(on) {
  let el = $('#edwref');
  const box = $('#edwtext');
  if (!el && on && box && box.parentNode && document.createElement) {
    el = document.createElement('p');
    el.id = 'edwref';
    el.className = 'src warn';
    box.parentNode.insertBefore(el, box);
  }
  if (!el) return;
  el.textContent = on ? W_REF_NOTE : '';
  el.style.display = on ? '' : 'none';
}
function wCheckGone(prev) {
  const gone = wGoneBlocks(prev.items, WM.items);
  if (gone.length) { W_UNDO = prev; wGoneNote(gone); }
}
function wNewEl(path) {                       // 新加的注音：台文例句＝音節形，其餘＝日文形
  return /\.tw$/.test(path) ? { c: '', k: '', tone: '', nasal: false, asp: false } : { c: '', k: '' };
}
// C394（M062 子單 3）：日釋／日文例句裡的詞塊在「日文注音」與「台文音節」之間改類。判日台的唯一依據是
//   元素有沒有 `tone` 鍵（wOpenBlock／wholeUnitsView／export 的 ruby_view 皆同）⇒ 改類＝加上或拿掉
//   `tone`／`nasal`／`asp` 三鍵；`wSetBlock` 只改既有鍵（新鍵進不去），所以另寫這支。
//   切到台文：同一塊先前切過日文＝照當時拿掉的鍵、值、順序還原（往返不漂移：現庫有 {c,k,tone}、
//     {c,k,tone,nasal}、tone／asp／nasal 順序者，不能一律補三鍵）；否則補 `tone:''`（第 1 調的既有寫法之一；
//     站主 LINE 澄清不擋空 tone）、`nasal:false`、`asp`＝假名裡有「·」（同 wPojFill 的送氣規則）。
//   切到日文：拿掉三鍵、留一份在 `twKeys` 供切回。
//   不改類：台文例句（`tw_ruby` 不收日文形）；帶校訂層 `ed`／`orig`／`note` 的塊（兩向都不得碰，改走文字說明）。
const W_TW_KEYS = ['tone', 'nasal', 'asp'];
function wSetLang(m, idx, lang, path) {
  const it = m.items[idx];
  if (!it || !it.b) return '那裡不是詞塊。';
  if (lang !== 'tw' && lang !== 'jp') return '改類只有「日文注音」與「台文音節」兩種。';
  if (/\.tw$/.test(String(path || ''))) return '台文例句的詞塊一律是台文音節，不能改成日文注音。';
  if (W_NOTE_KEYS.some(k => k in it.el)) return '帶校訂紀錄的詞塊不能在這裡改類（請改用文字說明）。';
  const isTw = 'tone' in it.el;
  if (it.tw0 == null) it.tw0 = isTw;
  if (lang === 'tw' && !isTw) {
    const saved = it.twKeys || { tone: '', nasal: false, asp: String(it.el.k || '').indexOf(W_ASP_DOT) >= 0 };
    for (const k of Object.keys(saved)) it.el[k] = saved[k];
  } else if (lang === 'jp' && isTw) {
    it.twKeys = {};
    for (const k of Object.keys(it.el)) {
      if (W_TW_KEYS.indexOf(k) >= 0) { it.twKeys[k] = it.el[k]; delete it.el[k]; }
    }
  }
  it.flip = ('tone' in it.el) !== it.tw0;
  return '';
}
function wOpenBlock(idx) {
  const it = WM && WM.items[idx];
  const pane = $('#edwblk');
  if (!it || !it.b || !pane) return;
  WSEL = idx;
  $('#edwc').value = it.el.c;
  $('#edwk').value = String(it.el.k || '');
  const tw = 'tone' in it.el;
  // C394：日文注音／台文音節切換——台文例句不給；帶校訂層的塊鎖灰（見 wSetLang）
  const locked = W_NOTE_KEYS.some(k => k in it.el);
  $('#edwlangrow').style.display = /\.tw$/.test(String((editSlot && editSlot.path) || '')) ? 'none' : '';
  for (const b of [$('#edwlangjp'), $('#edwlangtw')]) {
    b.disabled = locked;
    b.classList.toggle('on', (b.dataset.lang === 'tw') === tw);
  }
  $('#edwlangnote').textContent = locked ? '帶校訂紀錄（ed／orig／note）的詞塊不能在這裡改類，請改用文字說明。'
    : (it.flip ? '這一塊剛改了類（紫色虛線），送出前請確認。' : '');
  $('#edwtw').style.display = tw ? '' : 'none';
  if (tw) {
    $('#edwtone').value = String(it.el.tone == null ? '' : it.el.tone);
    $('#edwnasal').checked = !!it.el.nasal;
    $('#edwasp').checked = !!it.el.asp;
  }
  // 拆開：前半／後半注音各一格（原本前半借用上面「注音」格＝要先手動刪掉後半，沒人看得懂）；
  //   一個字的詞塊拆不了＝不顯示拆開列、改顯示一句說明。
  const nc = cpLen(it.el.c);
  pane.classList.toggle('single', nc < 2);
  $('#edwcut').max = String(Math.max(1, nc - 1));
  $('#edwcut').value = '1';
  $('#edwk1').value = String(it.el.k || '');
  $('#edwk2').value = '';
  // POJ 自動換算（第 5 點）：只給台文音節詞塊（日文注音不是 POJ）
  $('#edwpojrow').style.display = tw ? '' : 'none';
  // 2026-10-14（操作者截圖：在日文注音詞塊「表ハス」打 khah）：欄名依詞塊類別講清楚
  $('#edwklab').textContent = tw ? '台語注音（片假名；可直接打 POJ）'
    : '日文注音（片假名；可直接打 POJ，只換假名、不帶調號）';
  $('#edwpoj').value = '';
  $('#edwprev').textContent = '';
  if ($('#edwblkmsg')) $('#edwblkmsg').textContent = '';
  if ($('#edwkmsg')) $('#edwkmsg').textContent = '';
  pane.classList.add('on');
  if ($('#edwmsg')) $('#edwmsg').textContent = '';
  $('#edwk').focus();
}
function wCloseBlock() {
  WSEL = -1;
  if ($('#edwblk')) $('#edwblk').classList.remove('on');
  if ($('#edwblkmsg')) $('#edwblkmsg').textContent = '';
}

// 2026-10-13（第 5 點）：台文詞塊的 POJ → 片假名／調號／鼻音／送氣。轉換一律走站上 `poj_converter.js`
//   的 `pojToKana`（與音節框 `sylPreview` 同一支，不另寫轉換器）。回傳形狀 node 實測：
//   `pojToKana('chhùn')`＝`['ツ·ヌ','3']`、`('thiaⁿ')`＝`['チ̄·ア','1n']`、`('chhun')`＝`['ツ·ヌ','']`。
//   ⚠ 第 1 調：轉換器時而回 '1'、時而回 ''（無調號），資料裡兩種都有（tw_ruby 實數 '1' 774／'' 2252）
//   ⇒ 換算出第 1 調時沿用該詞塊原本的寫法（原本 '1' 就留 '1'，否則落空），不擅自改體例。
//   送氣＝假名裡有「·」（資料實數：有「·」者 2141 筆 asp=true、僅 1 筆例外）。
const W_ASP_DOT = '·';
function wPojFill(poj, oldTone) {
  if (!poj || typeof pojToKana !== 'function') return null;
  let got = null;
  try { got = pojToKana(poj); } catch (e) { got = null; }
  if (!Array.isArray(got) || !got[0]) return null;
  const m = /^([1-8]?)(n?)$/.exec(String(got[1] || ''));
  if (!m) return null;
  let tone = m[1];
  if (tone === '1' || tone === '') tone = (String(oldTone) === '1') ? '1' : '';
  return { k: got[0], tone, nasal: m[2] === 'n', asp: got[0].indexOf(W_ASP_DOT) >= 0 };
}
function wPojPreview() {
  if (WSEL < 0 || !WM) return;
  const it = WM.items[WSEL];
  if (!it || !('tone' in it.el)) return;
  const poj = $('#edwpoj').value.trim();
  if (!poj) { $('#edwprev').textContent = ''; return; }
  const r = wPojFill(poj, it.el.tone);
  if (!r) { $('#edwprev').textContent = '換不出來（請確認拼法）'; return; }
  $('#edwk').value = r.k;
  $('#edwtone').value = r.tone;
  $('#edwnasal').checked = r.nasal;
  $('#edwasp').checked = r.asp;
  $('#edwk1').value = r.k;
  $('#edwprev').textContent = `→ ${tokDisp(r)}（確認後按「套用」）`;
}
// 2026-10-14（操作者實測回報：附件四是把 POJ 直接打在「注音（片假名）」格，另開的 POJ 欄沒人看到）
//   ⇒ 台文詞塊的注音格本身也收 POJ：打字時只預告，離開這格／按 Enter／按「套用」才換成片假名。
//   打字中途不換＝「ch」打一半就被換成假名、後面接不下去。
const W_LATIN = /[A-Za-z]/;
function wKanaPoj(commit) {
  if (WSEL < 0 || !WM) return true;
  const it = WM.items[WSEL];
  if (!it) return true;
  const v = $('#edwk').value.trim();
  if (!('tone' in it.el)) {
    // 日文注音詞塊（2026-10-14 操作者裁：這裡也要能打 POJ 自動換）：日文注音的資料只有「字／注音」
    //   兩欄、沒有調號／鼻音／送氣 ⇒ 只填片假名（送氣「·」在假名裡照留），調號不帶。
    const say = $('#edwkmsg');
    if (!W_LATIN.test(v)) { say.textContent = ''; return true; }
    const r = wPojFill(v, '');
    if (!r) { say.textContent = `「${v}」換不出片假名（請確認 POJ 拼法）`; return false; }
    if (!commit) {
      say.textContent = `POJ「${v}」→ ${r.k}（離開這格、按 Enter 或「套用」就換過去）`;
      return true;
    }
    $('#edwk').value = r.k;
    $('#edwk1').value = r.k;
    say.textContent = `已把 POJ「${v}」換成 ${r.k}（日文注音沒有調號欄，只填片假名）`;
    return true;
  }
  if (!W_LATIN.test(v)) {
    if (!$('#edwpoj').value.trim()) $('#edwprev').textContent = '';
    return true;
  }
  const r = wPojFill(v, it.el.tone);
  if (!r) {
    $('#edwprev').textContent = `「${v}」換不出片假名（請確認 POJ 拼法）`;
    return false;
  }
  if (!commit) {
    $('#edwprev').textContent = `POJ「${v}」→ ${tokDisp(r)}（離開這格、按 Enter 或「套用」就換過去）`;
    return true;
  }
  $('#edwk').value = r.k;
  $('#edwtone').value = r.tone;
  $('#edwnasal').checked = r.nasal;
  $('#edwasp').checked = r.asp;
  $('#edwk1').value = r.k;
  $('#edwprev').textContent = `已把 POJ「${v}」換成 ${tokDisp(r)}`;
  return true;
}

// 2026-10-13（第 4 點）：整葉框的符號鈕。代替符在資料裡是一般的字「ー」（U+30FC，表頭幾個字就幾個），
//   輕聲是一般字元「--」（例句台文 263 筆）——鍵盤本來就刪得掉，但夥伴打不出正確的「ー」（常打成「一」或「－」）。
//   插入＝取代目前選取（沒選取＝插在游標處）；選取範圍裡有帶注音的詞塊＝連注音一起換掉（照樣跳「復原」）。
const W_SYMS = ['ー', '--', '□', '〳〵', '〴〵', '、', '。', '・', '「', '」'];
function wInsertSym(sym) {
  const s = wSelection();
  if (!s) { wHint('請先在上面的框裡點一下要插入的位置（或選取要換掉的字），再按符號。'); return; }
  wSync();
  const prev = { items: WM.items.slice(), lost: WM.lost.slice() };
  wDelete(WM, s[0], s[1]);
  wInsert(WM, s[0], sym);
  wCloseBlock();
  wRender();
  wCheckGone(prev);
  wHint('');
}
function wAfter(msg) { wHint(msg); if (!msg) { wCloseBlock(); wRender(); } }
function wBind() {
  const box = $('#edwtext');
  if (!box || box.dataset.bound) return;
  box.dataset.bound = '1';
  box.addEventListener('keydown', ev => { if (ev.key === 'Enter') ev.preventDefault(); });
  box.addEventListener('beforeinput', () => {
    if (WM) W_SNAP = { items: wParseNodes(box.childNodes, [], new Set()), lost: WM.lost.slice() };
  });
  box.addEventListener('input', () => {
    if (!WM || !W_SNAP) return;
    WM.items = wParseNodes(box.childNodes, [], new Set());
    wCheckGone(W_SNAP);
    W_SNAP = null;
  });
  box.addEventListener('paste', ev => {
    ev.preventDefault();
    const txt = ((ev.clipboardData && ev.clipboardData.getData('text/plain')) || '').replace(/[\r\n]+/g, '');
    const s = wSelection();
    wSync();
    const prev = { items: WM.items.slice(), lost: WM.lost.slice() };
    if (s) { wDelete(WM, s[0], s[1]); wInsert(WM, s[0], txt); wRender(); wCheckGone(prev); }
  });
  $('#edwgone').addEventListener('click', ev => {
    if (!ev.target.closest('#edwundo') || !W_UNDO) return;
    WM.items = W_UNDO.items;
    WM.lost = W_UNDO.lost;
    W_UNDO = null;
    wGoneNote(null);
    wCloseBlock();
    wRender();
  });
  box.addEventListener('dblclick', ev => {
    const blk = ev.target.closest && ev.target.closest('.wblk');
    if (!blk) return;
    ev.preventDefault();
    wSync();
    wOpenBlock(WM.items.indexOf(WREG[+blk.getAttribute('data-wi')]));
  });
  $('#edwadd').addEventListener('mousedown', ev => ev.preventDefault());   // 留住框裡的選取
  $('#edwadd').addEventListener('click', () => {
    const s = wSelection();
    if (!s) { wHint('請先在框裡選取要加注音的字。'); return; }
    wSync();
    const msg = wAddRuby(WM, s[0], s[1], wNewEl(editSlot.path));
    if (msg) { wHint(msg); return; }
    wHint('');
    wRender();
    wOpenBlock(s[0]);
  });
  $('#edwlost').addEventListener('click', ev => {
    const btn = ev.target.closest('button[data-lost]');
    if (!btn) return;
    const li = +btn.dataset.lost;
    if (btn.dataset.act === 'drop') { wSync(); wDropLost(WM, li); wAfter(''); return; }
    const s = wSelection();
    if (!s) { wHint('請先在框裡選取要掛上的字。'); return; }
    wSync();
    wAfter(wAttachLost(WM, li, s[0], s[1]));
  });
  $('#edwok').addEventListener('click', () => {
    if (WSEL < 0) return;
    const it = WM.items[WSEL];
    if (!wKanaPoj(true)) {
      wHint('注音格裡的 POJ 換不出片假名，請改正拼法或直接打片假名。');
      return;
    }
    const p = { c: $('#edwc').value.trim(), k: $('#edwk').value.trim() };
    if (it && 'tone' in it.el) {
      p.tone = $('#edwtone').value;
      if ('nasal' in it.el) p.nasal = $('#edwnasal').checked;
      if ('asp' in it.el) p.asp = $('#edwasp').checked;
    }
    wAfter(wSetBlock(WM, WSEL, p));
  });
  // C394：改類。已打在「字」「注音」格、還沒按「套用」的值照留（改類只動鍵組，不吃掉人正在打的字）
  $('#edwlangrow').addEventListener('click', ev => {
    const b = ev.target.closest('.edwlang');
    if (!b || b.disabled || WSEL < 0) return;
    const keep = { c: $('#edwc').value, k: $('#edwk').value };
    const msg = wSetLang(WM, WSEL, b.dataset.lang, editSlot && editSlot.path);
    if (msg) { wHint(msg); return; }
    const idx = WSEL;
    wRender();
    wOpenBlock(idx);
    $('#edwc').value = keep.c;
    $('#edwk').value = keep.k;
    $('#edwk1').value = keep.k;
    wKanaPoj(false);
  });
  $('#edwdel').addEventListener('click', () => { if (WSEL >= 0) { wDelete(WM, WSEL, WSEL + 1); wAfter(''); } });
  $('#edwmerge').addEventListener('click', () => { if (WSEL >= 0) wAfter(wMerge(WM, WSEL)); });
  $('#edwsplit').addEventListener('click', () => {
    if (WSEL < 0) return;
    wAfter(wSplit(WM, WSEL, parseInt($('#edwcut').value, 10), $('#edwk1').value.trim(), $('#edwk2').value.trim()));
  });
  $('#edwpoj').addEventListener('input', wPojPreview);
  $('#edwk').addEventListener('input', () => wKanaPoj(false));
  $('#edwk').addEventListener('blur', () => wKanaPoj(true));
  $('#edwk').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); wKanaPoj(true); } });
  const syms = $('#edwsyms');
  syms.innerHTML = W_SYMS.map(
    c => `<button type="button" class="symbtn" data-sym="${esc(c)}">${esc(c)}</button>`).join('');
  // mousedown 先擋掉＝按鈕不搶焦點，框裡的游標／選取才留得住（click 時 wSelection 還讀得到）
  syms.addEventListener('mousedown', ev => { if (ev.target.closest('.symbtn')) ev.preventDefault(); });
  syms.addEventListener('click', ev => {
    const b = ev.target.closest('.symbtn');
    if (b) wInsertSym(b.dataset.sym);
  });
}

// ── C420（M065 §二.1①，站主准）：表頭分隔欄 `head.sep` 空值補齊＋值域＋表頭漢字擋連字號 ──
// 骨架 `sep` 九成九是 `[]`，而 export `op_source` 對空槽不出鍵 ⇒ 原本切換鈕一律打不開。
//   ⇒ 以 opsrc 的表頭音節數補成「ntok−1 個 ''」當現值；口徑＝`feedback_daily.head_sep_pad`
//   （`validate_op` 與 `apply_console.skel_sep_changes` 同呼的那一支）。**不改 export 的 opsrc 輸出**。
// ⚠ 下面兩個常數必須逐項等於 `feedback_daily.SEP_VALUES`／`KANJI_BAN_CH`（那一份是驗證器、是單一真相；
//   本表只是瀏覽器端的前置篩）；由 `website/build/test_head_sep_pad.py` 機械對版。
const SEP_VALUES = ['', '--', '|'];
const KANJI_BAN_CH = ['-', '－'];
function sepOldOf(src, i) {
  if (!src || !Array.isArray(src.kana)) return undefined;
  const n = Math.max(src.kana.length - 1, 0);
  if (!(Number.isInteger(i) && i >= 0 && i < n)) return undefined;
  const sep = Array.isArray(src.sep) ? src.sep : [];
  return i < sep.length ? sep[i] : '';
}
// ── C426（M065 第 8 件，站主准）：表頭人工腔口欄 `head.dial` ──
// 骨架鍵 `dial`：有填照填、「無」＝強制不升、缺鍵（''）＝走自動。新值只收三種：''／「無」／白名單成員以「、」相連（不重複）。
// ⚠ `DIAL_MEMBERS` 必須與 `export_site_data.DIAL_WHITELIST` 成員相同、`DIAL_MANUAL_NONE`／`DIAL_SEP` 必須與同名常數相等
//   （那一份＋`dial_value` 是驗證器用的單一真相；本表只是瀏覽器端的前置篩與選單）；由 `test_dial_multi_manual.py` 機械對版。
//   陣列序＝選單鈕的排列序，不是值的順序（值的順序＝校對者照原冊依序點選）。
//   U251（站主 M069_X5 §二）：地域註六值入白名單（白名單語義＝「腔口與地域」），接在腔名之後。
//   U398（站主 M083_X2 §七；C654）：加第七值「南部地方」。
//   U451（站主 M089_X1 §二.1；C742）：加第八值「安溪」。
const DIAL_MEMBERS = ['漳', '泉', '同', '同安', '同安音', '廈', '廈門', '潮',
  '臺北地方', '中部地方', '臺南地方', '臺中地方', '北部', '中南部', '南部地方', '安溪'];
const DIAL_MANUAL_NONE = '無';
const DIAL_SEP = '、';
function dialOldOf(src) {
  return (src && typeof src.dial === 'string') ? src.dial : '';
}
function dialNewOk(v) {
  if (typeof v !== 'string') return false;
  if (v === '' || v === DIAL_MANUAL_NONE) return true;
  const parts = v.split(DIAL_SEP);
  return parts.length === new Set(parts).size && parts.every(p => DIAL_MEMBERS.indexOf(p) >= 0);
}
function dialLabel(v) {
  if (v === '') return '自動（依原冊腔口註自動判）';
  if (v === DIAL_MANUAL_NONE) return '無（強制不升表頭）';
  return `（${v}）`;
}
// 點腔口鈕：目前是自動／無＝從這個成員重新開始；已含該成員＝拿掉；否則接在後面（點的順序＝值的順序）
function dialToggle(cur, m) {
  if (cur === '' || cur === DIAL_MANUAL_NONE) return m;
  const parts = cur.split(DIAL_SEP);
  const i = parts.indexOf(m);
  if (i >= 0) parts.splice(i, 1); else parts.push(m);
  return parts.join(DIAL_SEP);
}
function dialRender() {
  const s = editSlot;
  if (!s || s.mode !== 'dial') return;
  const shown = (ENTRY && ENTRY.head && ENTRY.head.dial) ? `（${ENTRY.head.dial}）` : '（不顯示）';
  $('#eddialnow').textContent = `人工欄現值：${dialLabel(s.old)}；站面目前顯示：${shown}`;
  const isMember = s.newDial !== '' && s.newDial !== DIAL_MANUAL_NONE;
  const parts = isMember ? s.newDial.split(DIAL_SEP) : [];
  const btn = (act, lab, on) =>
    `<button type="button" class="sepbtn dialbtn${on ? ' cur' : ''}" data-dial="${esc(act)}">${esc(lab)}</button>`;
  $('#eddialbtns').innerHTML = btn('', '自動', s.newDial === '')
    + btn(DIAL_MANUAL_NONE, '無（不升）', s.newDial === DIAL_MANUAL_NONE)
    + DIAL_MEMBERS.map(m => btn('+' + m, m, parts.indexOf(m) >= 0)).join('');
  $('#eddialnew').textContent = `將送出：${dialLabel(s.newDial)}`;
}

function kanjiBanErr(path, nw) {
  if (path !== 'head.kanji' || typeof nw !== 'string') return '';
  const hit = KANJI_BAN_CH.filter(c => nw.indexOf(c) >= 0);
  return hit.length
    ? `表頭漢字不得含「${hit.join('」「')}」：輕聲（--）與詞界（|）請雙擊假名之間的分隔、用切換鈕改。`
    : '';
}

// ── 雙擊的元素 → 槽位描述 ──────────────────────────────────────────────────
// 回 {mode, path, old, host}；mode ∈ syl（音節）／leaf（文字葉）／sep（切換鈕）／desc（描述）。
// **產不出 op 一律回 desc**——定案 §四 場 2 之 3 的「自動退描述模式並提示」。
function describeSlot(el) {
  const host = el.closest('[data-edit]');
  const editPath = host ? (host.dataset.edit || '') : '';
  const base = { mode: 'desc', path: '', old: null, editPath, host, why: '' };

  const sep = el.closest('.ksep');
  if (sep) {
    const i = parseInt(sep.dataset.ksep, 10);
    const cur = sepOldOf(OPSRC, i);
    if (typeof cur !== 'string') {
      return Object.assign(base, { why: '拿不到這一格分隔的原值（opsrc 未載入或沒有表頭音節）' });
    }
    return { mode: 'sep', path: `head.sep[${i}]`, old: cur, editPath, host, why: '' };
  }

  const dl = el.closest('.dial');                // C426：表頭腔口（團隊模式才掛 data-edit、才走得到這裡）
  if (dl) {
    if (!OPSRC) return Object.assign(base, { why: '拿不到表頭腔口欄的原值（opsrc 未載入）' });
    return { mode: 'dial', path: 'head.dial', old: dialOldOf(OPSRC), editPath, host, why: '' };
  }

  const kt = el.closest('.kt');
  if (kt) {
    const i = parseInt(kt.dataset.kt, 10);
    const tok = OPSRC && Array.isArray(OPSRC.kana) ? OPSRC.kana[i] : null;
    if (!tok) return Object.assign(base, { why: '拿不到這個音節的原值（opsrc 未載入）' });
    return { mode: 'syl', path: `head.kana[${i}]`, old: tok, editPath, host, why: '' };
  }

  // C338（U116 補函第 5 條 ㈠）：帶注音的文字葉（釋義／例句台文／例句日文）——雙擊該葉任何一個字，
  //   有注音、沒注音都一樣，開同一個整葉框。opsrc 沒載到或與站面對不上＝退回下面的舊路徑。
  const wHost = el.closest('[data-v2]');
  if (wHost) {
    const wp = wHost.dataset.v2 || '';
    const wa = pathToArr(wp);
    if (isWholePath(wa)) {
      const old = wholeOldOf(wa);
      if (old && old.t) return { mode: 'whole', path: wp, old, editPath, host, why: '' };
    }
  }

  // C406（M062 子單 5）：參照槽〔…〕＝版面 `refs[ri]`、資料是 `senses[sense_i].gloss.jp` 那一片葉
  //   ⇒ 經 `EDIT_TO_V2` 回到資料路徑、開同一個整葉框（不新增白名單形狀）。opsrc 沒帶整片＝說清楚為什麼。
  const refWp = layoutToV2(editPath);
  if (refWp) {
    const old = wholeOldOf(pathToArr(refWp));
    if (old && old.t) return { mode: 'whole', path: refWp, old, editPath, host, why: '', refSlot: true };
    return Object.assign(base, { why: '參照槽的整片原值沒載到（本頁 opsrc 尚未帶參照槽原文，重新發布後即可）' });
  }

  const rb = el.closest('.rb[data-ri]');
  const rbHost = el.closest('[data-rb]');
  if (rb && rbHost) {
    const ri = parseInt(rb.dataset.ri, 10);
    const rbPath = rbHost.dataset.rb || '';
    if (rbHost.dataset.rbk === 'token') {
      // `senses[i].examples[j].tw_ruby[k]`：整個 token
      const m = /^senses\[(\d+)\]\.examples\[(\d+)\]\.tw_ruby$/.exec(rbPath);
      const toks = (m && OPSRC && OPSRC.twr) ? OPSRC.twr[`${m[1]}.${m[2]}`] : null;
      const tok = toks ? toks[ri] : null;
      if (!tok) return Object.assign(base, { why: '拿不到這個音節的原值（opsrc 未載入）' });
      return { mode: 'syl', path: `${rbPath}[${ri}]`, old: tok, editPath, host, why: '' };
    }
    // `…gloss.ruby[j].k` 與 `…jp_ruby[k].k`：注音本身是字串葉
    const p = `${rbPath}[${ri}].k`;
    const old = leafOld(pathToArr(p));
    if (old == null) return Object.assign(base, { why: '拿不到這個注音的原值' });
    return { mode: 'leaf', path: p, old, editPath, host, why: '', leafLabel: '注音（假名）' };
  }

  const v2el = el.closest('[data-v2]');
  if (v2el) {
    const p = v2el.dataset.v2 || '';
    const old = leafOld(pathToArr(p));
    if (old == null || old === '') {
      return Object.assign(base, { why: '這一欄在資料層沒有對得上的整葉值（例：整槽參照）' });
    }
    if (!opKind(p)) return Object.assign(base, { why: '這個欄位不在 op 白名單內' });
    return { mode: 'leaf', path: p, old, editPath, host, why: '' };
  }

  return Object.assign(base, {
    why: editPath ? '這個欄位不在 op 白名單內（例：中譯、註、參照、書影）' : '',
  });
}

// ── 對話框 ─────────────────────────────────────────────────────────────────
const SYMS = ['□', 'ーー', '〳〵', '〴〵', '、', '。', '・', '「', '」'];

function showPane(mode) {
  for (const id of ['editsyl', 'editleaf', 'editsep', 'editdial', 'editdesc', 'editwhole', 'editzh']) {
    const el = $('#' + id);
    if (el) el.classList.toggle('on', id === 'edit' + mode);
  }
}

// 2026-10-13（操作者交辦第 1 點）：「POJ＋日文中譯」區的 POJ 與中譯是本站加的、不是原書內容
//   ⇒ 不問「數位化打錯／原書印面本身有誤」，類別歸「翻譯意見」（不進快車道、進翻譯場卡片）。
//   排除兩種在這一區裡、但其實是原書內容的格：表頭條（`data-edit="head"`）與中譯未出時暫列的
//   日文原文（`gloss_modern`，帶 `data-v2`）。只對描述模式生效——能產 op 的格一律是原書的葉。
function isOursSlot(el, s) {
  if (!el || !el.closest || !el.closest('[data-blockname="現代化對照"]')) return false;
  if (el.closest('[data-v2]')) return false;
  return (s.editPath || '') !== 'head';
}

function openEdit(el) {
  if (!TEAM.on) return;
  editTarget = el;
  editSlot = describeSlot(el);
  const s = editSlot;
  // C326：這一格已有排隊中的修正 ⇒ old 取疊加後的淨結果，不取已發布的原值。
  //   定案 §二 14「疊完可再修（新 op 的 old＝前一筆的 new）」；原本取原值 ⇒ 第二筆的 old
  //   對不上鏈、疊加層靜靜不畫，每小時工作套用時也對不上而退卡。
  let pend = s.path ? PATCHES.find(p => patchPathStr(p.op.path) === s.path) : null;
  if (pend && s.mode === 'whole' && !isWholeVal(pend.op.new)) {
    // C338：同一葉只許一種 op 排隊（補函第 9 條③）。排著的是舊型（字串葉）修正 ⇒ 整葉框的 old
    //   接不上它的鏈 ⇒ 這一次退描述模式，等它上站後再用整葉框改。
    Object.assign(s, { mode: 'desc', why: '這一葉已有排隊中的舊型修正，等它上站後再用整葉框改' });
    pend = null;
  }
  if (pend) s.old = pend.op.new;
  s.ours = (s.mode === 'desc') && isOursSlot(el, s);
  if (s.ours) {
    // C438（U246 ④）：現代卡中譯行＝預填現值全文的整句編輯框（其餘「本站加的」格照舊描述模式）
    const z = zhSlotOf(el);
    if (z) Object.assign(s, { mode: 'zh', path: z.path, old: z.old });
  }
  resetSendUi($('#editsend'), $('#editcancel'), $('#editsent'));
  $('#editbox').classList.toggle('zhslot', s.ours);
  { const lb = $('#editzh label.src'); if (lb && lb.dataset.def) lb.textContent = lb.dataset.def; }   // C597：審核模式標籤還原
  $('#editctx').textContent = s.path
    ? `條目 ${entryId}／槽位 ${s.path}`
    : `條目 ${entryId}／欄位 ${s.editPath || '（整條）'}`;
  $('#editnote').value = '';
  $('#editfix').querySelectorAll('input[name=edfix]').forEach(r => { r.checked = false; });
  $('#edithint').textContent = '';

  if (s.mode === 'syl') {
    $('#edkana').value = String(s.old.k || '');
    $('#edtone').value = String(s.old.tone == null ? '' : s.old.tone);
    $('#ednasal').checked = !!s.old.nasal;
    $('#edasp').checked = !!s.old.asp;
    $('#edpoj').value = '';
    sylPreview();
  } else if (s.mode === 'leaf') {
    $('#editleaflab').textContent = s.leafLabel || '整葉值';
    $('#editorig').value = s.old;
    $('#editnew').value = s.old;
    $('#edsyms').innerHTML = SYMS.map(
      c => `<button type="button" class="symbtn" data-sym="${esc(c)}">${esc(c)}</button>`).join('');
  } else if (s.mode === 'whole') {
    WM = wholeModel(s.old);
    W_SNAP = null;
    W_UNDO = null;
    wGoneNote(null);
    wCloseBlock();
    wRender();
    wRefNote(!!s.refSlot);
  } else if (s.mode === 'sep') {
    const opts = [['', '無（一般連寫）'], ['--', '-- 輕聲'], ['|', '| 詞界']];
    $('#edsepbtns').innerHTML = opts.map(([v, lab]) =>
      `<button type="button" class="sepbtn${v === s.old ? ' cur' : ''}" data-sep="${esc(v)}">${esc(lab)}</button>`
    ).join('');
    $('#edsepnow').textContent = `現值：${s.old === '' ? '（無）' : s.old}`;
  } else if (s.mode === 'dial') {
    s.newDial = s.old;
    dialRender();
  } else if (s.mode === 'zh') {
    $('#edzhtext').value = s.old;              // C438：預填現值全文，直接改成要的整句
  } else {
    // 退描述模式並提示為什麼（定案 §四 場 2 之 3）
    $('#editwhy').textContent = s.why
      ? `這一處產不出機器可讀的改法（${s.why}）⇒ 以文字說明送出，由站主判讀。`
      : '以文字說明送出，由站主判讀。';
    $('#editdesctext').value = '';
  }
  showPane(s.mode);
  zhRefReset();                                    // C675（U407）：中譯一併改（非參照改字＝藏）
  $('#editbox').classList.add('on');
  const first = { syl: '#edkana', leaf: '#editnew', sep: '#edsepbtns', dial: '#eddialbtns', desc: '#editdesctext',
                  whole: '#edwtext', zh: '#edzhtext' }[s.mode];
  const f = $(first);
  if (f && f.focus) f.focus();
}

// 音節編輯器的即時預覽（定案 §四 場 2 之 3：POJ 欄 → `pojToKana` 即時預覽站上渲染）
// ⚠ 轉換一律走站上既有的 `poj_converter.js`（`ENGINE_VERSION` 與 `v2_redo/kana_poj.py` 同步）
//   ——不在這裡另寫一份（M033 §0.3：複製即漂移）。
// ⚠ **兩支的回傳形狀是 node 實測的、不是照名字猜的**（C324 自抓，首版兩處都猜錯）：
//   `pojToKana(poj)` → `[假名, 調記字串]`（如 `['タ·ヌ','3']`、`['チ̄ウ','1n']`）或 `null`
//     ——不是物件。送氣記號 `·` 是**寫在假名裡**的，不另外回一個旗標。
//   `kanaToPoj(假名)` → **候選物件陣列**，每個帶 `.display`（帶調號的 POJ）與 `.ascii`；
//     無解時回空陣列。⚠ 空陣列在 JS 裡是 truthy，直接拿來做三元判斷會印出空括號。
function sylPreview() {
  const poj = $('#edpoj').value.trim();
  if (poj && typeof pojToKana === 'function') {
    try {
      const got = pojToKana(poj);
      if (Array.isArray(got) && got[0]) {
        $('#edkana').value = got[0];
        const m = /^([1-8]?)(n?)$/.exec(String(got[1] || ''));
        if (m) {
          // 顯示層第 1 調不標（`display_tn`）⇒ 反推時 '1' 與 '' 都落成空
          $('#edtone').value = (m[1] === '1') ? '' : m[1];
          $('#ednasal').checked = (m[2] === 'n');
          $('#edasp').checked = got[0].indexOf(W_ASP_DOT) >= 0;   // 2026-10-14：送氣跟著假名裡的「·」
        }
      }
    } catch (e) { /* 換不出來就讓使用者自己打假名 */ }
  }
  const tok = sylToken();
  let back = '';
  if (typeof kanaToPoj === 'function') {
    try {
      const cand = kanaToPoj(tokDisp(tok));
      back = (Array.isArray(cand) ? cand : [])
        .map(c => (c && c.display) || '').filter(Boolean).join('／');
    } catch (e) { back = ''; }
  }
  $('#edprev').textContent = `站上會顯示：${tokDisp(tok)}`
    + (back ? `（POJ ${back}）` : '（POJ 換不出來——假名或調號可能不合法）');
}

// 2026-10-14：音節框（表頭假名）的「假名」格也收 POJ——同整葉框注音格（`wKanaPoj`）的體例：
//   離開這格／按 Enter／送出時，假名格裡有羅馬字就搬進 POJ 欄、走 `sylPreview` 換算（不另寫轉換）。
function sylKanaPoj() {
  const v = $('#edkana').value.trim();
  if (!W_LATIN.test(v)) return;
  $('#edpoj').value = v;
  sylPreview();
}

// 表單 → 新 token。⚠ **鍵組必須與現值完全相同**（`validate_op`：不得增刪欄，note／ed 原樣保留）
function sylToken() {
  const old = (editSlot && editSlot.old) || {};
  const out = {};
  for (const k of Object.keys(old)) out[k] = old[k];
  out.k = $('#edkana').value.trim();
  if ('tone' in out) out.tone = $('#edtone').value;
  if ('nasal' in out) out.nasal = $('#ednasal').checked;
  if ('asp' in out) out.asp = $('#edasp').checked;
  return out;
}

// ══ C675（U407；站主 M083_X6 §五 採丁；附件 C664 U407 §七）：日譯參照字改字時「中譯一併改」 ══════════════
// 日譯欄（義項 `senses[i].gloss.jp`、例句 `senses[i].examples[j].jp`）在「…參照」子句裡改一字（或一詞），且同欄
//   中譯「參見／參照…條」段內恰有一處舊字 ⇒ 編輯框帶出中譯與預填改法，勾選「中譯一併改」**預設勾**（回函 §五.1）。
//   勾著送出＝op 多帶 `zh`＝{path, from, to, before}；快車道（fastlane_hourly.zh_ref_apply）再過三條機械檢查，
//   全過才與日譯同輪寫譯檔、記 rid；不過＝日譯照收、中譯不動。不勾＝照現路（要改中譯另報翻譯意見）。
//   義項層標記體（`zh_units` 有值）＝zh_resync 本會自動重對＝不帶出（防同一改兩路）。元素開框時才建（entry.html 不加）。
const REF_ZH_SEG_RE = /(?:參見|參照)[^（）。]*?條/g;
const REF_CHANGE_MAX = 6;
// 日譯改前後值（字串葉，或整葉 {t, r, a} 取 t）→ [舊字, 新字] 或 null。＝fastlane_hourly.ref_change 同一判式（碼位）。
function refChange(oldV, newV) {
  const ot = (oldV && typeof oldV === 'object') ? oldV.t : oldV;
  const nt = (newV && typeof newV === 'object') ? newV.t : newV;
  if (typeof ot !== 'string' || typeof nt !== 'string' || ot === nt) return null;
  const o = Array.from(ot), n = Array.from(nt);
  let p = 0;
  while (p < Math.min(o.length, n.length) && o[p] === n[p]) p++;
  let q = 0;
  while (q < Math.min(o.length, n.length) - p && o[o.length - 1 - q] === n[n.length - 1 - q]) q++;
  const fr = o.slice(p, o.length - q).join(''), to = n.slice(p, n.length - q).join('');
  if (!fr || !to || cpLen(fr) > REF_CHANGE_MAX || cpLen(to) > REF_CHANGE_MAX) return null;
  if (/[（）。、]/.test(fr + to) || (fr + to).indexOf('參照') >= 0) return null;
  if (!/^[^（）。]*參照/.test(o.slice(o.length - q).join(''))) return null;
  return [fr, to];
}
function zhRefSlot(pathStr) {
  let m = /^senses\[(\d+)\]\.gloss\.jp$/.exec(pathStr || '');
  if (m) return { zp: `senses[${m[1]}].zh`, si: +m[1], xi: null };
  m = /^senses\[(\d+)\]\.examples\[(\d+)\]\.jp$/.exec(pathStr || '');
  if (m) return { zp: `senses[${m[1]}].examples[${m[2]}].zh`, si: +m[1], xi: +m[2] };
  return null;
}
// 純函式（測試直接呼）：→ null 或 {path, from, to, before, after}
function zhRefProposal(pathStr, oldV, newV, zh, marked) {
  const sl = zhRefSlot(pathStr);
  if (!sl) return null;
  const rc = refChange(oldV, newV);
  if (!rc) return null;
  const [fr, to] = rc;
  if (typeof zh !== 'string' || !zh) return null;
  if (sl.xi === null && marked) return null;
  const segs = Array.from(zh.matchAll(REF_ZH_SEG_RE), g => [g.index, g.index + g[0].length]);
  const hits = [];
  for (let k = zh.indexOf(fr); k >= 0; k = zh.indexOf(fr, k + 1)) {
    if (segs.some(([a, b]) => a <= k && k + fr.length <= b)) hits.push(k);
  }
  if (hits.length !== 1) return null;
  const k = hits[0];
  return { path: sl.zp, from: fr, to, before: zh, after: zh.slice(0, k) + to + zh.slice(k + fr.length) };
}
const ZHREF_DEFAULT_ON = true;               // 回函 §五.1：「中譯一併改」預設勾選
let ZHREF_TOUCHED = false;                   // 使用者在本次開框動過勾選＝保留他的選擇
function zhRefCur() {
  const s = editSlot;
  if (!s || !(s.mode === 'leaf' || s.mode === 'whole') || !ENTRY) return null;
  const sl = zhRefSlot(s.path);
  if (!sl) return null;
  let nv;
  if (s.mode === 'whole') {
    if (!WM) return null;
    wSync();
    nv = wholeValue(WM);
  } else {
    nv = $('#editnew') ? $('#editnew').value : null;
  }
  const sn = (ENTRY.senses || [])[sl.si];
  const tgt = sn ? (sl.xi === null ? sn : (sn.examples || [])[sl.xi]) : null;
  if (!tgt) return null;
  return zhRefProposal(s.path, s.old, nv, tgt.zh, Array.isArray(tgt.zh_units) && tgt.zh_units.length > 0);
}
function zhRefEl() {
  // 照「這一筆是哪一種」單選鈕寫法：<label><input> 文字</label> 同一行；放在該框之後、「備註」之前
  let el = $('#edzhref');
  const fix = $('#editfix');
  if (!el && fix && fix.parentNode && document.createElement) {
    el = document.createElement('label');
    el.id = 'edzhref';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'edzhrefon';
    cb.addEventListener('change', () => { ZHREF_TOUCHED = true; });
    const lb = document.createElement('span');
    lb.id = 'edzhreflab';
    el.appendChild(cb);
    el.appendChild(lb);
    fix.parentNode.insertBefore(el, fix.nextSibling);
  }
  return el;
}
function zhRefRefresh() {
  const pr = zhRefCur();
  const el = pr ? zhRefEl() : $('#edzhref');
  if (!el) return pr;
  el.style.display = pr ? '' : 'none';
  if (!pr) return pr;
  const cb = $('#edzhrefon');
  if (cb && !ZHREF_TOUCHED) cb.checked = ZHREF_DEFAULT_ON;
  const lb = $('#edzhreflab');
  if (lb) lb.textContent = ` 中譯一併改：${pr.before} → ${pr.after}`;
  return pr;
}
function zhRefReset() {
  ZHREF_TOUCHED = false;
  const el = $('#edzhref');
  if (el) el.style.display = 'none';
  zhRefRefresh();
}
// 送出時：勾著且提議仍成立 ⇒ 回傳要掛到 op 上的 `zh`；否則 null
function zhRefForSend() {
  const pr = zhRefCur();
  const cb = $('#edzhrefon');
  if (!pr || !cb || !cb.checked) return null;
  return { path: pr.path, from: pr.from, to: pr.to, before: pr.before };
}

// ── 送出 ───────────────────────────────────────────────────────────────────
function sameToken(a, b) {
  const ka = Object.keys(a || {}).sort();
  const kb = Object.keys(b || {}).sort();
  if (ka.join('\u0001') !== kb.join('\u0001')) return false;
  return ka.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

function buildOp() {
  const s = editSlot;
  if (!s || s.mode === 'desc') return null;
  if (s.mode === 'whole') {
    if (!isWholePath(pathToArr(s.path)) || !WM) return null;
    wSync();
    return wholeBuild(s.path, s.old, WM);
  }
  const arr = pathToArr(s.path);
  const kind = opKind(s.path);
  if (!arr || !kind) return null;
  if (s.mode === 'syl') {
    if (kind !== 'token') return null;
    sylKanaPoj();
    if (W_LATIN.test($('#edkana').value)) return { err: '假名格裡的 POJ 換不出片假名，請改正拼法或直接打片假名。' };
    const nw = sylToken();
    if (!nw.k) return { err: '假名不得為空。' };
    if (sameToken(nw, s.old)) return { err: '沒有改到東西。' };
    return { op: { path: arr, old: s.old, new: nw } };
  }
  if (s.mode === 'dial') {
    const nd = s.newDial;
    if (typeof nd !== 'string') return { err: '請先選一個值。' };
    if (nd === s.old) return { err: '沒有改到東西。' };
    if (!dialNewOk(nd)) return { err: '腔口只收「自動」「無」或腔口鈕的組合。' };
    return { op: { path: arr, old: s.old, new: nd } };
  }
  const nw = (s.mode === 'sep') ? s.newSep : $('#editnew').value;
  if (typeof nw !== 'string') return { err: '請先選一個值。' };
  if (nw === s.old) return { err: '沒有改到東西。' };
  if (s.mode === 'sep' && SEP_VALUES.indexOf(nw) < 0) return { err: '分隔只收「無」「-- 輕聲」「| 詞界」三種。' };
  const kb = kanjiBanErr(s.path, nw);
  if (kb) return { err: kb };
  if (/[\r\n]/.test(nw)) return { err: '修正值不得含換行（整葉值是一行）。' };
  if (nw.length > 300) return { err: '修正值過長（>300 字元）＝疑似整段重寫，請改用文字說明。' };
  return { op: { path: arr, old: s.old, new: nw } };
}

const SENT_HINT = '已送出，頁面已即時顯示（校對中）；正式上站＝下一次整點發布'
                + '（通常一小時內，最慢隔日 08:00）';

// 送出的 note。描述模式＝說明，有備註時另起一行接「備註：…」；其餘模式＝備註。
// C326：原本描述模式只取說明，而對話框在描述模式照樣顯示備註欄 ⇒ 寫在備註欄的判讀依據
//   會靜靜掉（本機 wrangler 實測：中譯、表頭整列、例句整行幾筆的備註皆未入庫）。
function editNoteOf(mode, desc, extra) {
  const d = String(desc == null ? '' : desc).trim();
  const x = String(extra == null ? '' : extra).trim();
  if (mode !== 'desc') return x;
  if (!x) return d;
  return d ? `${d}\n備註：${x}` : `備註：${x}`;
}

// ── C438（U246 ③；站主 M069_X4 §三.3）：送出鈕鎖定＋送出後原地回饋 ─────────────────────────
//   ・送出中鈕鎖住（病灶＝63／100／140 ms 雙觸發三對）；成功後鈕維持鎖、改字「已送出」，框**不自動關**；
//     「取消」改「關閉」。後端另有一道 10 秒去重（`feedback.js DEDUP_SQL_*`），回 `dup` 時照實說。
//   ・訊息原地寫在框內，**不用 alert**（站主原話）；送不出去才寫送不出去。
const SENT_KIND_TAIL = {
  fix: '正式上站＝下一個整點（通常一小時內）。',
  print: '印錯件：下一個整點以校改模式上站（原印面記在 orig），站方事後追認。',
  trans: '翻譯意見：由審核者裁決，不會自動改到網站上；裁決前你可以撤回或重送整句。',
  desc: '由審核者判讀後處理。',
  review: '審核裁定：下一個整點寫進譯檔並發布（記修訂號）；原意見下會出現裁定行；整點前可在卡上撤回。',   // C597
};
function sentText(j, kind) {
  const fid = (j && j.fid) ? j.fid : '?';
  return `已送出，編號 ${fid}，校對中。` + (SENT_KIND_TAIL[kind] || '')
    + ((j && j.dup) ? '（剛才已送出過同一筆，這次沒有重複入列。）' : '');
}
function lockSend(btn, cancelBtn, busy) {
  if (btn) { btn.disabled = !!busy; btn.textContent = busy ? '送出中…' : '送出'; }
  if (cancelBtn) cancelBtn.disabled = !!busy;
}
function markSent(btn, cancelBtn) {
  if (btn) { btn.disabled = true; btn.textContent = '已送出'; }
  if (cancelBtn) { cancelBtn.disabled = false; cancelBtn.textContent = '關閉'; }
}
function resetSendUi(btn, cancelBtn, sentEl) {
  if (btn) { btn.disabled = false; btn.textContent = '送出'; }
  if (cancelBtn) { cancelBtn.disabled = false; cancelBtn.textContent = '取消'; }
  if (sentEl) sentEl.textContent = '';
}

// ── C438（U246 ④；站主 M069_X4 §三.4）：中譯行＝整句提議 ──────────────────────────────────
//   射程＝現代卡中譯行對應譯檔一格：義項中譯 `senses[i].zh`（`span.zh`）與例句中譯 `…examples[j].zh`
//   （現代化例句欄 `…examples[j].modern` 裡的 `.zhline`）。註／參照的中譯與原冊日文層不在內（照舊描述模式）。
//   → {path, old}（old＝站上現值全文）或 null。
const ZH_SENSE_RE = /^senses\[\d+\]\.zh$/;
const ZH_EX_MODERN_RE = /^(senses\[\d+\]\.examples\[\d+\])\.modern$/;
const ZH_PATH_RE = /^senses\[\d+\](\.examples\[\d+\])?\.zh$/;
function zhSlotOf(el) {
  const h = el && el.closest ? el.closest('[data-edit]') : null;
  if (!h) return null;
  const ed = h.getAttribute('data-edit') || '';
  let p = '';
  if (ZH_SENSE_RE.test(ed)) p = ed;
  else {
    const m = ZH_EX_MODERN_RE.exec(ed);
    if (m && el.closest('.zhline')) p = m[1] + '.zh';
  }
  if (!p) return null;
  const v = annResolve(ENTRY, p);
  return (typeof v === 'string' && v) ? { path: p, old: v } : null;
}
// 中譯提議的送件列（純函式；test_u246_submit 在 node 實跑）：路徑＋舊值全文＋新值全文、無 op、cat=翻譯意見
function zhProposalRec(o) {
  return { source: 'website', ts: o.ts, id: o.eid, block: o.block || o.path, path: o.path,
           before: o.old, after: o.now, note: o.note || '', cat: '翻譯意見', fixkind: '', token: o.token };
}
function zhProposalErr(old, now) {
  if (!now) return '中譯不得為空（要刪整句請用說明寫明，改走描述）。';
  if (now === old) return '沒有改到東西。';
  if (/[\r\n]/.test(now)) return '中譯是一行，不得含換行。';
  if (now.length > 600) return '中譯過長（>600 字元）。';
  return '';
}

async function submitEdit() {
  if (!editSlot || !TEAM.on) return;
  const s = editSlot;
  const btn = $('#editsend');
  if (btn && btn.disabled) return;                 // C438：送出中／已送出＝不再送
  if (s.mode === 'zh') return submitZh(s, btn);
  const fixEl = $('#editfix').querySelector('input[name=edfix]:checked');
  if (!fixEl && !s.ours) { $('#edithint').textContent = '請先選「數位化打錯」或「原書印面本身有誤」。'; return; }
  const fixkind = s.ours ? '' : fixEl.value;

  let op = null;
  let after = '';
  if (s.mode === 'desc') {
    after = '';
  } else {
    const b = buildOp();
    if (!b) { $('#edithint').textContent = '這一處產不出機器可讀的改法。'; return; }
    if (b.err) { $('#edithint').textContent = b.err; return; }
    op = b.op;
    after = (s.mode === 'syl') ? tokDisp(op.new) : (s.mode === 'whole') ? op.new.t : String(op.new);
    const zr = zhRefForSend();                     // C675（U407）：勾「中譯一併改」＝op 多帶 zh
    if (zr) op = Object.assign({}, op, { zh: zr });
  }
  // 「原書印面本身有誤」永遠走裁決（定案 §二 12）——不是快車道，但 op 照送：
  //   站主看得到機器可讀的改法，只是不自動套。
  if (s.mode === 'desc' && !$('#editdesctext').value.trim()) {
    $('#edithint').textContent = '請先寫說明。'; return;
  }
  const note = editNoteOf(s.mode, $('#editdesctext').value, $('#editnote').value);

  const rec = {
    source: 'website',
    ts: new Date().toISOString(),
    id: entryId,
    block: s.editPath || '',
    path: s.path || s.editPath || '',
    before: (s.mode === 'syl') ? tokDisp(s.old) : (s.mode === 'whole') ? s.old.t
      : (s.old == null ? '' : String(s.old)),
    after,
    note,
    cat: s.ours ? '翻譯意見' : '原冊改錯字',
    fixkind,
    token: TEAM.token,
  };
  if (op) rec.op = JSON.stringify(op);
  if (EDIT_CARD && editSlot === EDIT_CARD_SLOT) rec.card_id = EDIT_CARD.id;   // M072（C463）：✎ 開的框＝op 帶卡號
  const kind = s.ours ? 'trans' : !op ? 'desc' : (fixkind === '原書印面本身有誤' ? 'print' : 'fix');
  const card = rec.card_id ? EDIT_CARD : null;
  const sent = await postAndReport(rec, kind, btn);
  if (sent && card && isFbId(card.id)) {                      // C591：回報卡「修改」送出＝原地已處理（結不結由整點判）
    FB_DONE.set(card.id, { kind: 'edit', fid: 0 });
    if (card.cls !== 'trans') fbRemember(card.id, 'edit', LAST_POST_FID);   // C611（U365）甲層（fid 供重新整理後驗）
    paintFb();
    return;
  }
  if (sent && card && cardOpTouches(card, op, true)) {        // C476：修改動到卡問的字＝記號當場變已處理
    CARD_EDITED.add(card.id);
    paintCards();
  }
}

// C438：中譯整句提議送出（路徑＋舊值全文＋新值全文；不走快車道、不帶 op）
async function submitZh(s, btn) {
  if (FB_REVIEW && FB_REVIEW.slot === s) return submitReview(s, btn);   // C597：審核者兩鈕之「修改」
  const now = String($('#edzhtext').value || '').trim();
  const why = zhProposalErr(s.old, now);
  if (why) { $('#edithint').textContent = why; return; }
  const rec = zhProposalRec({ ts: new Date().toISOString(), eid: entryId, block: s.editPath, path: s.path,
                              old: s.old, now, note: String($('#editnote').value || '').trim(), token: TEAM.token });
  const sent = await postAndReport(rec, 'trans', btn);
  // C441（U250「修改重送」）：新件送成功才撤舊件（舊件送取消件＝兩筆不會同時掛著）；新件沒送出＝舊件不動
  if (sent && s.replaceFid) await sendCancels([s.replaceFid], '翻譯意見', s.path || '', null);
}

// C451（U256；站主 M071 §二）：送不出去要說原因。後端 500 現在回 `detail`＝例外文字；
//   D1 免費額度用完（Cloudflare 原文含 "daily row read limit"／"daily row write limit"）＝改說人話。
//   回應不是 JSON（網路斷、Cloudflare 錯誤頁）＝j 為 null ⇒ 退回「網路或伺服器問題」。
const D1_QUOTA_RE = /daily row (read|write) limit/i;
function isQuotaFail(j) { return !!(j && D1_QUOTA_RE.test(String(j.detail || ''))); }
function failReason(j) { return (j && (j.detail || j.err)) || '網路或伺服器問題'; }
function sendFailText(j) {
  if (isQuotaFail(j)) return '今日回報資料庫免費額度用完，台北時間 08:00 後再送。內容還在，不會不見。';
  return `送不出去（原因：${failReason(j)}），請稍後再試。內容還在，不會不見。`;
}
function cancelFailText(j) {
  if (isQuotaFail(j)) return '撤回送不出去（原因：今日回報資料庫免費額度用完），台北時間 08:00 後再試';
  return `撤回送不出去（原因：${failReason(j)}），請稍後再試`;
}

// C438：送出＋原地回饋＋重畫（三段各自報錯：送不出去／已送出但重畫失敗）
async function postAndReport(rec, kind, btn) {
  const cancelBtn = $('#editcancel');
  lockSend(btn, cancelBtn, true);
  $('#edithint').textContent = '';
  let j = null;
  try {
    const r = await fetch('/api/feedback', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, teamAuth()),
      body: JSON.stringify(rec),
    });
    j = await r.json().catch(() => null);      // C451：500 也讀 body（detail）；不再依 r.ok 丟掉
  } catch (err) { j = null; }
  if (!j || !j.ok) {
    lockSend(btn, cancelBtn, false);
    $('#edithint').textContent = sendFailText(j);
    return false;
  }
  LAST_POST_FID = (j && Number.isInteger(j.fid)) ? j.fid : 0;   // C597：審核「修改」之撤回用
  markSent(btn, cancelBtn);
  const sent = $('#editsent');
  if (sent) sent.textContent = sentText(j, kind);
  try {
    await rerender();                          // 送出即見：重抓待校清單、該槽以淨結果重畫（一格一個標記）
  } catch (err) {
    if (sent) sent.textContent += '（畫面重畫失敗，請重新整理頁面看「校對中」。）';
  }
  return true;                                 // C441：呼叫端（修改重送）據此才撤舊件
}

// ══ C324：疊加層（定案 §二 14）══════════════════════════════════════════════
// `GET /api/patches?id=` → status ∈ {queued, applied} 且有 op 的團隊列，按 fid 遞增。
// 鏈式套用：新 op 的 old ＝前一筆的 new ⇒ 逐筆比對「目前這一槽是什麼」，對不上就整筆不畫
// （寧可少疊一筆，也不要把別人送的字蓋到對不上的位置上）。
//
// ⚠ **這一層畫得出什麼、畫不出什麼，寫在這裡**：
//   ・注音葉（`…ruby[j].k`）與 token 型音節：直接換那一格注音盒的字＝精準。
//   ・`head.sep[i]`：換那一格分隔符。
//   ・**整段文字葉**（`gloss.jp`／`examples[j].tw|jp`）：換成**純文字**並標「校對中」——
//     不在瀏覽器裡重跑 ruby 掛載（那是 export `attach_ruby` 的事，在這裡另寫一份就是
//     M033 §0.3 說的「複製即漂移」，而且錯了沒有閘看得到）。注音會暫時不顯示，
//     下一次整點發布後由 export 正式重畫。這是**刻意的**，不是漏掉。
const PATCH_LABEL = { queued: '校對中', applied: '待上站' };
let PATCHES = [];

function patchBadge(p) {
  const b = document.createElement('span');
  b.className = 'patch ' + p.status;
  b.textContent = PATCH_LABEL[p.status] || p.status;
  b.title = `${p.reporter || ''}｜${PATCH_LABEL[p.status] || p.status}`
          + `（fid ${p.fid}）；正式上站＝下一次整點發布`;
  if (p.mine && TEAM.on) {                 // C326：只在該槽每一筆都是自己的、且都還 queued 時給
    const w = document.createElement('a');
    w.className = 'patchundo';
    w.href = '#';
    w.textContent = '撤回';
    // C338：頁內兩段式確認（不用 confirm()，理由見 withdraw）：第一下變「再按一次確定撤回」，4 秒內再按才送
    w.addEventListener('click', ev => {
      ev.preventDefault();
      if (w.dataset.armed === 'busy') return;
      if (w.dataset.armed === '1') { withdraw(p, w); return; }
      w.dataset.armed = '1';
      w.textContent = '再按一次確定撤回';
      setTimeout(() => {
        if (w.dataset.armed === '1') { w.dataset.armed = ''; w.textContent = '撤回'; }
      }, 4000);
    });
    b.appendChild(w);
  }
  return b;
}

function pathEls(arr) {
  const p = arr.join('\u0001');
  const root = $('#entry');
  if (!root) return [];
  if (p === 'head\u0001kanji') return Array.from(root.querySelectorAll('[data-v2="head.kanji"]'));
  if (arr[0] === 'head' && arr[1] === 'kana') {
    return Array.from(root.querySelectorAll(`.kt[data-kt="${arr[2]}"]`));
  }
  if (arr[0] === 'head' && arr[1] === 'sep') {
    return Array.from(root.querySelectorAll(`.ksep[data-ksep="${arr[2]}"]`));
  }
  if (arr.length === 2 && arr[0] === 'head' && arr[1] === 'dial') {   // C426
    return Array.from(root.querySelectorAll('.entryhead .dial'));
  }
  const last = arr[arr.length - 1];
  if (last === 'k' || last === 'c') {                    // ruby 葉
    const ri = arr[arr.length - 2];
    const rbPath = arr.slice(0, -2).join('.').replace(/\.(\d+)/g, '[$1]');
    return Array.from(root.querySelectorAll(`[data-rb="${rbPath}"]`))
      .map(h => h.querySelector(`.rb[data-ri="${ri}"]`)).filter(Boolean);
  }
  if (Number.isInteger(last)) {                          // token 型（tw_ruby[k]）
    const rbPath = arr.slice(0, -1).join('.').replace(/\.(\d+)/g, '[$1]');
    return Array.from(root.querySelectorAll(`[data-rb="${rbPath}"]`))
      .map(h => h.querySelector(`.rb[data-ri="${last}"]`)).filter(Boolean);
  }
  const lp = arr.join('.').replace(/\.(\d+)/g, '[$1]');   // 文字葉
  // C406（M062 子單 5）：參照槽義的釋義葉在站面是空的 gloss（字畫在參照槽那一行）
  //   ⇒ 疊加層畫在參照槽整行（`.refin`：槽前註＋〔…〕＋圈碼＋槽後註全出自這一片葉），不畫在空 gloss 上。
  const sn = (arr.length === 4 && arr[0] === 'senses' && arr[2] === 'gloss' && arr[3] === 'jp')
    ? ((ENTRY && ENTRY.senses) || [])[arr[1]] : null;
  if (sn && !(sn.gloss || []).length) {
    const hosts = [];
    for (const ri of refIdxOfSense(arr[1])) {
      for (const h of root.querySelectorAll(`[data-edit="refs[${ri}]"]`)) {
        const line = h.closest('.refin');
        if (line) hosts.push(line);
      }
    }
    if (hosts.length) return hosts;
  }
  return Array.from(root.querySelectorAll(`[data-v2="${lp}"]`));
}

// C420（M065 §二.4① 末句、純畫面）：台語例句的修正（`…examples[j].tw` 葉／整葉、`…tw_ruby[k]` token）
//   在現代卡那一行也要看得到「校對中」。現代卡畫的是現代化 POJ、不是原冊字 ⇒ **只掛徽章、不換字**
//   （換字由整點發布後 export 重畫）。日文例句、釋義、表頭不在現代卡台語行上＝不對位。
function modernTwKey(arr) {
  if (!Array.isArray(arr) || arr[0] !== 'senses' || arr[2] !== 'examples') return '';
  if (!(Number.isInteger(arr[1]) && Number.isInteger(arr[3]))) return '';
  const ok = (arr.length === 5 && arr[4] === 'tw')
          || (arr.length === 6 && arr[4] === 'tw_ruby' && Number.isInteger(arr[5]));
  return ok ? `senses[${arr[1]}].examples[${arr[3]}]` : '';
}
function modernEls(arr) {
  const k = modernTwKey(arr);
  const root = $('#entry');
  if (!k || !root) return [];
  return Array.from(root.querySelectorAll(`[data-v2m="${k}"]`));
}

function setAnn(rbEl, text) {
  const a = rbEl.querySelector('.ann');
  if (a) a.textContent = text;
}

function paintPatch(p, live) {
  const arr = (p.op && p.op.path) || null;
  if (!arr) return false;
  const els = pathEls(arr);
  if (!els.length) return false;
  const last = arr[arr.length - 1];
  for (const el of els) {
    if (isWholeVal(p.op.new)) {
      // C338：整葉 op 帶著起點 ⇒ 原冊區照 op 自帶的位置畫注音（不在瀏覽器重跑 attach_ruby）；
      //   現代化區（`gloss_modern`，畫的是 POJ）只換純文字、注音等整點發布後由 export 重畫。
      const ed = el.getAttribute('data-edit') || '';
      const modernRef = el.classList.contains('refin') && !!el.closest('[data-blockname="現代化對照"]');
      if (/\.gloss_modern$/.test(ed) || modernRef) el.textContent = String(p.op.new.t);
      else el.innerHTML = unitsHTML(wholeUnitsView(p.op.new), false);
    } else if (arr[0] === 'head' && arr[1] === 'kana') {
      const em = el.querySelector('sup.em');
      const tn = tnOf(p.op.new);
      el.innerHTML = esc(String(p.op.new.k || '')) + (tn ? `<sup class="tn">${esc(tn)}</sup>` : '');
      if (em) el.appendChild(em);
    } else if (arr[0] === 'head' && arr[1] === 'sep') {
      el.textContent = p.op.new === '--' ? '--' : (p.op.new ? ' ' : '');
    } else if (arr.length === 2 && arr[0] === 'head' && arr[1] === 'dial') {
      // C426：人工欄＝''（回到自動，判完的值要等整點發布才知道）／「無」／組合
      el.textContent = p.op.new === '' ? '（腔口：自動）'
        : p.op.new === DIAL_MANUAL_NONE ? '（腔口：不升）' : `（${p.op.new}）`;
    } else if (last === 'k') {
      setAnn(el, String(p.op.new));
    } else if (last === 'c') {
      el.classList.add('patched');                       // 底字換字：只標記，不動 DOM 結構
    } else if (Number.isInteger(last)) {
      setAnn(el, tokDisp(p.op.new));
    } else {
      el.textContent = String(p.op.new);                 // ⚠ 注音暫時不顯示（見上方長註）
    }
    el.classList.add('patched');
    el.appendChild(patchBadge(p));
  }
  for (const el of modernEls(arr)) {                     // C420：現代卡台語例句行＝只掛徽章、不換字
    el.classList.add('patched');
    el.appendChild(patchBadge(p));
  }
  if (live) PATCHES.push(p);
  return true;
}

// C326（甲案）：同一槽的多筆排隊修正合成**一個淨結果**再畫。
//   原本每一筆各畫一個標記、各帶一個撤回鈕 ⇒ 撤回（＝再送一筆反向 op）之後同一格變成兩個
//   「校對中」，反向那筆自己又帶撤回鈕，再按就把撤回撤回——標記永遠不消失（本機實測 fid 8–10）。
//   ・淨結果＝第一筆的 old → 最後一筆的 new；**淨結果等於原值（改了又撤回）＝不畫、不留標記**。
//   ・撤回鈕只在該槽每一筆都是自己送的、且都還 queued 時才給（不替別人撤、不撤已在處理的）。
//   ・鏈式比對（新 op 的 old ＝目前值）照舊；對不上的那一筆不算進來。
//   庫裡的列與每小時工作的套用順序都不變——本函式只決定「畫什麼」。
function netPatches(rows, baseOf, same, me) {
  const groups = new Map();
  for (const r of rows) {
    const op = r && r.op;
    if (!op || !Array.isArray(op.path)) continue;
    const key = op.path.join('\u0001');
    const g = groups.get(key);
    const base = g ? g.cur : baseOf(op.path, op);   // C338：整葉 op 的 base 要整葉現值（看 op 型別取）
    if (base != null && !same(base, op.old)) {
      console.warn('疊加層：old 對不上目前值，該筆不畫', r.fid, op.path.join('.'));
      continue;
    }
    if (g) {
      g.cur = op.new;
      g.rows.push(r);
    } else {
      groups.set(key, { path: op.path, origin: op.old, cur: op.new, rows: [r] });
    }
  }
  const out = [];
  for (const g of groups.values()) {
    if (same(g.origin, g.cur)) continue;
    const last = g.rows[g.rows.length - 1];
    out.push({
      fid: last.fid,
      fids: g.rows.map(r => r.fid),
      op: { path: g.path, old: g.origin, new: g.cur },
      status: g.rows.some(r => r.status === 'queued') ? 'queued' : 'applied',
      reporter: last.reporter,
      mine: !!me && g.rows.every(r => r.status === 'queued' && r.reporter === me),
    });
  }
  return out;
}

function patchPathStr(arr) {
  return arr.join('.').replace(/\.(\d+)/g, '[$1]');
}

function sameVal(a, b) {
  return (typeof a === 'string' || typeof b === 'string') ? a === b : sameToken(a, b);
}

// ══ C427（站主 M065 §二.4① 准；M050 §二 14 但書）：「已有人回報（校對中）」記號 ════════════════
// `/api/patches` 的 `reported`＝該條目團隊、queued、**沒有 op** 的列，只有 `{fid, path, block, cat}`
//   （伺服器端 SELECT 寫死、不含任何送件文字）。全員可見；記號本身**沒有送件文字**，只告訴人
//   「這裡已經有人報過、還在校對中」——C415 那 162 筆通報裡同欄同值重送 4 組 9 筆就是看不到這個。
// 落點：`path` 是版面 `data-edit` 值（修正框描述模式送的就是它）＝掛在該欄（文件序第一個）；
//   找不到或沒有 `path`＝掛在該區塊「回報錯誤」鈕後面（回報對話框送的 `block`＝四個鈕的 `data-block`；
//   修正框送的 `block` 也是 `data-edit` 值，故兩種都試）。都找不到＝不畫（不亂掛到別處）。
// 同一個落點多筆＝一個記號，滑鼠提示列 fid 與類別（不列人名、不列文字）。
const REPORTED_LABEL = '已有人回報（校對中）';
function reportedGroups(rows) {
  const out = [];
  const byKey = new Map();
  for (const r of rows || []) {
    if (!r || r.fid == null) continue;
    const path = String(r.path || '');
    const block = String(r.block || '');
    if (!path && !block) continue;
    const key = path + '\u0001' + block;
    let g = byKey.get(key);
    if (!g) { g = { path, block, fids: [], cats: [] }; byKey.set(key, g); out.push(g); }
    g.fids.push(r.fid);
    const c = String(r.cat || '');
    if (c && g.cats.indexOf(c) < 0) g.cats.push(c);
  }
  return out;
}
function reportedBadge(g) {
  const b = document.createElement('span');
  b.className = 'patch reported';
  b.textContent = REPORTED_LABEL;
  b.title = `已有人回報、校對中（fid ${g.fids.join('、')}${g.cats.length ? '｜' + g.cats.join('、') : ''}）`
          + '；送件內容在站方處理中，處理完記號自動消失';
  return b;
}
function attrSel(name, v) {
  return `[${name}="${String(v).replace(/["\\]/g, '\\$&')}"]`;
}
function paintReported(rows) {
  const root = $('#entry');
  if (!root) return 0;
  let n = 0;
  for (const g of reportedGroups(rows)) {
    let host = null;
    try {
      if (g.path) host = root.querySelector(attrSel('data-edit', g.path));
      if (!host && g.block) host = root.querySelector('.reportbtn' + attrSel('data-block', g.block))
                                 || root.querySelector(attrSel('data-edit', g.block));
    } catch (e) { host = null; }
    if (!host) { console.warn('「已有人回報」記號找不到落點、不畫', g.fids.join(','), g.path || g.block); continue; }
    const b = reportedBadge(g);
    if (host.classList.contains('reportbtn')) host.insertAdjacentElement('afterend', b);
    else host.appendChild(b);
    n += 1;
  }
  return n;
}

// ══ C427（站主 M065 §二.3②；M050 §二 14 但書）：未上站批注**只在團隊模式**顯示全文 ═════════════
// `/api/patches` 帶團隊鑰匙（`Authorization: Bearer`）才多回 `annots`＝該條目團隊、queued、`cat=批注`
//   的列（`{fid, path, quote, fixkind, note, before, reporter}`）；不帶鑰匙＝伺服器根本不回這個鍵。
// 畫法：新增那種＝批注卡尾多一列「校對中」、**不編正式序號**；修改既有一則＝在那則掛「校對中」並顯示
//   修改後內容（原文放提示）；刪除既有一則＝在那則掛「校對中：刪除」。
// 撤回＝自己送的、還在排隊的那一筆，送一筆**取消件**（`fixkind=取消`、`before`＝fid），快車道略過該 fid、
//   兩筆都結案（不新開團隊可用的 status PATCH 端點＝站主原句）。取消件本身與被取消那筆都不畫。
function pendingAnnotView(rows, me) {
  const list = (rows || []).filter(r => r && r.fid != null);
  const cancelled = new Set();
  for (const r of list) {
    if (String(r.fixkind || '') === ANNOT_KIND_CANCEL && /^\d+$/.test(String(r.before || '').trim())) {
      cancelled.add(+String(r.before).trim());
    }
  }
  const out = { adds: [], edits: {}, hides: {} };
  for (const r of list) {
    const k = String(r.fixkind || '');
    if (k === ANNOT_KIND_CANCEL || cancelled.has(+r.fid)) continue;
    const v = { fid: +r.fid, kind: k, text: String(r.note || ''), path: String(r.path || ''),
                quote: String(r.quote || ''), nid: String(r.before || '').trim(),
                mine: !!me && r.reporter === me };
    if (v.nid && ANNOT_NID_RE.test(v.nid)) {
      (k === ANNOT_KIND_DEL ? out.hides : out.edits)[v.nid] = v;   // 同一則多筆＝最後一筆（fid 遞增）
    } else if (!v.nid) {
      out.adds.push(v);
    }
  }
  return out;
}
function pendingBadge(v, label) {
  const b = document.createElement('span');
  b.className = 'patch queued';
  b.textContent = label;
  b.title = `fid ${v.fid}；還沒上站（下一個整點由快車道處理），只有團隊模式看得到`;
  if (v.mine) {
    const w = document.createElement('a');
    w.className = 'patchundo';
    w.href = '#';
    w.textContent = '撤回';
    w.addEventListener('click', ev => {                // 兩段式確認（同 patchBadge；不用 confirm()）
      ev.preventDefault();
      if (w.dataset.armed === 'busy') return;
      if (w.dataset.armed === '1') { cancelAnnot(v, w); return; }
      w.dataset.armed = '1';
      w.textContent = '再按一次確定撤回';
      setTimeout(() => { if (w.dataset.armed === '1') { w.dataset.armed = ''; w.textContent = '撤回'; } }, 4000);
    });
    b.appendChild(w);
  }
  return b;
}
function ensureAnnotList() {
  let ul = document.querySelector('#entry section.annots ul.anlist');
  if (ul) return ul;
  const before = document.querySelector('#entry [data-blockname="原冊數位化"]');
  if (!before) return null;
  const sec = document.createElement('section');
  sec.className = 'card annots';
  sec.setAttribute('data-blockname', '批注');
  sec.innerHTML = '<details open><summary>做工á人批注<span class="ancnt">0</span></summary><ul class="anlist"></ul></details>';
  before.parentNode.insertBefore(sec, before);
  return sec.querySelector('ul.anlist');
}
function paintPendingAnnots(rows) {
  if (!TEAM.on) return 0;
  const v = pendingAnnotView(rows, TEAM.name);
  let n = 0;
  for (const [nid, x] of Object.entries(v.edits).concat(Object.entries(v.hides))) {
    const li = document.getElementById(nid);
    if (!li) continue;
    li.classList.add('pending');
    if (v.hides[nid] === x) {
      li.classList.add('pendel');
      li.appendChild(pendingBadge(x, '校對中：刪除'));
    } else {
      const t = li.querySelector('.antext');
      if (t) { t.title = '上站中的原文：' + t.textContent; t.textContent = x.text; }
      const k = li.querySelector('.ankind');
      if (k && x.kind) k.textContent = x.kind;
      li.appendChild(pendingBadge(x, '校對中：修改'));
    }
    n += 1;
  }
  if (v.adds.length) {
    const ul = ensureAnnotList();
    for (const x of v.adds) {
      if (!ul) break;
      const li = document.createElement('li');
      li.className = 'anitem pending';
      li.innerHTML = `<span class="anback off" title="還沒上站、不編序號">·</span>`
        + `<span class="ankind">${esc(x.kind)}</span><span class="antext">${esc(x.text)}</span>`;
      if (x.path) li.title = '錨點：' + x.path + (x.quote ? `（${x.quote}）` : '');
      li.appendChild(pendingBadge(x, '校對中'));
      ul.appendChild(li);
      n += 1;
    }
  }
  return n;
}
async function cancelAnnot(v, link) {
  if (!TEAM.on) return;
  if (link) { link.textContent = '撤回中…'; link.dataset.armed = 'busy'; }
  const rec = { source: 'website', ts: new Date().toISOString(), id: entryId, block: '批注',
                cat: ANNOT_CAT, fixkind: ANNOT_KIND_CANCEL, before: String(v.fid),
                note: `取消批注件 fid ${v.fid}`, token: TEAM.token };
  let j = null;
  try {
    const r = await fetch('/api/feedback', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, teamAuth()),
      body: JSON.stringify(rec),
    });
    j = await r.json().catch(() => null);      // C451（U256）：500 也讀 body 取原因
    if (!j || !j.ok) throw new Error('bad');
  } catch (e) {
    if (link) { link.textContent = cancelFailText(j); link.dataset.armed = ''; }
    return;
  }
  if (link) link.textContent = '已撤回（下一個整點結案）';
  try { await rerender(); } catch (e) { if (link) link.textContent = '已撤回；請重新整理頁面'; }  // C438：不整頁重新整理
}

async function loadPatches() {
  let list = [];
  FB_SRV = null;                                 // C611（U365）：本輪沒讀到＝不認回、不清本機記憶
  try {
    const r = await fetch('/api/patches?id=' + encodeURIComponent(entryId),
                          { cache: 'no-store', headers: teamAuth() });
    if (!r.ok) return;
    const j = await r.json();
    list = (j && j.ok && j.patches) || [];
    CARD_PENDING_OPS = [];                       // C476：排隊中的 op（卡槽本身那一型＝重新整理後仍認「已修改」）
    for (const row of list) {
      if (!row || row.status !== 'queued') continue;
      try { const op = JSON.parse(row.op); if (op && typeof op === 'object') CARD_PENDING_OPS.push(op); } catch (e) { /* 略 */ }
    }
    if (j && j.ok) {
      // M072（C463）：`卡確認`（排隊中的 ✓）不是待校回報＝不畫「已有人回報」，改記成卡的已結狀態
      CARD_ACKED = new Set((j.reported || []).filter(r => r && r.cat === CARD_CAT).map(r => String(r.path || '')));
      // C603（U353 之二）：帶卡號的 ✓ 列以卡號認；path 集合只收不帶卡號者（舊列／舊 API＝退路，同 C603 之前）
      CARD_ACKED_IDS = new Set((j.reported || []).filter(r => r && r.cat === CARD_CAT && r.card_id).map(r => String(r.card_id)));
      if (CARD_ACKED_IDS.size) {
        CARD_ACKED = new Set((j.reported || []).filter(r => r && r.cat === CARD_CAT && !r.card_id).map(r => String(r.path || '')));
      }
      // C597：`審核裁定`（審核者兩鈕之件）同理不是待校回報
      // C606（U358；站主 M080_X1 §三.1）：機械類卡「不改」（`卡不改`）同理不是待校回報＝不畫「已有人回報」
      //   （C603 通報 §五.1 病灶）；接在 C597 那段之後另濾一次＝C597 那段字串原樣保留（測試突變錨點）
      paintReported(j.reported ? j.reported.filter(r => !(r && (r.cat === CARD_CAT || r.cat === FB_CAT_REVIEW)))
                                           .filter(r => !(r && r.cat === FB_CAT_NO)) : []);
    }
    if (j && j.ok && Array.isArray(j.annots)) paintPendingAnnots(j.annots);   // C427：團隊模式才有這個鍵
    FB_TRANS_ROWS = (j && j.ok && Array.isArray(j.trans)) ? j.trans : [];      // C597：翻譯類卡依 fid 對提議
    if (j && j.ok && Array.isArray(j.trans)) paintTrans(j.trans);             // C438：同上（中譯提議／翻譯意見）
    // C611（U365）：團隊模式＋有回報卡才算（接在 paintReported 之後＝test_reported_marker F6「呼叫前不看團隊鑰匙」）
    if (TEAM.on && FB_CARDS.length) FB_SRV = fbSrvFrom(j);
  } catch (e) { return; }
  const rows = [];
  for (const row of list) {
    let op = null;
    try { op = JSON.parse(row.op); } catch (e) { continue; }
    rows.push({ fid: row.fid, op, status: row.status, reporter: row.reporter });
  }
  const baseOf = (path, op) => (isWholeVal(op && op.old) ? wholeOldOf(path)
    : opKind(path.join('.').replace(/\.(\d+)/g, '[$1]')) === 'token' ? null : leafOld(path));
  for (const p of netPatches(rows, baseOf, sameVal, TEAM.on ? TEAM.name : '')) {
    if (paintPatch(p, false)) PATCHES.push(p);
  }
}

// 撤回＝送一筆反向 op（定案 §二 14）。只對自己送的、還沒上站（queued）那些開放。
// C326：p 是 netPatches 合成的淨結果 ⇒ 反向 op 一步回到原值（不是只退最後一筆）。
// C338：確認改在頁內做（`patchBadge` 的兩段式按鈕），**不用 `confirm()`**——瀏覽器的對話框
//   會被靜默擋掉而回 false（app 內嵌瀏覽器窗格、或使用者勾過「不要讓此頁再顯示對話框」），
//   撤回就一按沒反應、也不告訴人為什麼（C338 操作者本機實測回報；窗格內 confirm() 1ms 回 false）。
// C438（U246 ②；站主 M069_X4 §三.2「取消件擴到修正件」）：撤回**改送取消件**（同 C427 批注的形狀：
//   `fixkind=取消`、`before`＝被取消那筆 fid），不再送反向 op。理由（站主逐筆翻的 7 筆）：反向 op 是另一筆
//   修正件——兩筆都會落地、帳上多兩列 rid、後審表多兩列；取消件受理＝兩筆都不落地、`reverted`／`superseded`。
//   淨結果合了多筆（`p.fids`）＝每一筆各送一張取消件。`/api/patches` 對「已有取消件排隊」的列當場不再回
//   （`NOT_CANCELLED`）＝重畫後就看不到它，不必等整點。只對自己送的、還 queued 的開放（`p.mine` 照舊）。
function cancelRec(fid, cat, path) {
  return { source: 'website', ts: new Date().toISOString(), id: entryId, block: path || cat,
           path: path || '', cat, fixkind: '取消', before: String(fid), note: `取消 fid ${fid}`, token: TEAM.token };
}
async function sendCancels(fids, cat, path, link) {
  if (!TEAM.on) return;
  if (link) { link.textContent = '撤回中…'; link.dataset.armed = 'busy'; }
  let j = null;
  try {
    for (const f of fids) {
      j = null;                                  // 每張各自判（前一張的成功回應不得冒充這一張的原因）
      const r = await fetch('/api/feedback', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, teamAuth()),
        body: JSON.stringify(cancelRec(f, cat, path)),
      });
      j = await r.json().catch(() => null);    // C451（U256）：500 也讀 body 取原因
      if (!j || !j.ok) throw new Error('bad');
    }
  } catch (e) {
    if (link) { link.textContent = cancelFailText(j); link.dataset.armed = ''; }
    return;
  }
  if (link) link.textContent = '已撤回（下一個整點結案）';
  try { await rerender(); } catch (e) { if (link) link.textContent = '已撤回；請重新整理頁面'; }
}
async function withdraw(p, link) {
  await sendCancels(p.fids || [p.fid], '原冊改錯字', p.op.path.join('.').replace(/\.(\d+)/g, '[$1]'), link);
}

// ══ C438（U246 ④；站主 M069_X4 §三.4）：中譯提議與翻譯意見（團隊模式限定）══════════════════════
// `/api/patches` 帶團隊鑰匙才多回 `trans`＝該條目 queued、無 op 的翻譯類列（含 C332 前沒有 role 的舊列）。
// 畫法：現值照畫，後面接淺灰一段——
//   ・提議（after 非空）＝「（校對者名：改完的整句）」；送件時的舊值已和現值不同＝加 `stale` 標、提示寫明。
//   ・意見（after 空；積壓約 405 筆多是這型）＝「（名・意見 月-日：說明）」，不當替換句畫。
//   ・掛在對應的中譯行（`senses[i].zh`／`…examples[j].zh`）；沒有路徑或找不到該行＝列在「POJ＋日文中譯」卡頭下。
//   ・自己送的（團隊列、暱稱相同）掛「撤回」＝送取消件。
// 結構：每一筆一個 `.zhprop[data-fid]`，收在 `.zhprops` 容器裡；C441（U250）的「AI 複核」「裁定」
//   兩段接在同一筆 `.zhprop` 裡面（`.zhai`／`.zhverdict` 子元素），不另開區塊（見下方 `zhPropEl`）。
function zhHostEls(path) {
  const root = $('#entry');
  if (!root) return [];
  if (ZH_SENSE_RE.test(path)) return Array.from(root.querySelectorAll(`[data-edit="${path}"]`));
  const m = /^(senses\[\d+\]\.examples\[\d+\])\.zh$/.exec(path);
  if (m) return Array.from(root.querySelectorAll(`[data-edit="${m[1]}.modern"] .zhline`));
  return [];
}
// C479：D1 `received`＝UTC（`datetime('now')`）→ 顯示台灣時間（+8）；只認「YYYY-MM-DD HH:MM」開頭，其餘原樣（四處同式＝test_tw_time）
function twTime(s){var m=/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(s==null?'':s));if(!m)return String(s==null?'':s);var d=new Date(Date.UTC(+m[1],m[2]-1,+m[3],+m[4]+8,+m[5]));function p(n){return (n<10?'0':'')+n;}return d.getUTCFullYear()+'-'+p(d.getUTCMonth()+1)+'-'+p(d.getUTCDate())+' '+p(d.getUTCHours())+':'+p(d.getUTCMinutes());}
function transText(x) {
  const who = x.reporter || '（未署名）';
  if (x.after) return `（${who}：${x.after}）`;
  const md = twTime(x.received).slice(5, 10);   // C479：UTC 16:00 後＝台灣隔天
  return `（${who}・意見${md ? ' ' + md : ''}：${String(x.note || '').trim()}）`;
}
function transStale(x) {
  if (!x.after || !x.before || !ZH_PATH_RE.test(x.path || '')) return false;
  const cur = annResolve(ENTRY, x.path);
  return typeof cur === 'string' && cur !== x.before;
}
// ══ C441（U250；站主 M069_X4 §四之二.1–.3）：同一筆 `.zhprop` 裡接「AI 複核」「裁定」兩行 ══════════════
//   ・AI 複核（`.zhai`）＝出卡時 AI 給的意見：明標 AI、寫「複核意見」不寫「裁定」、供參考。
//   ・裁定（`.zhverdict`）三型：准／不准／改裁。不准、改裁一定帶原因；改裁＝原提議畫刪除線（`.struck`），
//     下接「改為『最終值』＋理由」。資料＝`verdict_note`（JSON；產生端 `review_live/status_writeback.py`）。
//   ・保留期（以裁定日計時；`transPhase`）：准＝提議行於上線消、「准・已上線」留 3 天；不准／改裁＝14 天全顯、
//     之後摺成小記號（提示仍含原因與最終值）、再 30 天消；AI 複核行隨裁定收。
//   ・裁定行出現前：自己送的掛「修改」（整句框預填自己的原提議；送出新件後對舊件送取消件）與「撤回」。
const VERDICT_KEEP = { '准': 3, '不准': 14, '改裁': 14 };
const VERDICT_FOLD = 30;
function verdictOf(x) {
  if (!x || !x.verdict_note || !/^(published|rejected|superseded)$/.test(String(x.status || ''))) return null;
  let d = null;
  try { d = JSON.parse(x.verdict_note); } catch (e) { return null; }
  if (!d || !VERDICT_KEEP[d.v] || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.at || ''))) return null;
  return d;
}
function dayDiff(a, b) {                 // 'YYYY-MM-DD' 兩日相差天數（b − a；UTC 曆日、不受時區影響）
  const p = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) : NaN; };
  return Math.round((p(b) - p(a)) / 86400000);
}
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// → {show: 'full'|'fold'|'hide', v, why, final, online}（純函式；test_u250_display 在 node 實跑）
//   cur＝站上該格現值（可省略＝不判上線）。
function transPhase(x, today, cur) {
  const d = verdictOf(x);
  if (!d) return { show: 'full', v: null };
  const age = dayDiff(d.at, today);
  const base = { v: d.v, why: String(d.why || ''), final: String(d.final || ''), at: d.at, age };
  if (d.v === '准') {
    const online = !!x.after && typeof cur === 'string' && cur === x.after;
    return Object.assign(base, { show: age > VERDICT_KEEP['准'] ? 'hide' : 'full', online });
  }
  if (age > VERDICT_KEEP[d.v] + VERDICT_FOLD) return Object.assign(base, { show: 'hide' });
  return Object.assign(base, { show: age > VERDICT_KEEP[d.v] ? 'fold' : 'full' });
}
function verdictText(ph) {
  if (ph.v === '准') return `（裁定：准・${ph.online ? '已上線' : '待上線'}${ph.why ? '——' + ph.why : ''}）`;
  if (ph.v === '不准') return `（裁定：不准——${ph.why}）`;
  return `（裁定：改為「${ph.final}」——${ph.why}）`;
}
function aiText(x) {
  return `（AI 複核意見・供參考：${String(x.ai_note || '').trim()}）`;
}
function zhPropEl(x) {
  const cur = ZH_PATH_RE.test(x.path || '') ? annResolve(ENTRY, x.path) : undefined;
  const ph = transPhase(x, todayISO(), cur);
  if (ph.show === 'hide') return null;
  const s = document.createElement('span');
  const stale = !ph.v && transStale(x);    // C441：已裁定的件（准＝已套上）不再提示「舊值已和現值不同」
  s.className = 'zhprop' + (x.after ? '' : ' opinion') + (stale ? ' stale' : '');
  s.dataset.fid = String(x.fid);
  if (ph.show === 'fold') {
    // 摺疊：只留小記號，提示仍含原因與最終值（站主 §四之二.3）
    s.className += ' zhfold';
    s.textContent = `〔${ph.v}〕`;
    s.title = `fid ${x.fid}｜${transText(x)}｜${verdictText(ph)}｜裁定日 ${ph.at}`;
    return s;
  }
  if (!(ph.v === '准' && ph.online)) {      // 准且已上線＝提議行消、只留裁定行
    const t = document.createElement('span');
    t.className = 'zhpropt' + (ph.v === '改裁' ? ' struck' : '');
    t.textContent = transText(x);
    s.appendChild(t);
  }
  s.title = `fid ${x.fid}｜${x.after ? '中譯提議（審核者裁決前不改站上值）' : '翻譯意見'}`
    + (stale ? '｜⚠ 送件時的舊值已和現值不同（譯文後來改過）' : '');
  if (x.ai_note && String(x.ai_note).trim()) {
    const a = document.createElement('span');
    a.className = 'zhai';
    a.textContent = aiText(x);
    a.title = 'AI 出卡時給的複核意見，不是裁定；裁定以審核者那一行為準';
    s.appendChild(a);
  }
  if (ph.v) {
    const v = document.createElement('span');
    v.className = 'zhverdict v-' + { '准': 'ok', '不准': 'no', '改裁': 'alt' }[ph.v];
    v.textContent = verdictText(ph);
    v.title = `審核者裁定（${ph.at}）`;
    s.appendChild(v);
    return s;                               // 已裁定＝不再給修改／撤回
  }
  if (TEAM.on && x.role === 'team' && x.reporter && x.reporter === TEAM.name) {
    if (x.after && ZH_PATH_RE.test(x.path || '')) {
      const r = document.createElement('a');
      r.className = 'patchundo zhrevise';
      r.href = '#';
      r.textContent = '修改';
      r.addEventListener('click', ev => { ev.preventDefault(); reviseZh(x); });
      s.appendChild(r);
    }
    const w = document.createElement('a');
    w.className = 'patchundo';
    w.href = '#';
    w.textContent = '撤回';
    w.addEventListener('click', ev => {
      ev.preventDefault();
      if (w.dataset.armed === 'busy') return;
      if (w.dataset.armed === '1') { sendCancels([x.fid], '翻譯意見', x.path || '', w); return; }
      w.dataset.armed = '1';
      w.textContent = '再按一次確定撤回';
      setTimeout(() => { if (w.dataset.armed === '1') { w.dataset.armed = ''; w.textContent = '撤回'; } }, 4000);
    });
    s.appendChild(w);
  }
  return s;
}
// C441：修改重送＝開同一格的整句框、預填自己的原提議與說明；送出成功後對舊件送取消件（`submitZh`）
function reviseZh(x) {
  const els = zhHostEls(x.path || '');
  if (!els.length || !TEAM.on) return false;
  openEdit(els[0]);
  if (!editSlot || editSlot.mode !== 'zh' || editSlot.path !== x.path) return false;
  editSlot.replaceFid = x.fid;
  $('#edzhtext').value = String(x.after || '');
  $('#editnote').value = String(x.note || '');
  $('#edithint').textContent = `修改 fid ${x.fid}：送出後舊的那筆會自動撤回。`;
  return true;
}
function paintTrans(rows) {
  const root = $('#entry');
  if (!root) return 0;
  const loose = [];
  let n = 0;
  for (const x of rows || []) {
    if (!x || !x.fid) continue;
    const els = ZH_PATH_RE.test(x.path || '') ? zhHostEls(x.path) : [];
    if (!els.length) { loose.push(x); continue; }
    let box = els[0].querySelector('.zhprops');
    const el = zhPropEl(x);
    if (!el) continue;                       // C441：裁定保留期已過
    if (!box) { box = document.createElement('span'); box.className = 'zhprops'; els[0].appendChild(box); }
    box.appendChild(el);
    n += 1;
  }
  const card = root.querySelector('[data-blockname="現代化對照"]');
  const looseEls = loose.map(zhPropEl).filter(Boolean);     // C441：裁定保留期已過者不列、不計數
  if (looseEls.length && card) {
    const box = document.createElement('div');
    box.className = 'zhprops zhops';
    const h = document.createElement('div');
    h.className = 'src';
    h.textContent = `翻譯意見（未對到中譯行的 ${looseEls.length} 筆；團隊模式才看得到）`;
    box.appendChild(h);
    for (const el of looseEls) {
      const d = document.createElement('div');
      d.appendChild(el);
      box.appendChild(d);
      n += 1;
    }
    const h2 = card.querySelector('h2');
    if (h2 && h2.nextSibling) card.insertBefore(box, h2.nextSibling); else card.appendChild(box);
  }
  return n;
}

// C335（U124）：團隊模式下互見連結 `a.reflink` 的單擊**延後跳頁**，讓雙擊有機會開修正框。
//   病灶（M052_X1 第 11 條，站主正式站實操）：連結裡包著可改的單位（注音單位、`refs[i]` 槽），
//   第一下 click 瀏覽器就照 href 跳走、`dblclick` 永遠等不到。
//   修法取「延後跳」不取「Ctrl／⌘＋點擊才跳」：後者要學新手勢，且 Ctrl／⌘＋點擊的瀏覽器預設是
//   開新分頁（不可吃掉）⇒ 同分頁跳轉就沒有手勢了。延後的代價＝團隊成員點連結慢一拍。
//   ・讀者模式（`TEAM.on=false`）一律不攔＝行為不變；`TEAM.on` 在事件當下讀 ⇒ 登入／登出即時生效。
//   ・修飾鍵、非左鍵、鍵盤 Enter（`detail` 0，不可能接第二下）一律放行給瀏覽器預設。
//   ・第二下落在可改單位（`[data-edit]` 內）＝取消跳頁、交給 `dblclick` 開框；落在不可改處＝照樣跳。
//   ・間隔取常數：網頁讀不到作業系統的雙擊間隔設定；Windows 預設 500ms，取同值。
//   ・取消點在**第二下按下**（`mousedown` detail≥2，見 `cancelRefNavOnPress`），不是第二下放開的 click：
//     計時器自第一下放開起算 ⇒ 到點必晚於「第一下按下＋間隔」，而作業系統認雙擊＝兩次按下相隔不超過間隔
//     ⇒ 第二下按下必在到點之前。若只在第二下 click 取消，第二下按久一點就會先跳走
//     （C335 操作者 Edge 實測撞到；自動化測試每下瞬間按放，撞不到）。
const REF_NAV_DELAY = 500;
let refNavTimer = null;
function deferRefClick(ev) {
  if (!TEAM.on) return false;
  const a = ev.target && ev.target.closest && ev.target.closest('a.reflink');
  if (!a) return false;
  if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return false;
  if (!ev.detail) return false;
  ev.preventDefault();
  if (refNavTimer) { clearTimeout(refNavTimer); refNavTimer = null; }
  if (ev.detail >= 2 && ev.target.closest('[data-edit]')) return true;
  const href = a.getAttribute('href');
  refNavTimer = setTimeout(() => { refNavTimer = null; location.href = href; }, REF_NAV_DELAY);
  return true;
}
function cancelRefNavOnPress(ev) {
  if (!TEAM.on || !refNavTimer || !(ev.detail >= 2)) return;
  const t = ev.target;
  if (!(t && t.closest && t.closest('a.reflink') && t.closest('[data-edit]'))) return;
  clearTimeout(refNavTimer);
  refNavTimer = null;
}

// ── 條目本體 HTML（init 與送出後重畫共用）──────────────────
// 2026-07-17 版面改版：獨立表頭卡取消——表頭融入第一卡，
// 整體＝POJ＋日文中譯（含表頭條）→ 原冊數位化（含原冊表頭）→ 原冊書影
function entryHTML(e) {
  let html;
  if (e.status === 'skeleton') {
    html = skeletonCard(e) + blockImages(e);   // 骨架：表頭＋建置中說明單卡＋該條原冊書影（B 版）
  } else {
    // M050 場 1（§二 6）：批注卡夾在「POJ＋日文中譯」與「原冊數位化」之間
    html = `<div class="twocol">${blockModern(e)}${blockAnnots(e)}${blockOriginal(e)}</div>` +
           blockImages(e);
  }
  return html + `<div class="footnav">${navHTML(e)}</div>`;
}

// C438（U246 ③；站主 M069_X4 §三.3「送出後重抓待校清單並重畫該槽」）：送出／撤回成功後**不整頁重新整理**，
//   改成條目本體依已載入的資料重畫一次、再重抓 `/api/patches` 疊回待校層。
//   原寫法＝`location.reload()`，而站主實測團隊模式送 `head.dial` 後畫面沒變、按 F5 才出現（回函附圖）；
//   重畫成功與否和「送出成功」分開報（重畫失敗不得說成送不出去＝那會誘發重送）。
//   事件監聽都掛在 `#entry` 根元素上（init 一次），根元素不換、只換內容＝監聽不必重掛。
async function rerender() {
  const root = $('#entry');
  if (!root || !ENTRY) return;
  root.innerHTML = entryHTML(ENTRY);
  placeMarkers(ENTRY, root);
  PATCHES = [];
  await loadPatches();
  paintCards();                          // M072（C463）：裁決卡記號（團隊模式限定）
  paintFb();                             // C591（U316 第 5 支）：回報卡記號（團隊模式＋有資料才畫）
  paintRec();                            // C738：錄音鈕；C745：一般讀者只有播放鈕
}

// C738：團隊錄音（全部邏輯在 `assets/recorder.js`；那支沒載到＝沒有錄音鈕，其他功能不受影響）
//   C745（U457）：一般讀者也呼；開不開放由那支的 `REC_PUBLIC` 決定
function paintRec() {
  const rec = (typeof window !== 'undefined') && window.tjssRecorder;
  if (rec) rec.mount({ root: $('#entry'), entry: ENTRY, team: TEAM });
}

// ══ M072／U261（C463）：裁決卡上站——開放卡記號、hover 一鍵結卡 ═══════════════════════════════
// 規格＝協作規畫/M072_裁決卡上站定案_20261112.md §三 C／§五。資料＝`data/cards/{page}.json`
//   （export `write_open_cards`；**團隊模式才抓**＝一般讀者零請求、零記號；同 `opsrc/` 前例）。
// ・記號：開放卡之槽旁一枚 `.cardmk`（「疑」；與「已有人回報」徽章可區分）；落點＝`pathEls()`（op 路徑→DOM，
//   與疊加層同一張對照）；`path` 空或落點找不到＝掛條目標題列並寫出 `field` 原文（定案書明文「不准不畫」）。
// ・hover（桌機）／點記號（手機）展開：`plain`＋候選純文字 ≤3（值＋來源白話）＋兩鈕。不放書影、不放候選鈕。
// ・✓ 沒問題：`POST /api/feedback` `{cat:'卡確認', card_id, id, path, op:null}` 一鍵即送；**不彈框、不 alert**；
//   原地變淡灰 ✓＋「撤回」（送取消件，同 C438 修正件撤回；整點套用前有效）。
// ・✎ 修改：直接開該槽現成編輯器（預填現值＝openEdit 既有行為），框頭帶 `plain`；送出 op 時多帶 `card_id`。
// ・已有人 ✓（還在排隊）：`/api/patches` 的 `reported` 清單裡 `cat='卡確認'` 之列（同條目、同 path）＝畫淡灰 ✓；
//   這類列不畫成「已有人回報」徽章（它不是待校的回報）。
const CARD_CAT = '卡確認';
let CARDS = [];                        // 本條目的開放卡
let CARD_ACKED = new Set();            // 排隊中 ✓ 的 path（他人或自己、重新整理後）
let CARD_ACKED_IDS = new Set();        // C603（U353 之二）：排隊中 ✓ 的卡號（`/api/patches` 有回卡號者）
const CARD_MINE = new Map();           // 本次瀏覽自己剛按的 ✓：card id → fid（給「撤回」）
let EDIT_CARD = null;                  // ✎ 開的編輯框屬於哪張卡（submitEdit 據此帶 card_id）
let EDIT_CARD_SLOT = null;

async function loadCards(page) {
  try {
    const r = await fetch(`data/cards/${page}.json`, { cache: 'no-store' });
    if (!r.ok) return [];                // 404＝本頁從未出上站卡（或切點開關關）＝零記號；全結之頁＝`cards: []`（C476）
    const j = await r.json();
    return ((j && j.cards) || []).filter(c => c && c.entry === entryId);
  } catch (e) { return []; }
}
function cardPathArr(p) {
  const out = [];
  for (const seg of String(p || '').split('.')) {
    const m = /^([^[\]]+)((?:\[\d+\])*)$/.exec(seg);
    if (!m) return null;
    out.push(m[1]);
    for (const n of m[2].match(/\d+/g) || []) out.push(parseInt(n, 10));
  }
  return out.length ? out : null;
}
function cardHosts(c) {
  const hosts = [];
  for (const p of (c.paths && c.paths.length ? c.paths : (c.path ? [c.path] : []))) {
    const arr = cardPathArr(p);
    const els = arr ? pathEls(arr) : [];
    if (els.length) hosts.push(els[0]);
  }
  return hosts;
}
// C476（站主 M073_X1 §六.3）：✎ 修改**動到卡所問的那個字**＝卡以修改結（整點合成回覆記新值）⇒ 送出後記號
//   當場變成已處理（不再留「疑」與兩鈕）；沒動到＝照舊「疑」。判式與 `review_live/card_synth.py`
//   `card_tok_pair`／`tok_changed` 同一口徑（卡槽本身的 token／注音葉，或整句 `….tw` op 之 `r[k]`）。
const CARD_TOK_KEYS = ['c', 'k', 'tone', 'nasal', 'asp'];
const CARD_EDITED = new Set();         // 本次瀏覽自己送出、動到卡問的字的修改：card id
let CARD_PENDING_OPS = [];             // 排隊中（queued）的 op（重新整理後認「卡槽本身」那一型）
function cardSlotOf(p) {
  return String(p || '').replace(/\.(\d+)(?=\.|$)/g, '[$1]').replace(/\.(?:k|c|tone|nasal|asp|mac)$/, '');
}
function cardOpPath(op) {
  const p = op && op.path;
  if (!Array.isArray(p)) return String(p || '');
  let s = '';
  for (const x of p) s += (typeof x === 'number') ? `[${x}]` : (s ? '.' + x : String(x));
  return s;
}
function cardTokChanged(o, n) {
  if (!o || !n || typeof o !== 'object' || typeof n !== 'object') return false;
  return CARD_TOK_KEYS.some(x => (o[x] || '') !== (n[x] || ''));
}
function cardOpTouches(c, op, withCardId) {
  if (!c || !op) return false;
  const os = cardSlotOf(cardOpPath(op));
  if (c.line === 'skel') {                                   // 骨架卡＝合成器表達得了的表頭 op（`_skel_op_ok`）
    const ps = ((c.paths && c.paths.length) ? c.paths : [c.path]).map(cardSlotOf);
    if (/^head\.kana\[\d+\]$/.test(os)) return (withCardId || ps.includes(os)) && cardTokChanged(op.old, op.new);
    return os === 'head.kanji' && typeof op.new === 'string' && (withCardId || ps.includes(os));
  }
  const slot = cardSlotOf(c.path);
  if (!slot) return false;
  if (os === slot) {
    if (typeof op.old === 'string' && typeof op.new === 'string') return op.old !== op.new;
    return cardTokChanged(op.old, op.new);
  }
  const m = /^(senses\[\d+\]\.examples\[\d+\])\.tw_ruby\[(\d+)\]$/.exec(slot);
  if (!withCardId || !m || os !== m[1] + '.tw') return false;  // 整句 op 只在帶卡號時結卡（同後端 resolve_card）
  const ro = op.old && op.old.r, rn = op.new && op.new.r, k = parseInt(m[2], 10);
  return Array.isArray(ro) && Array.isArray(rn) && ro.length === rn.length && rn.length > k
    && cardTokChanged(ro[k], rn[k]);
}
function cardAckState(c) {
  if (CARD_MINE.has(c.id)) return 'mine';
  if (CARD_EDITED.has(c.id) || CARD_PENDING_OPS.some(op => cardOpTouches(c, op, false))) return 'edited';
  if (CARD_ACKED_IDS.has(c.id)) return 'other';             // C603（U353 之二）：卡號優先
  const ps = (c.paths && c.paths.length) ? c.paths : [c.path];
  return ps.some(p => p && CARD_ACKED.has(p)) ? 'other' : '';
}
const CARD_STATE_TEXT = { mine: '已按「沒問題」（下一個整點結卡）', other: '已有人按「沒問題」（下一個整點結卡）',
                          edited: '已修改這個字（下一個整點結卡）' };
function cardPop(c, mk) {
  const pop = document.createElement('span');
  pop.className = 'cardpop';
  const p = document.createElement('span');
  p.className = 'cardplain';
  p.textContent = c.plain || '';
  pop.appendChild(p);
  if (c.options && c.options.length) {
    const ul = document.createElement('span');
    ul.className = 'cardopts';
    for (const o of c.options.slice(0, 3)) {                  // 純文字（定案書：不做候選鈕）
      const li = document.createElement('span');
      li.className = 'cardopt';
      li.textContent = `${o.kana || o.label || o.value}${o.poj ? '（' + o.poj + '）' : ''}`
                     + (o.why ? `　— ${o.why}` : '');
      ul.appendChild(li);
    }
    pop.appendChild(ul);
  }
  const msg = document.createElement('span');
  msg.className = 'cardmsg';
  if (cardAckState(c)) {
    msg.textContent = CARD_STATE_TEXT[cardAckState(c)] || '';
  } else {
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'cardok';
    ok.textContent = '✓ 沒問題';
    ok.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); cardAck(c, mk, ok, msg); });
    const ed = document.createElement('button');
    ed.type = 'button';
    ed.className = 'cardedit';
    ed.textContent = '✎ 修改';
    ed.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); cardEdit(c); });
    pop.appendChild(ok);
    pop.appendChild(ed);
  }
  pop.appendChild(msg);
  return pop;
}
function cardMarker(c, fallback) {
  const mk = document.createElement('span');
  const st = cardAckState(c);
  mk.className = 'cardmk' + (st ? ' done' : '') + (fallback ? ' fb' : '');
  mk.tabIndex = 0;
  mk.dataset.card = c.id;
  const sym = document.createElement('span');
  sym.className = 'cardsym';
  sym.textContent = st ? '✓' : '疑';
  mk.appendChild(sym);
  if (fallback) {                                           // 掛標題列＝寫明卡的欄位原文
    const f = document.createElement('span');
    f.className = 'cardfield';
    f.textContent = c.field || c.path || '';
    mk.appendChild(f);
  }
  if (st === 'mine') {
    const w = document.createElement('a');
    w.href = '#';
    w.className = 'cardundo';
    w.textContent = '撤回';
    w.addEventListener('click', async ev => {               // 頁內兩段式（不用 confirm()；理由見 withdraw）
      ev.preventDefault(); ev.stopPropagation();
      if (w.dataset.armed === 'busy') return;
      if (w.dataset.armed !== '1') {
        w.dataset.armed = '1'; w.textContent = '再按一次確定撤回';
        setTimeout(() => { if (w.dataset.armed === '1') { w.dataset.armed = ''; w.textContent = '撤回'; } }, 4000);
        return;
      }
      const fid = CARD_MINE.get(c.id);
      CARD_MINE.delete(c.id);
      await sendCancels([fid], CARD_CAT, c.path || '', w);
    });
    mk.appendChild(w);
  }
  mk.appendChild(cardPop(c, mk));
  mk.addEventListener('click', ev => {                      // 手機：點記號展開／收合（桌機 hover 由 CSS）
    if (ev.target.closest('.cardpop')) return;
    ev.preventDefault(); ev.stopPropagation();
    mk.classList.toggle('open');
  });
  return mk;
}
function paintCards() {
  const root = $('#entry');
  if (!TEAM.on || !root || !CARDS.length) return 0;
  for (const old of root.querySelectorAll('.cardmk')) old.remove();
  let n = 0;
  for (const c of CARDS) {
    const hosts = c.fallback ? [] : cardHosts(c);
    if (hosts.length) {
      for (const h of hosts) { h.insertAdjacentElement('afterend', cardMarker(c, false)); n += 1; }
      continue;
    }
    const head = root.querySelector('.entryhead');           // 不准不畫：掛條目標題列
    if (head) { head.appendChild(cardMarker(c, true)); n += 1; }
  }
  return n;
}
async function cardAck(c, mk, btn, msg) {
  if (!TEAM.on || btn.disabled) return;
  btn.disabled = true;
  const rec = { source: 'website', ts: new Date().toISOString(), id: entryId, block: '裁決卡',
                path: c.path || '', cat: CARD_CAT, card_id: c.id, fixkind: '', note: '', token: TEAM.token };
  let j = null;
  try {
    const r = await fetch('/api/feedback', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, teamAuth()),
      body: JSON.stringify(rec),
    });
    j = await r.json().catch(() => null);
  } catch (e) { j = null; }
  if (!j || !j.ok) {                                          // 送不出去＝原地說原因（不彈框）
    btn.disabled = false;
    msg.textContent = sendFailText(j);
    return;
  }
  CARD_MINE.set(c.id, j.fid);
  paintCards();                                             // 原地重畫：淡灰 ✓＋撤回
}
function cardEdit(c) {
  if (!TEAM.on) return;
  const hosts = c.fallback ? [] : cardHosts(c);
  const root = $('#entry');
  const el = hosts[0] || (root && root.querySelector('[data-edit="head"]'));
  if (!el) return;
  openEdit(el);
  EDIT_CARD = c;
  EDIT_CARD_SLOT = editSlot;                                 // 只有這一次開的框帶 card_id（再開別格＝不帶）
  const ctx = $('#editctx');
  if (ctx) ctx.textContent = `${ctx.textContent}｜裁決卡：${c.plain || c.id}`;
}

// ══ C591（U316 第 5／7 支；M077 §三 C 機械類、§四 工項 ③）：機械類回報卡——卡面與三鈕 ═══════════════════
// 規格＝協作規畫/M077_待裁回報上站定案_20261119.md §三 C／§三 E；送件合約＝C585 交件通報 §四（第 3 支 API）。
// ・團隊模式才抓資料、才畫；資料不在（404，或線上 fallback 回 200 `text/html` 首頁）＝零記號（`fbFetchJson`）。
// ・記號沿 M072 的 `.cardmk`／`.cardpop` 樣式（字「報」，與「疑」分得開）；落點＝`cardHosts`；找不到＝掛標題列並寫原話。
// ・三鈕：「照提議改（數位化打錯）」（字樣站主定、不得改；只在一鍵資格＝是；一下即送、不彈框）、「修改」
//   （現成編輯框、多帶卡號；掛標題列的卡＝指格模式：下一次雙擊開的框帶卡號）、「不改」（展開一格、理由必填）。
// ・「不改」已結卡：結卡日起 0–14 天全顯（理由＋駁的人），第 15 天起不畫；已結卡不出鈕、不帶卡號。
// ・資料形狀只在 `fbCardOf`／`fbCardsFrom` 兩處（第 4 支產；C591 計畫 §一.1）。
const FB_PREFIX = 'fb:';                         // ＝functions/api/feedback.js CARD_REF_PREFIX（C585）
const FB_RE = /^fb:[1-9][0-9]{0,11}$/;           // ＝同檔 CARD_REF_RE
const FB_CAT_FIX = '原冊改錯字';
const FB_FIXKIND = '數位化打錯';
const FB_CAT_NO = '卡不改';                       // ＝feedback.js CAT_NO_CHANGE
const FB_BTN_ONE = '照提議改（數位化打錯）';       // 站主 2026-11-19 23:28 定（M077 §二）；字樣不得改
const FB_KEEP_DAYS = 14;                         // M077 Q8：「不改」站面留 14 天
const FB_POINT_MS = 5 * 60 * 1000;               // 指格模式逾時
// 改法來源（C560 自裁項 2 的 `op_src`）→ 卡面白話；非 `reporter` 一律不寫成送件人的提議（M077 §三 C）
const FB_SRC_TEXT = {
  sched_ai: '改法：每日排程 AI 依回報擬',
  g3: '改法：程式代寫',
  reporter: '改法：送件人自己在編輯框送的',
  unrecorded: '改法：每日排程或程式所擬（舊列未記是哪一種）',
};
const FB_SRC_DEFAULT = FB_SRC_TEXT.unrecorded;
const FB_ERR_TEXT = { 'bad-card': '卡號格式不對，請重新整理頁面再試', 'no-reason': '理由不能空白' };
let FB_CARDS = [];                               // 本條目的回報卡（已正規化）
const FB_DONE = new Map();                       // 本次瀏覽自己剛處理的卡：id → {kind:'one'|'no'|'edit', fid}
let FB_POINT = null;                             // 指格模式：{card, until}

function isFbId(id) { return String(id || '').startsWith(FB_PREFIX); }
// 讀靜態資料檔：線上不存在之 `data/...` 回 200 `text/html`（首頁 fallback）＝不看狀態碼、看型與能否解析
async function fbFetchJson(url) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r || !r.ok) return null;
    const ct = String((r.headers && r.headers.get && r.headers.get('content-type')) || '');
    if (!/json/i.test(ct)) return null;
    const j = await r.json();
    return (j && typeof j === 'object') ? j : null;
  } catch (e) { return null; }
}
// 資料合約＝C590 計畫（操作者 2026-11-29 准）§三：`data/reports/{page}.json`（團隊模式才抓）＝
//   `{page, v, cards: [{id, cls, fids, entry, path, fallback?, block, reporter, received, note, op, op_src, cur,
//   one_click, why_not: null|{code, text}, ai_opinion?, tag}], recent_nochange?: [...]}`。
//   `recent_nochange`＝14 天內受理的「不改」卡（{id, cls, entry, path, fallback?, block, reporter, received, note,
//   why, by, at}；C591 對 C590 的追加需求、操作者 2026-11-29 裁「請 C590 加一鍵」）。
//   本支只畫 `cls='mech'`（翻譯類＝第 6 支）。下列函式是唯一依賴形狀之處。
const FB_DATA_V = 'tjss-report-cards-v1';
function fbDataUrl(page) { return `data/reports/${page}.json`; }
function fbCardsFrom(j, live) {
  if (!j || j.v !== FB_DATA_V || !Array.isArray(j.cards)) return [];
  // C597：`live` 給了＝依兩類開關各自收（翻譯類＝第 6 支）；沒給＝照 C591 只收機械類
  const mechOn = !live || !!live.mech, transOn = !!live && !!live.trans;
  const open = j.cards.filter(c => c && ((c.cls === 'mech' && mechOn) || (c.cls === 'trans' && transOn)))
    .map(c => fbCardOf(c, null));
  const shut = (Array.isArray(j.recent_nochange) ? j.recent_nochange : [])
    .filter(c => c && c.cls === 'mech' && mechOn)
    .map(c => fbCardOf(c, { kind: 'nochange', why: c.why, by: c.by, at: c.at }));
  return open.concat(shut).filter(Boolean);
}
const FB_WHY_TEXT = {                             // why_not.code → 卡面白話（M077 §三 C：無改法／已套不上／被擋＋哪一種）
  no_op: '無改法',
  stale: '改法已套不上',
  hold: '被現行檢查擋下（驗證不過、待處理）',
  blocked: '被現行檢查擋下',
  partner: '已轉夥伴端',                        // C675（U406；M083_X6 §四）：書影類＝團隊在站面改不了
};
function fbWhyText(w) {
  if (!w || typeof w !== 'object') return '';
  const head = FB_WHY_TEXT[w.code] || '被現行檢查擋下';
  return w.text ? `${head}：${w.text}` : head;
}
function fbCardOf(c, closed) {
  if (!c || !FB_RE.test(String(c.id || ''))) return null;
  let op = c.op || null;
  if (typeof op === 'string') { try { op = JSON.parse(op); } catch (e) { op = null; } }
  op = (op && typeof op === 'object' && Array.isArray(op.path)) ? op : null;
  const path = String(c.path || '');
  return {
    id: String(c.id), entry: String(c.entry || ''), path, paths: null,
    cls: c.cls === 'trans' ? 'trans' : 'mech',                                   // C597
    fids: (Array.isArray(c.fids) ? c.fids : []).filter(x => Number.isInteger(x) && x > 0),
    ai: String(c.ai_opinion || ''),
    fallback: !path || c.fallback === 'entry',
    reporter: String(c.reporter || ''), date: String(c.received || '').slice(0, 10), said: String(c.note || ''),
    op: closed ? null : op, cur: (c.cur === undefined || c.cur === null) ? null : c.cur,
    opSrc: String(c.op_src || ''), oneClick: !closed && !!op && c.one_click === true,
    whyNot: fbWhyText(c.why_not),
    closed: closed ? { kind: closed.kind, why: String(closed.why || ''), by: String(closed.by || ''),
                       at: String(closed.at || '').slice(0, 10) } : null,
  };
}
// `nav`＝teamnav.js 讀到的清單（`data/reports/index.json`）；清單判不到或機械類開關關＝不抓頁檔（零請求、零記號）
async function loadFbCards(page, nav) {
  if (!nav || !nav.live || !(nav.live.mech || nav.live.trans)) return [];   // C597：兩類皆關＝零請求
  return fbCardsFrom(await fbFetchJson(fbDataUrl(page)), nav.live).filter(c => c.entry === entryId);
}
function fbVal(v) {                               // op 葉值 → 顯示字
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && typeof v.t === 'string') return v.t;    // 整葉型
  if (typeof v === 'object') return tokDisp(v);                       // token 型
  return String(v);
}
function fbSrcText(src) { return FB_SRC_TEXT[src] || FB_SRC_DEFAULT; }
function fbShowClosed(c, today) {                 // 「不改」已結卡：0–14 天顯示；其餘不畫
  if (!c.closed) return false;
  const age = dayDiff(c.closed.at, today);
  return Number.isFinite(age) && age >= 0 && age <= FB_KEEP_DAYS;
}
function fbQueuedSame(c) {                        // 別人（或重新整理前的自己）已照提議改＝排隊中有同槽同新值之 op
  if (!c.op) return false;
  const slot = cardSlotOf(cardOpPath(c.op));
  const nv = JSON.stringify(c.op.new);
  return CARD_PENDING_OPS.some(op => cardSlotOf(cardOpPath(op)) === slot && JSON.stringify(op.new) === nv);
}
// ══ C611（U365；站主 M080_X2 §七）：機械類回報卡處理後重新整理＝認回已處理（三鈕不再現）═══════════════
// 病灶（C606 通報 §二 末）：`FB_DONE` 只在記憶體＝重新整理即失；「不改」「修改」兩類三鈕再現（照提議改已由
//   `fbQueuedSame` 認、只少撤回）。`/api/patches` 之 `卡不改` 列無卡號、無送件人＝**本支不動 functions/**，分兩層：
//   甲層（同一裝置）：送出成功另記 localStorage `FB_MEM_KEY`＝{卡號: {e 條目, k 類別, f fid, t 毫秒}}；重新整理後
//     以本輪伺服器回應驗 fid 仍在排隊（照提議改／修改＝`patches` queued；不改＝`reported` cat=卡不改）＝認回 FB_DONE
//     （含撤回）；不在了（已套／已結卡／已撤回）＝刪該筆。超過 FB_MEM_DAYS 天之筆順手清。
//   乙層（不同裝置／清過瀏覽器）：自伺服器回應推——自己送的照提議改（reporter＝本人）＝補回撤回；
//     `卡不改` 列 path＝本卡 path 且本條目開著的機械類卡只有這張是此 path＝「已有人送出不改」；
//     排隊 op 落本卡槽且新值≠提議值＝「已有人送出修改」。皆排除本卡來源 fid（`c.fids`）。認不出＝照舊出鈕（＝改前）。
//   ⚠ `FB_SRV` 只在團隊模式＋有卡時才算、`fbRestore` 只在 `paintFb` 過了同一道之後才跑＝開關關／一般讀者：
//     不讀也不寫 localStorage、DOM 零變動。⚠ `卡不改` 照舊不交 `paintReported`（C606 U358 濾式原樣不動）。
const FB_MEM_KEY = 'tjss_fb_done_v1';
const FB_MEM_DAYS = 3;
let FB_SRV = null;                               // 本輪 /api/patches 摘要 {q:[{fid,op,reporter}], no:[{fid,path}]}；null＝沒讀到
function fbMemLoad() {
  try {
    const o = JSON.parse(localStorage.getItem(FB_MEM_KEY) || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}
function fbMemSave(o) {
  try {
    if (Object.keys(o).length) localStorage.setItem(FB_MEM_KEY, JSON.stringify(o));
    else localStorage.removeItem(FB_MEM_KEY);
  } catch (e) { /* 存不進＝只少甲層，照現行 */ }
}
function fbRemember(id, kind, fid) {
  if (!TEAM.on || !Number.isInteger(fid) || fid <= 0) return;
  const o = fbMemLoad();
  o[id] = { e: entryId, k: kind, f: fid, t: Date.now() };
  fbMemSave(o);
}
function fbForget(id) {
  const o = fbMemLoad();
  if (id in o) { delete o[id]; fbMemSave(o); }
}
function fbSrvFrom(j) {
  if (!j || !j.ok) return null;
  const q = [];
  for (const row of (Array.isArray(j.patches) ? j.patches : [])) {
    if (!row || row.status !== 'queued' || !Number.isInteger(row.fid)) continue;
    let op = null;
    try { op = JSON.parse(row.op); } catch (e) { op = null; }
    if (op && typeof op === 'object' && Array.isArray(op.path)) q.push({ fid: row.fid, op, reporter: String(row.reporter || '') });
    if (q.length && q[q.length - 1].fid === row.fid) q[q.length - 1].card = fbCardRef(row.card_id);   // C623（U367）
  }
  const no = (Array.isArray(j.reported) ? j.reported : [])
    .filter(r => r && r.cat === FB_CAT_NO && Number.isInteger(r.fid))
    .map(r => ({ fid: r.fid, path: String(r.path || '') }));
  // C623（U367）：伺服器有併卡號（團隊模式＋新版 functions/）之 `reported` 列＝卡不改，與卡開的框送出之無 op 修改（描述件）
  const rc = (Array.isArray(j.reported) ? j.reported : [])
    .filter(r => r && Number.isInteger(r.fid) && fbCardRef(r.card_id))
    .map(r => ({ fid: r.fid, card: fbCardRef(r.card_id), no: r.cat === FB_CAT_NO, reporter: String(r.reporter || '') }));
  for (const r of no) { const x = rc.find(y => y.fid === r.fid); r.card = x ? x.card : ''; }
  return { q, no, rc, at: Date.now() };          // at＝快照時刻：之後才記的本機記憶不拿這份快照驗（見 fbRestore）
}
// ══ C623（U367；站主 M080_X3 §二）：換裝置（或清過瀏覽器）亦認得卡已處理＝卡號優先 ═══════════════════════
// C611 乙層以格推認不出兩型（C611 通報 §一 末）：①同條目同格兩張以上開著的機械類卡；②掛在標題列的卡被「修改」。
//   `/api/patches` 帶團隊鑰匙時（C623 起）對回報卡之排隊列併回卡號（`patches`／`reported` 列之 `card_id`；`reported`
//   另帶 `reporter`）⇒ 本卡有列＝依該列認：自己送的＝認回成與同裝置相同（不改／照提議改＝有撤回）；別人送的＝
//   「已有人…」三字樣之一。帶**別張卡**卡號之列＝不拿來以格推本卡（`fbSrvNoCard`）。沒帶卡號之列（舊版伺服器、
//   卡外送件）＝照 C611 以格推，一行不改。狀態字沿 C611，不新增；`卡不改` 照舊不交 `paintReported`（U358）。
function fbCardRef(v) { const s = String(v || ''); return FB_RE.test(s) ? s : ''; }
function fbSrvByCard(c) {                            // 本卡之伺服器列 → {k:'no'|'one'|'edit', fid, mine}；無＝null
  if (!FB_SRV || !c || c.cls !== 'mech' || c.closed) return null;
  const me = r => !!TEAM.name && r.reporter === TEAM.name;
  const n = (FB_SRV.rc || []).find(r => r.card === c.id && r.no);
  if (n) return { k: 'no', fid: n.fid, mine: me(n) };
  const q = FB_SRV.q.find(r => r.card === c.id && !c.fids.includes(r.fid));
  if (q) return { k: fbSameNew(c, q.op) ? 'one' : 'edit', fid: q.fid, mine: me(q) };
  const d = (FB_SRV.rc || []).find(r => r.card === c.id && !r.no && !c.fids.includes(r.fid));
  if (d) return { k: 'edit', fid: d.fid, mine: me(d) };
  return null;
}
function fbSrvNoCard() {                             // 以格推只看沒帶卡號之列（帶卡號者由 fbSrvByCard 認）
  if (!FB_SRV) return null;
  return { q: FB_SRV.q.filter(r => !r.card), no: FB_SRV.no.filter(r => !r.card), at: FB_SRV.at };
}
function fbSameNew(c, op) {
  return !!(c.op && op && cardSlotOf(cardOpPath(op)) === cardSlotOf(cardOpPath(c.op))
            && JSON.stringify(op.new) === JSON.stringify(c.op.new));
}
function fbRestore() {
  if (!FB_SRV) return;
  const open = FB_CARDS.filter(c => c && !c.closed && c.cls === 'mech');
  const byId = new Map(open.map(c => [c.id, c]));
  const now = Date.now();
  const mem = fbMemLoad();
  let dirty = false;
  for (const id of Object.keys(mem)) {               // 甲層
    const m = mem[id];
    if (!m || typeof m !== 'object' || !Number.isInteger(m.f) || !(now - Number(m.t) <= FB_MEM_DAYS * 86400000)) {
      delete mem[id]; dirty = true; continue;
    }
    if (m.e !== entryId) continue;
    if (Number(m.t) > FB_SRV.at) continue;           // 本次瀏覽剛送出（快照之後）＝FB_DONE 已有、快照驗不到＝不刪
    const live = byId.has(id) && (m.k === 'no' ? FB_SRV.no.some(r => r.fid === m.f)
      : (m.k === 'one' || m.k === 'edit') && FB_SRV.q.some(r => r.fid === m.f));
    if (!live) { delete mem[id]; dirty = true; continue; }
    if (!FB_DONE.has(id)) FB_DONE.set(id, { kind: m.k, fid: m.f });
  }
  if (dirty) fbMemSave(mem);
  for (const c of open) {                            // 乙層之一：自己送的照提議改（換裝置）＝補回撤回
    if (FB_DONE.has(c.id) || !c.op || !TEAM.name) continue;
    const r = FB_SRV.q.find(x => x.reporter === TEAM.name && !c.fids.includes(x.fid) && fbSameNew(c, x.op));
    if (r) FB_DONE.set(c.id, { kind: 'one', fid: r.fid });
  }
  for (const c of open) {                            // C623（U367）：卡號對得上且是自己送的（換裝置）＝認回成同裝置
    if (FB_DONE.has(c.id)) continue;
    const r = fbSrvByCard(c);
    if (r && r.mine) FB_DONE.set(c.id, { kind: r.k, fid: r.fid });
  }
}
// C623（U367）：參數 FB_SRV 遮住全域＝以格推只看沒帶卡號之列（函式本體＝C611 原樣）
function fbSrvState(c, FB_SRV = fbSrvNoCard()) {     // 乙層之二、三（沒有撤回：分不出是不是自己送的）
  if (!FB_SRV || c.cls !== 'mech' || c.closed) return '';
  const same = FB_CARDS.filter(x => x && !x.closed && x.cls === 'mech' && x.path === c.path);
  if (same.length === 1 && FB_SRV.no.some(r => r.path === c.path)) return 'qno';
  if (c.fallback || !c.path) return '';
  const slots = [cardSlotOf(c.path)].concat(c.op ? [cardSlotOf(cardOpPath(c.op))] : []);
  const hit = FB_SRV.q.some(r => !c.fids.includes(r.fid) && slots.includes(cardSlotOf(cardOpPath(r.op)))
                                 && !fbSameNew(c, r.op));
  return hit ? 'qedit' : '';
}
function fbState(c) {
  if (c.closed) return 'closed';
  const d = FB_DONE.get(c.id);
  if (d) return d.kind;
  const sv = fbSrvByCard(c);                       // C623（U367）：卡號優先（別人送的；自己送的已由 fbRestore 入 FB_DONE）
  if (sv) return sv.k === 'no' ? 'qno' : sv.k === 'one' ? 'queued' : 'qedit';
  if (fbQueuedSame(c)) return 'queued';
  return fbSrvState(c);                            // C611（U365）乙層
}
const FB_STATE_TEXT = {
  one: '已照提議改（下一個整點套用；之前可撤回）',
  no: '已送出不改（下一個整點結卡；之前可撤回）',
  edit: '已送出修改（下一個整點套用）',
  rv: '已送出審核裁定（下一個整點生效；之前可撤回）',   // C597
  queued: '已有人照提議改（下一個整點套用）',
  qno: '已有人送出不改（下一個整點結卡）',            // C611（U365）乙層
  qedit: '已有人送出修改（下一個整點套用）',          // C611（U365）乙層
};
function fbErrText(j) { return (j && FB_ERR_TEXT[j.err]) ? `送不出去（${FB_ERR_TEXT[j.err]}）` : sendFailText(j); }
function fbLine(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}
function fbPop(c, mk) {
  if (c.cls === 'trans') return fbTransPop(c);     // C597
  const pop = document.createElement('span');
  pop.className = 'cardpop fbpop';
  pop.appendChild(fbLine('cardplain fbwho', `${c.reporter || '（未署名）'}　${c.date || ''} 提`));
  pop.appendChild(fbLine('cardplain fbsaid', `「${c.said}」`));
  if (c.op) {
    const cur = (c.cur === null) ? c.op.old : c.cur;          // `cur`＝本輪現值（stale 卡≠op.old）
    pop.appendChild(fbLine('cardplain fbop', `現值 ${fbVal(cur)} → 提議值 ${fbVal(c.op.new)}`));
    pop.appendChild(fbLine('cardopts fbsrc', fbSrcText(c.opSrc)));
  }
  const st = fbState(c);
  if (st === 'closed') {
    pop.appendChild(fbLine('cardmsg fbclosed',
      `不改（${c.closed.by || '?'}　${c.closed.at}）：${c.closed.why}`));
    return pop;
  }
  if (!c.oneClick) pop.appendChild(fbLine('cardopts fbwhynot', `不能一鍵照改：${c.whyNot || '無改法'}`));
  else if (c.whyNot) pop.appendChild(fbLine('cardopts fbwhynot', `註：${c.whyNot}`));   // C590 §五.2：退卡⑤仍一鍵、附原因
  const msg = fbLine('cardmsg', st ? (FB_STATE_TEXT[st] || '') : '');
  if (!st) {
    if (c.oneClick && c.op) {
      const one = document.createElement('button');
      one.type = 'button';
      one.className = 'fbone';
      one.textContent = FB_BTN_ONE;
      one.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); fbOneClick(c, one, msg); });
      pop.appendChild(one);
    }
    const ed = document.createElement('button');
    ed.type = 'button';
    ed.className = 'fbedit';
    ed.textContent = '修改';
    ed.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); fbEdit(c, msg); });
    pop.appendChild(ed);
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'fbno';
    no.textContent = '不改';
    no.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); fbNoOpen(c, pop, msg); });
    pop.appendChild(no);
  }
  pop.appendChild(msg);
  return pop;
}
function fbMarker(c, fallback) {
  const st = fbState(c);
  const mk = document.createElement('span');
  mk.className = 'cardmk fbmk' + (st ? ' done' : '') + (fallback ? ' fb' : '');
  mk.tabIndex = 0;
  mk.dataset.fbcard = c.id;
  mk.appendChild(fbLine('cardsym', st === 'closed' ? '不改' : st ? '✓' : (c.cls === 'trans' ? '譯' : '報')));
  if (fallback) mk.appendChild(fbLine('cardfield', `「${c.said}」`));   // 掛標題列＝寫出原話（不准不畫）
  const d = FB_DONE.get(c.id);
  if (d && d.fid && (d.kind === 'one' || d.kind === 'no' || d.kind === 'rv')) {   // C597：rv＝審核「修改」
    const w = document.createElement('a');
    w.href = '#';
    w.className = 'cardundo';
    w.textContent = '撤回';
    w.addEventListener('click', async ev => {               // 頁內兩段式（不用 confirm()；理由見 withdraw）
      ev.preventDefault(); ev.stopPropagation();
      if (w.dataset.armed === 'busy') return;
      if (w.dataset.armed !== '1') {
        w.dataset.armed = '1'; w.textContent = '再按一次確定撤回';
        setTimeout(() => { if (w.dataset.armed === '1') { w.dataset.armed = ''; w.textContent = '撤回'; } }, 4000);
        return;
      }
      FB_DONE.delete(c.id);
      fbForget(c.id);                                         // C611（U365）：撤回＝清本機記憶
      // C597：翻譯類（審核裁定件）之取消件用 cat＝翻譯意見（同 C438 中譯撤回；API 對 cat＝審核裁定 要求卡號＝取消件會 400）
      // C603（U353 之一；站主 M079_X10 §四.2）：機械類「不改」之取消件同理改用 cat＝原冊改錯字（API 對 cat＝卡不改
      //   要求卡號＝取消件不帶卡號會 400 `bad-card`＝撤回送不出）。站主機認取消件只看 fixkind＝取消（`is_cancel`）。
      await sendCancels([d.fid], c.cls === 'trans' && d.kind !== 'one' ? '翻譯意見' : FB_CAT_FIX,
                        c.path || '', w);
    });
    mk.appendChild(w);
  }
  mk.appendChild(fbPop(c, mk));
  mk.addEventListener('click', ev => {                      // 手機：點記號展開／收合（桌機 hover 由 CSS）
    if (ev.target.closest('.cardpop')) return;
    ev.preventDefault(); ev.stopPropagation();
    mk.classList.toggle('open');
  });
  return mk;
}
function fbHosts(c) {
  if (c.cls === 'trans') { const p = fbTransPath(c); return p ? zhHostEls(p).slice(0, 1) : []; }   // C597
  if (c.fallback) return [];
  return cardHosts({ path: c.path, paths: c.paths });
}
function paintFb() {
  const root = $('#entry');
  if (!TEAM.on || !root || !FB_CARDS.length) return 0;
  fbRestore();                                               // C611（U365）：重新整理後認回已處理
  for (const old of root.querySelectorAll('.fbmk')) old.remove();
  const today = todayISO();
  let n = 0;
  for (const c of FB_CARDS) {
    if (c.closed && !fbShowClosed(c, today)) continue;
    const hosts = fbHosts(c);
    if (hosts.length) {
      hosts[0].insertAdjacentElement('afterend', fbMarker(c, false)); n += 1;
      continue;
    }
    const head = root.querySelector('.entryhead');           // 不准不畫：掛條目標題列
    if (head) { head.appendChild(fbMarker(c, true)); n += 1; }
  }
  return n;
}
async function fbPost(rec) {
  let j = null;
  try {
    const r = await fetch('/api/feedback', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, teamAuth()),
      body: JSON.stringify(rec),
    });
    j = await r.json().catch(() => null);
  } catch (e) { j = null; }
  return j;
}
function fbOneRec(c) {                            // C585 §四：照提議改＝原冊改錯字＋數位化打錯＋卡上 op＋卡號
  return { source: 'website', ts: new Date().toISOString(), id: entryId, block: '回報卡',
           path: cardOpPath(c.op), before: fbVal(c.op.old), after: fbVal(c.op.new),
           note: `照提議改（回報卡 ${c.id}）`, cat: FB_CAT_FIX, fixkind: FB_FIXKIND,
           op: JSON.stringify(c.op), card_id: c.id, token: TEAM.token };
}
function fbNoRec(c, why) {                        // C585 §四：不改＝卡不改＋卡號＋理由；op／fixkind 由伺服器清空
  return { source: 'website', ts: new Date().toISOString(), id: entryId, block: '回報卡',
           path: c.path || '', cat: FB_CAT_NO, fixkind: '', note: why, card_id: c.id, token: TEAM.token };
}
async function fbOneClick(c, btn, msg) {
  if (!TEAM.on || !c.oneClick || !c.op || btn.disabled) return;
  btn.disabled = true;                            // 一下即送：不彈框、不 alert（M077 §三 C）
  const j = await fbPost(fbOneRec(c));
  if (!j || !j.ok) { btn.disabled = false; msg.textContent = fbErrText(j); return; }
  FB_DONE.set(c.id, { kind: 'one', fid: j.fid });
  fbRemember(c.id, 'one', j.fid);                 // C611（U365）甲層
  paintFb();                                      // 原地已處理＋撤回
}
function fbNoOpen(c, pop, msg) {
  if (!TEAM.on || pop.querySelector('.fbnobox')) return;
  const box = document.createElement('span');
  box.className = 'fbnobox';
  const ta = document.createElement('textarea');
  ta.className = 'fbnowhy';
  ta.rows = 2;
  ta.placeholder = c.cls === 'trans' ? '不改的理由（必填；＝裁定「不准」，原意見下會出現這行）'
    : '不改的理由（必填；送件人與團隊看得到，留 14 天）';
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'fbnosend';
  send.textContent = '送出不改';
  send.disabled = true;
  ta.addEventListener('input', () => { send.disabled = !ta.value.trim(); msg.textContent = ''; });
  ta.addEventListener('click', ev => ev.stopPropagation());
  send.addEventListener('click', async ev => {
    ev.preventDefault(); ev.stopPropagation();
    const why = ta.value.trim();
    if (!why) { msg.textContent = '請寫理由'; send.disabled = true; return; }
    if (send.dataset.busy) return;
    send.dataset.busy = '1'; send.disabled = true;
    const j = await fbPost(c.cls === 'trans' ? fbReviewNoRec(c, why) : fbNoRec(c, why));   // C597
    send.dataset.busy = '';
    if (!j || !j.ok) { send.disabled = false; msg.textContent = fbErrText(j); return; }
    FB_DONE.set(c.id, { kind: 'no', fid: j.fid });
    if (c.cls !== 'trans') fbRemember(c.id, 'no', j.fid);   // C611（U365）甲層（翻譯類審核件不記）
    paintFb();
  });
  box.appendChild(ta);
  box.appendChild(send);
  pop.insertBefore(box, msg);
  const mk = pop.closest('.cardmk');
  if (mk) mk.classList.add('open');               // 打字時游標離開也不收合
  ta.focus();
}
function fbEdit(c, msg) {
  if (!TEAM.on) return;
  const hosts = fbHosts(c);
  if (hosts.length) {
    openEdit(hosts[0]);
    fbBindEdit(c);
    return;
  }
  // 掛標題列的卡（無落點）＝指格模式（C591 自裁、操作者准）：下一次雙擊開的編輯框帶這張卡的卡號
  FB_POINT = { card: c, until: Date.now() + FB_POINT_MS };
  if (msg) msg.textContent = '請雙擊要改的那一格（5 分鐘內；這一格的修改會帶這張回報卡的卡號）';
}
function fbBindEdit(c) {
  EDIT_CARD = c;
  EDIT_CARD_SLOT = editSlot;                       // 只有這一次開的框帶 card_id（再開別格＝不帶）
  const ctx = $('#editctx');
  if (ctx) ctx.textContent = `${ctx.textContent}｜回報卡：${String(c.said || c.id).slice(0, 30)}`;
}
function fbPointTake() {                           // dblclick 開框之後呼：指格模式有效＝把這一框綁到卡
  const p = FB_POINT;
  FB_POINT = null;
  if (!p || Date.now() > p.until || !editSlot) return false;
  if (p.card.cls === 'trans') return fbReviewBind(p.card);   // C597：翻譯卡＝審核模式（須雙擊中譯行）
  fbBindEdit(p.card);
  return true;
}

// ══ C597（U316 第 6／7 支；M077 §三 C 翻譯類、§四 工項 ⑦）：翻譯類回報卡——審核者兩鈕 ═══════════════════
// 規格＝M077 §三 C〈翻譯類回報卡〉：既有三行灰字與保留期不動；審核者（`/api/team` 回 `reviewer:true`）另見
//   「修改」「不改」兩鈕，其他鑰匙（含站主）不見、照舊提意見。送件合約＝C585 第 3 支 API（`cat='審核裁定'`）。
// ・卡資料＝C590 `data/reports/{page}.json` 之 `cls='trans'`（開關 `live.trans` 開才抓才畫；**現況關＝零變動**）；
//   卡上無提議譯文 ⇒ 依卡的 `fids` 對 `/api/patches` 的 `trans` 列（FB_TRANS_ROWS）取提議與落點。
// ・落點：對到的意見列有中譯行路徑＝掛該行旁；沒有＝掛條目標題列並寫原話（不准不畫）。
// ・「修改」＝現成中譯編輯框之**審核模式**：預填**帶 `{台文|POJ}` 標記的原文**（由 zh＋zh_units 還原，與譯檔
//   逐字相同＝每小時工作的防舊值比對才對得上；照純文字寫回會掉標記）；定稿（剝標記後）＝提議譯文＝「准」，
//   否則＝「改裁」（原因必填，寫在框下說明欄）。無落點之卡＝指格模式（雙擊要改的中譯行）。
// ・「不改」＝沿 C591 展開一格、理由必填＝「不准」。
const FB_CAT_REVIEW = '審核裁定';                   // ＝feedback.js CAT_REVIEW／fastlane_hourly.CAT_REVIEW
const FB_REVIEW_MAX = 600;                          // ＝zhProposalErr 上限
let FB_TRANS_ROWS = [];                             // `/api/patches` 之 `trans`（團隊模式才有）
let FB_REVIEW = null;                               // 審核模式中的編輯框：{card, slot, raw, prop}
let LAST_POST_FID = 0;                              // postAndReport 最近一次成功送件之 fid

function isReviewer() { return !!(TEAM.on && TEAM.reviewer === true); }
function fbTransRow(c) {                            // 卡的 fids 依序對 trans 列；先取有中譯行路徑者
  const rows = (FB_TRANS_ROWS || []).filter(x => x && (c.fids || []).includes(x.fid));
  return rows.find(x => ZH_PATH_RE.test(x.path || '')) || rows[0] || null;
}
function fbTransPath(c) {
  const x = fbTransRow(c);
  return (x && ZH_PATH_RE.test(x.path || '')) ? x.path : '';
}
// 站面中譯 → 譯檔原文（帶標記）：zh_units 有 poj 之段寫回 `{字|POJ}`；無 units＝純文字即原文（export parse_zh 之逆）
function zhRawOf(path) {
  const v = annResolve(ENTRY, path);
  if (typeof v !== 'string' || !v) return '';
  const u = annResolve(ENTRY, path + '_units');
  if (!Array.isArray(u) || !u.length) return v;
  return u.map(x => (x && x.poj) ? `{${x.t}|${x.poj}}` : String((x && x.t) || '')).join('');
}
function zhPlainOf(raw) { return String(raw || '').replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$1'); }   // ＝fastlane zh_plain
// 「修改」之裁定型：提議有譯文且定稿（剝標記）與之逐字相同＝准；其餘＝改裁（原因必填）
function fbReviewKind(nowRaw, prop) {
  return (prop && prop.after && zhPlainOf(nowRaw) === String(prop.after)) ? '准' : '改裁';
}
function fbReviewErr(oldRaw, nowRaw, kind, note) {
  if (!nowRaw) return '中譯不得為空。';
  if (nowRaw === oldRaw) return '沒有改動；要維持原譯請按卡上的「不改」。';
  if (/[\r\n]/.test(nowRaw)) return '中譯是一行，不得含換行。';
  if (nowRaw.length > FB_REVIEW_MAX) return `中譯過長（>${FB_REVIEW_MAX} 字元）。`;
  if (kind === '改裁' && !note) return '定稿與提議不同＝改裁，請在下方說明欄寫原因。';
  return '';
}
function fbReviewRec(o) {                           // C585 §四：審核裁定＝cat 審核裁定＋卡號＋fixkind（准／改裁）＋定稿
  return { source: 'website', ts: o.ts, id: o.eid, block: '翻譯類回報卡', path: o.path, before: o.old,
           after: o.now, note: o.note || '', cat: FB_CAT_REVIEW, fixkind: o.kind, card_id: o.card, token: o.token };
}
function fbReviewNoRec(c, why) {                    // 不改＝裁定「不准」＋理由；不帶譯文
  const p = fbTransPath(c);
  return { source: 'website', ts: new Date().toISOString(), id: entryId, block: '翻譯類回報卡', path: p,
           before: p ? zhRawOf(p) : '', after: '', note: why, cat: FB_CAT_REVIEW, fixkind: '不准',
           card_id: c.id, token: TEAM.token };
}
function fbTransPop(c) {
  const pop = document.createElement('span');
  pop.className = 'cardpop fbpop fbtrans';
  pop.appendChild(fbLine('cardplain fbwho', `${c.reporter || '（未署名）'}　${c.date || ''} 提（翻譯類）`));
  if (c.said) pop.appendChild(fbLine('cardplain fbsaid', `「${c.said}」`));
  const x = fbTransRow(c);
  if (x && x.after) pop.appendChild(fbLine('cardplain fbop', `提議：${x.after}`));
  if (c.ai) pop.appendChild(fbLine('cardopts fbai', `AI 複核：${c.ai}`));
  const st = fbState(c);
  const msg = fbLine('cardmsg', st ? (FB_STATE_TEXT[st] || '') : '');
  if (!isReviewer()) {
    pop.appendChild(fbLine('cardopts fbwhynot', '翻譯類由審核者裁；可照舊提意見'));
  } else if (!st) {
    const ed = document.createElement('button');
    ed.type = 'button';
    ed.className = 'fbedit fbrvedit';
    ed.textContent = '修改';
    ed.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); fbTransEdit(c, msg); });
    pop.appendChild(ed);
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'fbno';
    no.textContent = '不改';
    no.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); fbNoOpen(c, pop, msg); });
    pop.appendChild(no);
  }
  pop.appendChild(msg);
  return pop;
}
function fbTransEdit(c, msg) {
  if (!isReviewer()) return;
  const hosts = fbHosts(c);
  if (hosts.length) {
    openEdit(hosts[0]);
    if (!fbReviewBind(c) && msg) msg.textContent = '這一行開不出中譯編輯框';
    return;
  }
  FB_POINT = { card: c, until: Date.now() + FB_POINT_MS };   // 無落點＝指格模式（同 C591）
  if (msg) msg.textContent = '請雙擊要改的那一行中譯（5 分鐘內；框內改好送出＝審核裁定）';
}
function fbReviewBind(c) {                          // 開好的中譯框 → 審核模式（預填帶標記原文、框頭寫提議）
  const s = editSlot;
  if (!isReviewer() || !s || s.mode !== 'zh' || !ZH_PATH_RE.test(s.path || '')) {
    FB_REVIEW = null;
    const h = $('#edithint');
    if (h) h.textContent = '審核裁定只能改中譯行；請重新從卡上按「修改」再雙擊中譯行。';
    return false;
  }
  const raw = zhRawOf(s.path);
  const x = fbTransRow(c);
  FB_REVIEW = { card: c, slot: s, raw, prop: x };
  const ta = $('#edzhtext');
  if (ta) ta.value = raw;
  const lb = $('#editzh label.src');
  if (lb) { lb.dataset.def = lb.dataset.def || lb.textContent;
            lb.textContent = '中譯（審核模式：框裡是帶 {台文|POJ} 標記的原文；送出＝審核裁定，下一個整點寫進譯檔並發布）'; }
  const ctx = $('#editctx');
  if (ctx) ctx.textContent = `${ctx.textContent}｜審核裁定：${String(c.said || c.id).slice(0, 30)}`
    + (x && x.after ? `｜提議：${x.after}` : '') + (c.ai ? `｜AI：${c.ai.slice(0, 60)}` : '');
  const h = $('#edithint');
  if (h) h.textContent = '審核模式：框內是帶 {台文|POJ} 標記的原文，標記請保留。與提議相同＝准；不同＝改裁（原因寫在下方說明欄）。';
  return true;
}
// C597（操作者本機測試後裁）：審核者直接雙擊中譯行＝開的是一般提議框（送出＝翻譯意見、不結卡）。
//   該行若有待裁翻譯卡＝框頂提示從卡上按「修改」；送件行為不變（審核者仍可另提一般意見）。
function fbReviewNudge() {
  const s = editSlot;
  if (!isReviewer() || !s || s.mode !== 'zh' || (FB_REVIEW && FB_REVIEW.slot === s)) return false;
  const c = (FB_CARDS || []).find(x => x && x.cls === 'trans' && !fbState(x) && fbTransPath(x) === s.path);
  if (!c) return false;
  const h = $('#edithint');
  if (h) h.textContent = '這一行有待裁的翻譯卡；要裁定請按卡上的「修改」（這個框送出的是一般翻譯意見，不會結卡）。';
  return true;
}
async function submitReview(s, btn) {
  const r = FB_REVIEW;
  const now = String($('#edzhtext').value || '').trim();
  const note = String($('#editnote').value || '').trim();
  const kind = fbReviewKind(now, r.prop);
  const why = fbReviewErr(r.raw, now, kind, note);
  if (why) { $('#edithint').textContent = why; return; }
  const rec = fbReviewRec({ ts: new Date().toISOString(), eid: entryId, path: s.path, old: r.raw, now, note,
                            kind, card: r.card.id, token: TEAM.token });
  LAST_POST_FID = 0;
  const sent = await postAndReport(rec, 'review', btn);
  if (!sent) return;
  FB_DONE.set(r.card.id, { kind: 'rv', fid: LAST_POST_FID });
  FB_REVIEW = null;
  paintFb();
}

// ── 初始化 ──────────────────────────────────────────────
async function init() {
  const id = new URLSearchParams(location.search).get('id') || '';
  const root = $('#entry');
  if (!/^[\w\-]+$/.test(id)) { root.innerHTML = '<p class="pending">條目編號不正確。</p>'; return; }
  let e;
  try {
    const page = id.split('-')[0];               // p0052-1-01 → p0052（一頁一檔）
    const r = await fetch(`data/entries/${page}.json`);
    if (!r.ok) throw new Error(r.status);
    e = ((await r.json()).entries || {})[id];
    if (!e) throw new Error('no entry');
  } catch (err) {
    root.innerHTML = '<p class="pending">找不到此條目。</p>';
    return;
  }
  entryId = e.id;
  ENTRY = e;
  // C324：`TEAM.on` 決定表頭 chip 與切圖鈕畫不畫 ⇒ **必須在 render 之前定案**。
  //   `opsrc` 只有團隊模式用得到（產 op 的 `old` 來源）⇒ 一般讀者零額外請求。
  await teamBoot();
  if (TEAM.on) OPSRC = await loadOpsrc(id.split('-')[0]);
  if (TEAM.on) CARDS = await loadCards(id.split('-')[0]);   // M072（C463）：開放卡（團隊模式才抓）
  // C591：上方「待處理（N）」（teamnav.js；團隊模式才讀清單）→ 清單在且機械類開＝才抓本頁回報卡
  const fbNav = (typeof window !== 'undefined' && window.tjssTeamNav) ? await window.tjssTeamNav(TEAM.on) : null;
  if (TEAM.on) FB_CARDS = await loadFbCards(id.split('-')[0], fbNav);
  const tmix = isBlankKanji(e.head.kanji) ? null
    : mixKanjiParts(e.head.kanji_units, e.head.poj);
  document.title = isBlankKanji(e.head.kanji)
    ? `${e.head.poj}・台日新辭書線上版`
    : `${tmix ? tmix.map(x => x.t).join(' ') : e.head.kanji}（${e.head.poj}）・台日新辭書線上版`;
  root.innerHTML = entryHTML(e);
  placeMarkers(e, root);                 // M050 場 1：批注記號須在 DOM 存在之後才放
  await loadPatches();                   // C324：疊加層（定案 §二 14）——對所有人可見，含 queued
  paintCards();                          // M072（C463）：裁決卡記號（團隊模式限定）
  paintFb();                             // C591：回報卡記號（團隊模式限定）
  paintRec();                            // C738：錄音鈕；C745：一般讀者只有播放鈕

  root.addEventListener('click', ev => {
    if (deferRefClick(ev)) return;       // C335（U124）：團隊模式互見連結延後跳頁
    const z = ev.target.closest('[data-zoom]');
    if (z) {
      ev.preventDefault();
      $('#lightbox img').src = z.dataset.zoom;
      $('#lightbox').classList.add('on');
      return;
    }
    const pb = ev.target.closest('.proofbtn');
    if (pb) { openEdit(pb); return; }
    // 2026-10-13（第 6 點）：批注卡的「加注」「修改」鈕（團隊模式才畫得出來）
    const ab = TEAM.on && ev.target.closest('.anbtn');
    if (ab) {
      ev.preventDefault();                       // 「加注」在 <summary> 裡：不要順便收合批注卡
      if (ab.classList.contains('anadd')) { openReport('批注', e.id, { cat: ANNOT_CAT }); return; }
      const a = (e.annots || []).find(x => x.nid === ab.dataset.nid);
      if (a) openReport('批注', e.id, { cat: ANNOT_CAT, edit: a, del: ab.classList.contains('andel') });
      return;
    }
    const rb = ev.target.closest('.reportbtn');
    if (rb) openReport(rb.dataset.block, e.id);
  });
  root.addEventListener('mousedown', cancelRefNavOnPress);   // C335（U124）：第二下按下即取消延後跳頁
  // C324：雙擊入口一律掛上，由 `openEdit` 的 `TEAM.on` 閘決定開不開
  //   ⇒ 一般讀者雙擊什麼都不會發生（與 C323 之前的線上行為相同）。
  // ⚠ 傳進去的是**事件目標**、不是 `[data-edit]` 宿主——音節格／注音格要靠「點到哪一格」
  //   才定得出槽位（`describeSlot` 自己會往上找宿主）。
  root.addEventListener('dblclick', ev => {
    if (!TEAM.on) return;
    if (!ev.target.closest('[data-edit]')) return;
    ev.preventDefault();
    openEdit(ev.target);
    fbPointTake();                       // C591：回報卡指格模式＝這一框帶卡號
    fbReviewNudge();                     // C597：審核者直接雙擊有待裁翻譯卡的中譯行＝框頂提示從卡上按
  });
  document.addEventListener('keydown', ev => {
    if (ev.target.closest('input, textarea')) return;
    if ($('#editbox') && $('#editbox').classList.contains('on')) return;
    if ($('#reportbox').classList.contains('on')) return;
    if (ev.key === 'ArrowLeft' && e.prev) location.href = 'entry.html?id=' + encodeURIComponent(e.prev);
    if (ev.key === 'ArrowRight' && e.next) location.href = 'entry.html?id=' + encodeURIComponent(e.next);
  });
  $('#lightbox').addEventListener('click', () => $('#lightbox').classList.remove('on'));
  $('#reportsend').addEventListener('click', () => sendReport(e.id));
  $('#reportcancel').addEventListener('click', () => $('#reportbox').classList.remove('on'));
  // ── C332：統一對話框的類別切換＋批注草稿的兩個錨點入口（選取文字／雙擊）──
  if ($('#reportcat')) {
    $('#reportcat').addEventListener('change', ev => {
      if (ev.target && ev.target.name === 'rcat') setReportCat(ev.target.value);
    });
  }
  document.addEventListener('selectionchange', rememberSelection);
  if ($('#editannot')) {
    // 雙擊入口帶 path（定案 §二 10）：從校對修正框轉成批注草稿，錨點取被雙擊的那一欄
    $('#editannot').addEventListener('click', () => {
      if (!TEAM.on || !editTarget) return;
      const host = editTarget.closest && editTarget.closest('[data-edit]');
      const inSel = LAST_SEL && host && LAST_SEL.hostPath === host.getAttribute('data-edit');
      $('#editbox').classList.remove('on');
      openReport('批注', e.id, {
        cat: ANNOT_CAT,
        hostPath: host ? host.getAttribute('data-edit') : '',
        inZh: !!(editTarget.closest && editTarget.closest('.zhline')),
        quote: inSel ? LAST_SEL.quote : '',
        line: inSel ? (LAST_SEL.line || '') : '',
      });
    });
  }
  if ($('#editsend')) {
    $('#editsend').addEventListener('click', submitEdit);
    $('#editcancel').addEventListener('click', () => $('#editbox').classList.remove('on'));
  }
  // ── C324：團隊登入與三種編輯器的接線 ──
  if ($('#teambtn')) $('#teambtn').addEventListener('click', teamToggle);
  if ($('#edwtext')) wBind();                  // C338：整葉注音編輯器
  if ($('#editbox')) {                         // C675（U407）：框內任何輸入／點按後重算「中譯一併改」提議
    $('#editbox').addEventListener('input', ev => { if (!ev.target || ev.target.id !== 'edzhrefon') zhRefRefresh(); });
    $('#editbox').addEventListener('click', ev => { if (!ev.target || ev.target.id !== 'edzhrefon') zhRefRefresh(); });
  }
  if ($('#edsyms')) {
    $('#edsyms').addEventListener('click', ev => {
      const b = ev.target.closest('.symbtn');
      if (!b) return;
      const ta = $('#editnew');
      const a = ta.selectionStart;
      const z = ta.selectionEnd;
      ta.value = ta.value.slice(0, a) + b.dataset.sym + ta.value.slice(z);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = a + b.dataset.sym.length;
    });
  }
  if ($('#edsepbtns')) {
    $('#edsepbtns').addEventListener('click', ev => {
      const b = ev.target.closest('.sepbtn');
      if (!b || !editSlot) return;
      editSlot.newSep = b.dataset.sep;
      $('#edsepbtns').querySelectorAll('.sepbtn')
        .forEach(x => x.classList.toggle('cur', x === b));
    });
  }
  if ($('#eddialbtns')) {                      // C426：表頭腔口選單
    $('#eddialbtns').addEventListener('click', ev => {
      const b = ev.target.closest('.dialbtn');
      if (!b || !editSlot || editSlot.mode !== 'dial') return;
      const act = b.dataset.dial || '';
      editSlot.newDial = act.charAt(0) === '+' ? dialToggle(editSlot.newDial, act.slice(1)) : act;
      dialRender();
    });
  }
  for (const eid of ['edpoj', 'edkana', 'edtone', 'ednasal', 'edasp']) {
    const el = $('#' + eid);
    if (el) el.addEventListener('input', sylPreview);
  }
  if ($('#edkana')) {
    $('#edkana').addEventListener('blur', sylKanaPoj);
    $('#edkana').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); sylKanaPoj(); } });
  }
}
document.addEventListener('DOMContentLoaded', init);
