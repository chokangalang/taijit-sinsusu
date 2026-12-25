// /api/feedback — 線上回報 API（Cloudflare Pages Functions＋D1）
// POST：回報寫入 D1（欄位長度上限、prepared statement）。
//   **團隊鑰匙由伺服器蓋章**（M050 定案 §二 3／§四 場 2 之 2）：
//     帶有效 token → `reporter` 取自 TEAM_TOKENS 的 name、`role='team'`；
//     無 token 或 token 不在清單 → `reporter` 沿用前端暱稱、`role='public'`，**照收不拒**。
//   ⚠ 「不拒收」是硬要求，不是寬鬆：匿名回報是絕大多數（實量 `review_live/feedback.jsonl`
//     8,302 列中 6,701 列無署名＝80.7%；其中 6,508 列**連 reporter 鍵都沒有**、193 列空字串）。
//     把 token 寫成必填會當場斷掉外部讀者的回報，而且斷了不會有人來說——外部讀者
//     不會回報「我送不出去」。兩條負向路徑（完全無 token／token 不在清單）是不同的
//     程式分支，`website/build/test_team_api.py` 兩條各測一筆。
// PATCH：每小時工作回寫 `status`（憑證＝`env.ADMIN_TOKEN`）。
//   憑證走 `Authorization: Bearer` 標頭或 body 的 `token` 欄，**不走 query string**
//   ——寫入型端點的憑證落進 URL 會一併落進存取紀錄。
//   `status` 只收定案 §三 那五個值，其餘一律 400（fail-closed）。
//   C441 起每筆可多帶 `ai_note`／`verdict_note`（見 `planPatch` 上方註解）。
// GET ?token=&since=：管理者增量拉取（JSONL；token 比對 env.ADMIN_TOKEN）
// 綁定需求：D1 binding 變數名 DB＋Secret ADMIN_TOKEN 與 TEAM_TOKENS（Pages 專案 Settings）
// 2026-08-05 多把制：ADMIN_TOKEN 值＝逗號分隔的 token 清單（一人一把；
//   撤某人＝從清單刪該把＋重佈署，其餘把不受影響）。單一值仍相容（清單長度 1）。
//
// D1 `feedback` 現行 schema＝16 欄（單一真相＝`docs/清單_Cloudflare三件設定…` §三之七，
// 操作者 2026-09-29 實跑 `PRAGMA table_info` 後落檔；⚠ 讀本檔的 INSERT 推不出完整 schema）：
//   pk `fid`／`received`（伺服器端 `DEFAULT datetime('now')`）兩欄由 D1 自己填，
//   其餘 14 欄由本檔 POST 寫入。`ts` 與 `id` 是唯二 `notnull=1` 的欄，不可漏。
//   ＋C332（M050 場 3）第 17 欄 `turnstile TEXT`（操作者在瀏覽器 `ALTER TABLE … ADD COLUMN`，
//   前測 16 後驗 17）＝本檔寫 15 欄。值域見下方 `TS_VALUES`。
// ⚠ 排序與去重一律用 `received`／`fid`，**不要用 `ts`**——`ts` 是前端送來的、可被寫錯或偽造。
//
// ── C332：Turnstile（定案 §二 9、§九「開；團隊免驗；失敗仍送出並標記」）─────────────
//   ⚠ **驗證結果只寫進 `turnstile` 欄，從不拒收**（上面「不拒收」那條硬要求照舊）：
//   定案 §四 場 3 完成定義「Turnstile 擋住無 token 的機器 POST」讀作「標記為未驗、下游可濾」
//   （操作者 2026-10-03 裁；交件通報請站主確認）。下游＝留言頁 export 不出未驗列
//   （`export_site_data.comment_visible`）、拉校對卡面標「未驗」。
//   ⚠ secret 讀不到、siteverify 逾時或回非 JSON＝`error`（我方的問題，不是讀者的）；
//   讀者沒帶 token＝`missing`；Cloudflare 判失敗＝`fail`。三者都照收。

// TEAM_TOKENS 格式＝`name1:token1,name2:token2`（定案 §二 3）。
// 解析紀律（`docs/清單_Cloudflare三件設定…` §1.2-2）：以 `,` 切段、每段只切**第一個** `:`
//   ⇒ token 可以含冒號，name 不可以。name 是半公開值（場 2 起被蓋進 `reporter`，
//   會出現在收件匣、後審表、採納率統計），拼法必須沿用該人既有的拼法。
export function parseTeamTokens(raw) {
  const map = new Map();
  for (const seg of String(raw == null ? '' : raw).split(',')) {
    const s = seg.trim();
    if (!s) continue;
    const i = s.indexOf(':');
    if (i <= 0) continue;               // 無冒號、或冒號在最前（name 空）＝該段格式壞，整段丟掉
    const name = s.slice(0, i).trim();
    const tok = s.slice(i + 1).trim();
    if (!name || !tok) continue;
    if (!map.has(tok)) map.set(tok, name);   // 同一把重複列出＝取先出現的 name，不讓後面的蓋掉
  }
  return map;
}

// token → name；查不到回空字串（＝非團隊）。空 token 一律非團隊。
export function teamNameFor(env, token) {
  if (!token) return '';
  return parseTeamTokens(env && env.TEAM_TOKENS).get(token) || '';
}

// ADMIN_TOKEN 多把制清單（GET 與 PATCH 共用；原本這三行只長在 GET 裡）
export function adminTokens(env) {
  return String((env && env.ADMIN_TOKEN) || '')
    .split(',').map(s => s.trim()).filter(Boolean);
}

// `Authorization: Bearer <token>`；沒有就回空字串
export function bearer(request) {
  const h = String((request && request.headers && request.headers.get('authorization')) || '');
  const m = /^Bearer[ \t]+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : '';
}

// 定案 §三 的 status 值域。PATCH 只收這六個，其餘 400（未知值寫進去會讓疊加層與
// 後審表兩邊都判不出狀態，寧可當場拒收）。
// 第六值 `superseded`＝「已由別件處理」（非 queued、非採用、非拒）：站主 M065 §三.2 裁，
//   出處 M063_X5 §五 Q5 三條件之㈡「status 標結案碼不標『採用』」；由站主機每小時工作
//   讀回寫交辦檔（review_live/status_writeback.jsonl）送出。`/api/patches` 只回
//   queued／applied ⇒ 此值的列自然不畫「校對中」。
export const STATUS_VALUES = ['queued', 'applied', 'rejected', 'published', 'reverted', 'superseded'];

// C332：`turnstile` 欄的值域（舊列＝NULL＝本欄加入前收的，不是未驗）。
export const TS_VALUES = ['ok', 'fail', 'missing', 'error', 'team'];
export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const SITEVERIFY_TIMEOUT_MS = 3000;

// → TS_VALUES 之一。**永不丟例外**（任何意外都落 `error`，呼叫端照收）。
//   `fetchImpl` 只給測試換掉網路；正式路徑用全域 fetch。
export async function verifyTurnstile(env, cfToken, ip, fetchImpl) {
  if (!cfToken) return 'missing';
  const secret = String((env && env.TURNSTILE_SECRET) || '');
  if (!secret) return 'error';
  const doFetch = fetchImpl || ((typeof fetch === 'function') ? fetch : null);
  if (!doFetch) return 'error';
  const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), SITEVERIFY_TIMEOUT_MS) : null;
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', cfToken);
    if (ip) form.set('remoteip', ip);
    const r = await doFetch(SITEVERIFY_URL, {
      method: 'POST', body: form, signal: ctl ? ctl.signal : undefined,
    });
    if (!r || !r.ok) return 'error';
    const j = await r.json();
    return (j && j.success === true) ? 'ok' : 'fail';
  } catch (e) {
    return 'error';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 第 17 欄還沒加（操作者的 ALTER 尚未跑、或發布順序弄反）時 D1 回的錯誤字樣。
//   遇到就改用不含該欄的舊句再寫一次——寧可少一個標記，也不拒收一筆回報。
export function isMissingColumnErr(e) {
  const m = String((e && e.message) || e || '');
  return /no such column|has no column named/i.test(m) && /turnstile/i.test(m);
}

// ── M072／U261（C463）：站面裁決卡「✓ 沒問題」＝`cat: '卡確認'`＋`card_id` ─────────────────────
//   定案書 §三 C 介面合約：✓＝`cat:'卡確認'`、`card_id`、`entry`（＝本檔 `id` 欄）、`path`、`op: null`；
//   ✎＝現行修正件（cat 照舊）多帶 `card_id`。⇒ 本檔只多收一個欄、空檢查多認一型，其餘一行不改。
//   · `card_id` 落 D1 第 20 欄（操作者主控台 `ALTER TABLE feedback ADD COLUMN card_id TEXT`；C463 自裁＝加欄，
//     C441 前例：加前 19 欄、加後 20 欄）。欄還沒加＝退回不帶該欄照收（同 turnstile 前例：寧可少一個標記、
//     不拒收一筆送件）；合成器那時改以（條目, path）對卡（`card_json.card_index` 的 by_slot），帳照樣接得上。
//   · 空檢查：`卡確認` 本來就沒有 note／after／op（一鍵即送），帶 `card_id` 即不算空；不帶 `card_id` 的
//     `卡確認` 仍 400（無從結卡）。空請求照舊 400。
export const CARD_CAT = '卡確認';
export const CARD_ID_MAX = 80;
const OPT_COLS = ['turnstile', 'card_id'];

// ── C585（U316 第 3 支；M077 §三 C／工項 ⑤、癸）：回報卡點按件的卡號、「不改」件、審核者裁定 ─────────────
//   合約＝C560 `fb_progress`／C565 `fastlane_hourly`（`CARD_REF_PREFIX`、`CAT_NO_CHANGE` 兩邊同值；
//   `website/build/test_u316_api.py` 讀兩邊原始碼斷言相等）。
//   · 回報卡卡號＝`fb:<原 fid>`。以 `fb:` 開頭而格式不合＝400 `bad-card`（下游只認 `fb:`＋數字，認不得＝每日排程
//     另建一張空卡）。**非 `fb:` 的卡號（M072 裁決卡 `B10` 之類）一字不驗、照舊。**
//   · 「不改」件（機械類回報卡）：`cat='卡不改'`＋`card_id`＋`note`（理由）。`op`／`fixkind` 伺服器清空（不改＝不改資料）。
//     誰送都收（不拒收）；受不受理由每小時工作判（非團隊＝不受理，C565）。
//   · 審核裁定件（翻譯類回報卡兩鈕）：`cat='審核裁定'`＋`card_id`＋`fixkind`＝`准`／`改裁`／`不准`（＝VERDICT_V）；
//     准、改裁必帶 `after`（定案譯文）；改裁、不准必帶 `note`（理由）。`op` 清空（翻譯類無 op）。
//     **只有審核者鑰匙能成立**：鑰匙→TEAM_TOKENS 的 name→name 在 REVIEWER_NAMES 內；否則 403 `not-reviewer`、不入列。
//     ⇒ 下游信任規則：D1 裡 `cat='審核裁定'` 的列＝必由審核者鑰匙送出（站主機看不到名單也判得了）。
//   · 審核者名單（癸）＝下面這個常數，以 TEAM_TOKENS 的 **name** 為鍵（C585 操作者裁：放碼內、不另設 Cloudflare 變數；
//     改名單＝PR＋推 web，版控查得到誰何時加減）。空陣列＝無審核者＝兩鈕的件一律 403。
//     C738（操作者 2026-12-24 裁）：名單增為三人，權限相同、先裁者為準。`KoaOng` 即站主，2026-12-24 經操作者以 LINE 取得
//     本人同意＝取代 M077 Q10／癸「站主不在名單」之原定案。名字逐字照 TEAM_TOKENS 的 name，大小寫不合＝不是審核者。
export const CARD_REF_PREFIX = 'fb:';
export const CARD_REF_RE = /^fb:[1-9][0-9]{0,11}$/;
export const CAT_NO_CHANGE = '卡不改';
export const CAT_REVIEW = '審核裁定';
export const REVIEWER_NAMES = ['tzuhua', 'blues', 'KoaOng'];

export function isReviewerName(name, list) {
  const l = list || REVIEWER_NAMES;
  return !!name && l.includes(name);
}

// → null（照常往下走）或 [HTTP 狀態, err]。會就地清空不改件／裁定件的 `op`（及不改件的 `fixkind`）。純函式＋就地改 rec。
export function checkCardRec(rec, reviewer) {
  const cid = rec.card_id || '';
  if (cid.startsWith(CARD_REF_PREFIX) && !CARD_REF_RE.test(cid)) return [400, 'bad-card'];
  if (rec.cat === CAT_REVIEW) {
    if (!reviewer) return [403, 'not-reviewer'];      // 先驗身分：非審核者只看得到這一個錯
    if (!CARD_REF_RE.test(cid)) return [400, 'bad-card'];
    const v = rec.fixkind;
    if (!VERDICT_V.includes(v)) return [400, 'bad-verdict'];
    if (v !== '不准' && !rec.after.trim()) return [400, 'no-after'];
    if (v !== '准' && !rec.note.trim()) return [400, 'no-reason'];
    rec.op = '';
    return null;
  }
  if (rec.cat === CAT_NO_CHANGE) {
    if (!CARD_REF_RE.test(cid)) return [400, 'bad-card'];
    if (!rec.note.trim()) return [400, 'no-reason'];
    rec.op = '';
    rec.fixkind = '';
    return null;
  }
  return null;
}

// 例外文字點名了哪幾個「選配欄」不存在（→ 拿掉重寫）；不是缺欄錯＝回空陣列（照舊丟出）。
export function missingOptCols(e) {
  const m = String((e && e.message) || e || '');
  if (!/no such column|has no column named/i.test(m)) return [];
  return OPT_COLS.filter(c => new RegExp(c, 'i').test(m));
}

// → 要寫入的 [欄名…], [值…]（純函式；測試直接呼）。`drop`＝已知不存在的選配欄。
export function insertCols(rec, drop) {
  const cols = ['ts', 'id', 'block', 'path', 'before', 'after', 'note', 'reporter', 'role', 'cat',
                'fixkind', 'quote', 'op', 'status'];
  const vals = cols.map(k => rec[k]);
  if (!drop.includes('turnstile')) { cols.push('turnstile'); vals.push(rec.turnstile); }
  if (rec.card_id && !drop.includes('card_id')) { cols.push('card_id'); vals.push(rec.card_id); }
  return [cols, vals];
}

// ── C438（U246 ③；站主 M069_X4 §三.3）：送出去重 ─────────────────────────────────────────
//   病灶（站主逐筆翻快車道帳）：團隊有 op 送件 533 筆裡同人同條目同 op 重複 25 對，2 秒內 5 對（63 ms／100 ms／
//   140 ms＝送出鈕雙觸發）。前端已鎖鈕，這裡是第二道：**團隊列**同暱稱、同條目、同內容在 DEDUP_WINDOW_SEC
//   秒內已有一列（任何 status）＝不入列，回原列的 fid（`dup: true`）＝前端照樣顯示「已送出，編號 N」。
//   「同內容」：有 op＝比 op（站主原話「同 op」）；無 op（翻譯意見、取消件、描述型）＝比 cat／fixkind／path／
//   before／after／note 全欄（無 op 列沒有更窄的身分）。
//   ⚠ 只比 `received`（伺服器時鐘，見檔頭）；查詢本身出錯＝照常入列（寧可多一列也不吞送件）。
//   ⚠ 公眾列不去重：暱稱可自填、不是身分。
export const DEDUP_WINDOW_SEC = 10;
export const DEDUP_SQL_OP = 'SELECT fid FROM feedback'
  + " WHERE role = 'team' AND reporter = ? AND id = ? AND op = ?"
  + " AND received >= datetime('now', ?) ORDER BY fid DESC LIMIT 1";
export const DEDUP_SQL_TEXT = 'SELECT fid FROM feedback'
  + " WHERE role = 'team' AND reporter = ? AND id = ? AND (op IS NULL OR op = '')"
  + " AND COALESCE(cat,'') = ? AND COALESCE(fixkind,'') = ? AND COALESCE(path,'') = ?"
  + " AND COALESCE(before,'') = ? AND COALESCE(after,'') = ? AND COALESCE(note,'') = ?"
  + " AND received >= datetime('now', ?) ORDER BY fid DESC LIMIT 1";
// C585：「不改」件與審核裁定件（必帶回報卡卡號）多比 `card_id`＝同一人對**不同卡**送同理由不被吞。
//   C597（U347；站主 M079_X9 §三）：帶 `card_id` 的 `卡確認`（✓ 沒問題）也走這句＝同一人 10 秒內對同條目、
//   同 path 的**兩張不同卡**按 ✓ 不再被當重送吞掉（✓ 送件除卡號外逐欄相同）；同一張卡重按仍去重、回原 fid。
//   不帶卡號的 `卡確認` 與其餘無 op 列照舊走 DEDUP_SQL_TEXT。
export const DEDUP_SQL_CARD = 'SELECT fid FROM feedback'
  + " WHERE role = 'team' AND reporter = ? AND id = ? AND (op IS NULL OR op = '')"
  + " AND COALESCE(cat,'') = ? AND COALESCE(fixkind,'') = ? AND COALESCE(path,'') = ?"
  + " AND COALESCE(before,'') = ? AND COALESCE(after,'') = ? AND COALESCE(note,'') = ?"
  + " AND COALESCE(card_id,'') = ?"
  + " AND received >= datetime('now', ?) ORDER BY fid DESC LIMIT 1";

// → 已存在那列的 fid，或 0（不是重複／查不動）。**永不丟例外**。
export async function findDuplicate(db, rec) {
  try {
    const win = `-${DEDUP_WINDOW_SEC} seconds`;
    const byCard = !rec.op && (rec.cat === CAT_NO_CHANGE || rec.cat === CAT_REVIEW   // C585
                               || (rec.cat === CARD_CAT && !!rec.card_id));          // C597（U347）
    const st = byCard
      ? db.prepare(DEDUP_SQL_CARD).bind(rec.reporter, rec.id, rec.cat, rec.fixkind, rec.path,
                                        rec.before, rec.after, rec.note, rec.card_id, win)
      : rec.op
      ? db.prepare(DEDUP_SQL_OP).bind(rec.reporter, rec.id, rec.op, win)
      : db.prepare(DEDUP_SQL_TEXT).bind(rec.reporter, rec.id, rec.cat, rec.fixkind, rec.path,
                                        rec.before, rec.after, rec.note, win);
    const rs = await st.all();
    const row = rs && rs.results && rs.results[0];
    return (row && Number.isInteger(row.fid) && row.fid > 0) ? row.fid : 0;
  } catch (e) {
    console.error('[feedback] findDuplicate', e);   // C451（U256）：只記 log、仍回 0（照常入列）
    return 0;
  }
}

export function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, headers),
  });
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DB) return json({ ok: false, err: 'no-binding' }, 500);
    const raw = await request.text();
    if (raw.length > 8192) return json({ ok: false, err: 'too-large' }, 413);
    let b;
    try { b = JSON.parse(raw); } catch (e) { return json({ ok: false, err: 'bad-json' }, 400); }
    const f = (v, n) => String(v == null ? '' : v).slice(0, n);

    // 伺服器蓋章：鑰匙決定 reporter 與 role，前端送的 role／reporter 在團隊列一律不算
    const token = f(b.token, 200) || bearer(request);
    const name = teamNameFor(env, token);
    const team = !!name;

    const rec = {
      ts: f(b.ts, 40), id: f(b.id, 40), block: f(b.block, 60), path: f(b.path, 200),
      before: f(b.before, 2000), after: f(b.after, 2000), note: f(b.note, 2000),
      reporter: team ? name : f(b.reporter, 60),
      role: team ? 'team' : 'public',
      cat: f(b.cat, 40),
      fixkind: f(b.fixkind, 40),
      quote: f(b.quote, 200),
      // op 只收團隊列。外部讀者只有對話框、產不出 op（定案 §二 4），而 op 會被疊加層
      // byte-exact 套到**所有讀者**的畫面上 ⇒ 在寫入口就不收，比事後過濾安全。
      // 要放寬成照收 public 的 op：把這一行的三元運算拿掉即可（`/api/patches`
      // 那一側另有 `role='team'` 一道，兩道各自獨立）。
      op: team ? f(b.op, 4000) : '',
      status: 'queued',
      card_id: f(b.card_id, CARD_ID_MAX),        // M072（C463）：✓／✎ 帶卡號；空字串＝不寫該欄
    };
    // 空檢查：原本是 `!note && !after`。加上 `!op` 是**放寬**（多收「只有 op、
    // 沒有文字」那一型＝雙擊編輯器產出的樣子），不會多拒收任何原本收得下的列。
    // M072（C463）再放寬一型：`cat==='卡確認'` 且帶 `card_id`（一鍵 ✓、沒有文字也沒有 op）。
    // C585（U316 第 3 支）：回報卡卡號格式、「不改」件、審核裁定件——在空檢查、去重查詢與寫入之前（擋下＝D1 零讀寫）
    const cardErr = checkCardRec(rec, isReviewerName(name));
    if (cardErr) return json({ ok: false, err: cardErr[1] }, cardErr[0]);
    const cardAck = rec.cat === CARD_CAT && !!rec.card_id;
    if (!rec.id || (!rec.note && !rec.after && !rec.op && !cardAck)) {
      return json({ ok: false, err: 'empty' }, 400);
    }
    // C438（U246 ③）：團隊列數秒內同內容重送＝不入列、回原列 fid（見 DEDUP_SQL_* 註）
    if (team) {
      const dupFid = await findDuplicate(env.DB, rec);
      if (dupFid) {
        return json({ ok: true, role: rec.role, reporter: rec.reporter, fid: dupFid, turnstile: 'team', dup: true });
      }
    }
    // C332：團隊鑰匙免驗（定案 §二 9）；空檢查之後才驗＝被 400 擋下的列不必打一次 siteverify。
    rec.turnstile = team ? 'team'
      : await verifyTurnstile(env, f(b.cf_turnstile, 2048),
                              (request.headers && request.headers.get('cf-connecting-ip')) || '');
    // C332 起 turnstile、M072（C463）起 card_id 兩個選配欄：缺哪個（ALTER 還沒跑）就拿掉哪個重寫，
    //   最多重試到兩個都拿掉＝C332 前的 14 欄舊句（寧可少標記、不拒收）。
    let res;
    const drop = [];
    for (;;) {
      const [cols, vals] = insertCols(rec, drop);
      try {
        res = await env.DB.prepare(
          'INSERT INTO feedback (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')'
        ).bind(...vals).run();
        break;
      } catch (e) {
        const miss = missingOptCols(e).filter(c => !drop.includes(c));
        if (!miss.length) throw e;
        drop.push(...miss);
      }
    }
    const fid = (res && res.meta && res.meta.last_row_id) || 0;
    // 回傳 role／reporter／fid：前端要靠 role 決定要不要顯示「校對中」疊加，
    // 靠 fid 做「撤回」。三者都不是機密（reporter 本來就會署名在站面上）。
    // C332：多回 `turnstile`——前端據以告訴留言者「未通過驗證＝要等站方看過才會出現在留言頁」。
    return json({ ok: true, role: rec.role, reporter: rec.reporter, fid, turnstile: rec.turnstile });
  } catch (e) {
    // C451（U256；站主 M071 §二）：例外原本被吞＝畫面只剩「網路或伺服器問題」、D1 額度用完也看不出來。
    //   記 log（Functions 即時紀錄看得到）＋回 `detail`＝例外文字（不帶 SQL 參數或列內容）。
    //   刻意例外：上限 200 字＝例外文字可能含堆疊，只要前段（M071 §二）。
    console.error('[feedback] onRequestPost', e);
    return json({
      ok: false, err: 'server',
      detail: String((e && e.message) || e).slice(0, 200),
    }, 500);
  }
}

// ── C441（U250；站主 M069_X4 §四之二.2）：PATCH 每筆可多帶 `ai_note`／`verdict_note` ──
//   D1 第 18、19 欄（操作者在主控台 `ALTER TABLE feedback ADD COLUMN ai_note TEXT`／`… verdict_note TEXT`）。
//   · `ai_note`＝出卡時的 AI 複核意見；`verdict_note`＝裁定 JSON 文字（`{"v":"准|不准|改裁","why","final"?,"at"}`，
//     產生端＝`review_live/status_writeback.py` `verdict_note()`；這裡只驗「是 JSON 物件、v 在三型內」）。
//   · 只帶註記不帶 `status`＝只寫註記（AI 複核意見在裁定**之前**就要上：校對者看到它還能修改重送）。
//   · 兩鍵都是**有帶才寫**（不帶＝不動該欄；不會被清成 NULL）。
//   · 欄還沒加時退回只寫 status（上方 try／catch）——不得因 ALTER 還沒跑就讓整個 PATCH 壞掉（C332 前例）。
export const NOTE_KEYS = ['ai_note', 'verdict_note'];
export const NOTE_MAX = 2000;
export const VERDICT_V = ['准', '不准', '改裁'];

export function isMissingNoteColumnErr(e) {
  const m = String((e && (e.message || e.cause && e.cause.message)) || e || '');
  return /no such column|has no column named/i.test(m) && /ai_note|verdict_note/i.test(m);
}

// items → { status: [[st, fid]…], notes: [[sql, vals]…] } 或 { err }。純函式（測試直接呼）。
export function planPatch(items) {
  const status = [];
  const notes = [];
  for (const it of items) {
    const fid = parseInt(it && it.fid, 10);
    if (!Number.isInteger(fid) || fid <= 0) return { err: 'bad-fid' };
    const hasSt = it && it.status != null && it.status !== '';
    const sets = [];
    const vals = [];
    for (const k of NOTE_KEYS) {
      if (!it || it[k] == null) continue;
      const v = String(it[k]).trim();
      if (!v || v.length > NOTE_MAX) return { err: 'bad-note' };
      if (k === 'verdict_note') {
        let d;
        try { d = JSON.parse(v); } catch (e) { return { err: 'bad-note' }; }
        if (!d || typeof d !== 'object' || !VERDICT_V.includes(d.v)) return { err: 'bad-note' };
      }
      sets.push(k + ' = ?');
      vals.push(v);
    }
    if (!hasSt && !sets.length) return { err: 'bad-status' };
    if (hasSt) {
      const st = String(it.status);
      if (!STATUS_VALUES.includes(st)) return { err: 'bad-status' };
      status.push([st, fid]);
    }
    if (sets.length) notes.push(['UPDATE feedback SET ' + sets.join(', ') + ' WHERE fid = ?', vals.concat([fid])]);
  }
  return { status, notes };
}

export async function onRequestPatch({ request, env }) {
  try {
    if (!env.DB) return json({ ok: false, err: 'no-binding' }, 500);
    const raw = await request.text();
    if (raw.length > 65536) return json({ ok: false, err: 'too-large' }, 413);
    let b;
    try { b = JSON.parse(raw); } catch (e) { return json({ ok: false, err: 'bad-json' }, 400); }
    const token = bearer(request) || String(b.token == null ? '' : b.token);
    const valid = adminTokens(env);
    if (!token || !valid.includes(token)) {
      return json({ ok: false, err: 'unauthorized' }, 401);
    }
    const items = Array.isArray(b.updates) ? b.updates
      : (b.fid == null ? [] : [{ fid: b.fid, status: b.status }]);
    if (!items.length) return json({ ok: false, err: 'empty' }, 400);
    if (items.length > 500) return json({ ok: false, err: 'too-many' }, 413);
    const plan = planPatch(items);
    if (plan.err) return json({ ok: false, err: plan.err }, 400);
    const stmt = env.DB.prepare('UPDATE feedback SET status = ? WHERE fid = ?');
    const binds = plan.status.map(([st, fid]) => stmt.bind(st, fid));
    const noteBinds = plan.notes.map(([sql, vals]) => env.DB.prepare(sql).bind(...vals));
    // 一批一次送（D1 batch＝同一交易）；每小時工作一輪會回寫一串 fid。
    if (!noteBinds.length) {
      await env.DB.batch(binds);
      return json({ ok: true, n: binds.length });
    }
    try {
      await env.DB.batch(binds.concat(noteBinds));
      return json({ ok: true, n: binds.length, notes: 'ok', nn: noteBinds.length });
    } catch (e) {
      // C441：兩欄還沒加（操作者的 ALTER 尚未跑）＝退回只寫 status，回 `notes:'missing-column'`；
      //   呼叫端（每小時工作）據此把帶註記的交辦列留 done=false、加欄後下一輪補送。整批交易已回滾，重送 status 那一半。
      if (!isMissingNoteColumnErr(e)) throw e;
      if (binds.length) await env.DB.batch(binds);
      return json({ ok: true, n: binds.length, notes: 'missing-column' });
    }
  } catch (e) {
    console.error('[feedback] onRequestPatch', e);   // C451（U256）：同 onRequestPost
    return json({
      ok: false, err: 'server',
      detail: String((e && e.message) || e).slice(0, 200),
    }, 500);
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token') || '';
  const valid = adminTokens(env);             // 多把制：逗號分隔清單
  if (!token || !valid.includes(token)) {
    return new Response('unauthorized', { status: 401 });
  }
  if (!env.DB) return new Response('no-binding', { status: 500 });
  const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
  const rs = await env.DB.prepare(
    'SELECT * FROM feedback WHERE fid > ? ORDER BY fid LIMIT 500'
  ).bind(since).all();
  const lines = (rs.results || []).map(r => JSON.stringify(r)).join('\n');
  return new Response(lines, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
  });
}
