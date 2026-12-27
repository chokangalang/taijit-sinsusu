// /api/recording — 團隊錄音（C738；規格＝操作者 2026-12-18 裁定六條、2026-12-25 准之計畫）
//   詞目發音（槽 `head`）＋例句朗讀（槽 `s<義>.e<例>`，皆 0 起算、同站面 `senses[i].examples[j]`）。
//
//   GET  ?eid=<條目>            → 該條錄音清單：一般讀者（沒有鑰匙）＝上線版、只給播放所需四欄；一般夥伴＝上線版＋自己待審的；審核者＝五種狀態全部
//   GET  ?list=<狀態>&offset=   → 審核清單（只限審核者；一頁 PAGE_SIZE 筆）
//   GET  ?audio=<錄音 id>       → 音檔（可聽範圍同第一項；沒有權限與不存在回同一個 404）
//   POST multipart              → 送出錄音（id、eid、slot、text_snap、audio）；一律待審
//   PATCH {id, action, …}       → 審核動作（只限審核者；見 ACTIONS）；`withdraw`＝錄音者刪自己待審中的（C745）
//
// ⚠ 鑰匙**只收 `Authorization: Bearer`**，不收網址參數（網址會落進存取紀錄）；回應一律 `no-store`，
//   唯一例外＝一般讀者取上線版音檔（留在他自己的瀏覽器一天，省請求；下架後清單就不再給編號）。
// ⚠ 音檔放**私有** R2 桶（綁定名 `AUDIO`），只從這裡驗過身分才送出；公開的書影桶不可放錄音（未審的會外流）。
// ⚠ 綁定或資料表不在＝503（`no-binding`／`no-table`），前端據此不顯示錄音鈕；其他端點不受影響。
// 綁定需求：D1 `DB`（表 `recordings` 12 欄，見外層清單〈Cloudflare_錄音後台三件〉）＋R2 `AUDIO`＋Secret `TEAM_TOKENS`。
// 鑰匙與審核者名單之單一真相＝`feedback.js`，這裡只 import。
import { teamNameFor, bearer, json, isReviewerName } from './feedback.js';

// 開放給一般讀者之開關。前端 `assets/recorder.js` 有同名常數，兩邊必須同值（`test_recorder.py` 驗）。
//   開＝沒有鑰匙者也能查、能聽**上線版**；送出與審核仍要鑰匙。C745（U457；站主 M093_X1 §二.2）起開。
export const REC_PUBLIC = true;

// `withdrawn`＝錄音者自刪（C745／U458）：只隱藏、R2 檔不刪；審核者仍聽得到，不能恢復。
export const STATUSES = ['pending', 'live', 'replaced', 'rejected', 'withdrawn'];
export const SAMPLE_RATE = 16000;
export const MAX_MS = 60000;
export const MIN_MS = 200;
export const MAX_WAV_BYTES = 44 + (MAX_MS / 1000) * SAMPLE_RATE * 2;
export const MAX_BODY_BYTES = MAX_WAV_BYTES + 16384;     // multipart 之分隔與文字欄
export const SNAP_MAX = 1000;
export const PAGE_SIZE = 50;

export const ID_RE = /^[0-9a-f]{32}$/;
export const EID_RE = /^p\d{4}-[\w-]{1,40}$/;
export const SLOT_RE = /^(?:head|s(?:0|[1-9]\d?)\.e(?:0|[1-9]\d?))$/;

// 審核動作 → 可由哪些狀態來、變成什麼（自刪不在這裡：權限不同，見 `withdraw`）。`to: 'live'` 者會把同槽舊上線版一併轉走。
export const ACTIONS = {
  approve: { from: ['pending', 'rejected'], to: 'live' },   // 通過；退回按錯也可改為通過
  reject: { from: ['pending'], to: 'rejected' },            // 退回（音檔不刪）
  restore: { from: ['replaced'], to: 'live' },              // 恢復被換掉的
  takedown: { from: ['live'], to: 'replaced' },             // 下架
  confirm: { from: ['live'], to: 'live' },                  // 原文改過、錄音仍適用＝更新比對用原文
};

const COLS = 'id, eid, slot, reporter, status, created, reviewed_by, reviewed_at, dur_ms, text_snap';
const PUB_COLS = 'id, slot, status, text_snap';           // 給一般讀者的欄：不含任何人名與時間
const NO_STORE = { 'cache-control': 'no-store' };
const PUB_AUDIO = { 'cache-control': 'private, max-age=86400' };
const reply = (obj, status = 200) => json(obj, status, NO_STORE);

export function isMissingTableErr(e) {
  return /no such table/i.test(String((e && e.message) || e || ''));
}

// 只收本站前端產的那一種 WAV（44 位元組標頭、PCM 16 位元、單聲道、16 kHz）。→ 毫秒數；不合＝0
export function wavMs(buf) {
  const n = buf.byteLength;
  if (n <= 44 || n > MAX_WAV_BYTES || (n % 2)) return 0;
  const v = new DataView(buf);
  const tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || v.getUint32(4, true) !== n - 8 || tag(8) !== 'WAVE') return 0;
  if (tag(12) !== 'fmt ' || v.getUint32(16, true) !== 16 || v.getUint16(20, true) !== 1) return 0;
  if (v.getUint16(22, true) !== 1 || v.getUint32(24, true) !== SAMPLE_RATE) return 0;
  if (v.getUint32(28, true) !== SAMPLE_RATE * 2 || v.getUint16(32, true) !== 2 || v.getUint16(34, true) !== 16) return 0;
  if (tag(36) !== 'data' || v.getUint32(40, true) !== n - 44) return 0;
  return Math.round((n - 44) / 2 / SAMPLE_RATE * 1000);
}

// 這個人聽不聽得到這一筆（單一判準：清單與音檔都用它）
export function canHear(who, row) {
  if (who.reviewer) return true;
  if (row.status === 'live') return true;
  return row.status === 'pending' && !!who.name && row.reporter === who.name;
}

function whoIs(env, request) {
  const name = teamNameFor(env, bearer(request));
  return { name, reviewer: isReviewerName(name) };
}

// 各端點共用之外殼：缺綁定、缺表、其他例外各回明確錯誤碼，不讓例外外漏
async function guard(tag, env, fn) {
  try {
    if (!env.DB || !env.AUDIO) return reply({ ok: false, err: 'no-binding' }, 503);
    return await fn();
  } catch (e) {
    if (isMissingTableErr(e)) return reply({ ok: false, err: 'no-table' }, 503);
    console.error('[recording] ' + tag, e);
    return reply({ ok: false, err: 'server', detail: String((e && e.message) || e).slice(0, 200) }, 500);
  }
}

export async function onRequestGet({ request, env }) {
  const who = whoIs(env, request);
  if (!who.name && !REC_PUBLIC) return reply({ ok: false, err: 'unauthorized' }, 401);
  const q = new URL(request.url).searchParams;
  return guard('GET', env, () => {
    if (q.has('audio')) return getAudio(env, who, q.get('audio'));
    if (q.has('list')) return getList(env, who, q.get('list'), q.get('offset'));
    return getEntry(env, who, q.get('eid') || '');
  });
}

async function getEntry(env, who, eid) {
  if (!EID_RE.test(eid)) return reply({ ok: false, err: 'bad-eid' }, 400);
  if (!who.name) {
    const rs = await env.DB.prepare('SELECT ' + PUB_COLS + " FROM recordings WHERE eid = ? AND status = 'live'").bind(eid).all();
    return reply({ ok: true, items: rs.results || [] });
  }
  const st = who.reviewer
    ? env.DB.prepare('SELECT ' + COLS + ' FROM recordings WHERE eid = ? ORDER BY created DESC, id').bind(eid)
    : env.DB.prepare('SELECT ' + COLS + " FROM recordings WHERE eid = ? AND status IN ('live','pending')"
        + ' ORDER BY created DESC, id').bind(eid);
  const rows = ((await st.all()).results || []).filter(r => canHear(who, r));
  return reply({ ok: true, me: who.name, reviewer: who.reviewer, items: rows });
}

async function getList(env, who, status, offset) {
  if (!who.reviewer) return reply({ ok: false, err: 'not-reviewer' }, 403);
  if (!STATUSES.includes(status)) return reply({ ok: false, err: 'bad-status' }, 400);
  const off = /^\d{1,6}$/.test(offset || '') ? parseInt(offset, 10) : 0;
  // 待審＝先送先審；其餘＝新的在前
  const dir = status === 'pending' ? 'ASC' : 'DESC';
  const rs = await env.DB.prepare('SELECT ' + COLS + ' FROM recordings WHERE status = ? ORDER BY created ' + dir
    + ', id LIMIT ? OFFSET ?').bind(status, PAGE_SIZE + 1, off).all();
  const rows = rs.results || [];
  const np = await env.DB.prepare("SELECT COUNT(*) AS n FROM recordings WHERE status = 'pending'").bind().all();
  return reply({
    ok: true, status, offset: off, more: rows.length > PAGE_SIZE,
    n_pending: (np.results && np.results[0] && np.results[0].n) || 0, items: rows.slice(0, PAGE_SIZE),
  });
}

async function getAudio(env, who, id) {
  const gone = () => reply({ ok: false, err: 'not-found' }, 404);
  if (!ID_RE.test(id || '')) return gone();
  const rs = await env.DB.prepare('SELECT r2_key, reporter, status FROM recordings WHERE id = ?').bind(id).all();
  const row = rs.results && rs.results[0];
  if (!row || !canHear(who, row)) return gone();
  const obj = await env.AUDIO.get(row.r2_key);
  if (!obj) {
    console.error('[recording] 資料列在、音檔不在', id);
    return gone();
  }
  return new Response(obj.body, {
    headers: Object.assign({ 'content-type': 'audio/wav', 'x-content-type-options': 'nosniff' }, who.name ? NO_STORE : PUB_AUDIO),
  });
}

async function rowById(env, id) {
  const rs = await env.DB.prepare('SELECT id, eid, slot, reporter, status FROM recordings WHERE id = ?').bind(id).all();
  return (rs.results && rs.results[0]) || null;
}

export async function onRequestPost({ request, env }) {
  const who = whoIs(env, request);
  if (!who.name) return reply({ ok: false, err: 'unauthorized' }, 401);
  return guard('POST', env, async () => {
    const len = parseInt(request.headers.get('content-length') || '0', 10);
    if (len > MAX_BODY_BYTES) return reply({ ok: false, err: 'too-large' }, 413);
    let form;
    try { form = await request.formData(); } catch (e) { return reply({ ok: false, err: 'bad-form' }, 400); }
    const text = k => { const v = form.get(k); return typeof v === 'string' ? v : ''; };
    const id = text('id');
    const eid = text('eid');
    const slot = text('slot');
    const snap = text('text_snap');
    const file = form.get('audio');
    if (!ID_RE.test(id)) return reply({ ok: false, err: 'bad-id' }, 400);
    if (!EID_RE.test(eid)) return reply({ ok: false, err: 'bad-eid' }, 400);
    if (!SLOT_RE.test(slot)) return reply({ ok: false, err: 'bad-slot' }, 400);
    if (!snap || snap.length > SNAP_MAX) return reply({ ok: false, err: 'bad-snap' }, 400);
    if (!file || typeof file === 'string') return reply({ ok: false, err: 'no-audio' }, 400);
    if (file.size > MAX_WAV_BYTES) return reply({ ok: false, err: 'too-large' }, 413);
    const buf = await file.arrayBuffer();
    const ms = wavMs(buf);
    if (ms < MIN_MS) return reply({ ok: false, err: 'bad-wav' }, 400);

    // 同一段錄音帶固定編號：重送（連按、逾時後再按）＝回原列、不變兩份
    const same = r => r.reporter === who.name && r.eid === eid && r.slot === slot;
    const old = await rowById(env, id);
    if (old) {
      return same(old) ? reply({ ok: true, id, status: old.status, dup: true })
        : reply({ ok: false, err: 'id-taken' }, 409);
    }
    // 先存音檔、再寫資料列：反過來的話，存檔失敗會留下一筆聽不到的待審件
    const key = `rec/${eid}/${slot}/${id}.wav`;
    await env.AUDIO.put(key, buf, { httpMetadata: { contentType: 'audio/wav' } });
    try {
      await env.DB.prepare('INSERT INTO recordings (id, eid, slot, r2_key, reporter, status, dur_ms, bytes, text_snap)'
        + " VALUES (?,?,?,?,?,'pending',?,?,?)").bind(id, eid, slot, key, who.name, ms, buf.byteLength, snap).run();
    } catch (e) {
      // 失敗可能是「同一件的另一次請求已寫入」：先回查，確定沒有那一列才刪音檔（查不動＝留著，寧可多一個孤檔）
      const row = await rowById(env, id);
      if (row && same(row)) return reply({ ok: true, id, status: row.status, dup: true });
      if (!row) await env.AUDIO.delete(key);
      throw e;
    }
    return reply({ ok: true, id, status: 'pending', dur_ms: ms });
  });
}

// 錄音者刪自己待審中的（C745／U458；站主 M093_X1 §二.3）。審核者也只能刪自己的，別人的用「退回」。
//   不是自己的與不存在回同一個 404（不洩漏有沒有這份）。寫入時再驗一次「還是待審」＝與「通過」同時按只有一個成功。
async function withdraw(env, who, id) {
  const row = await rowById(env, id);
  if (!row || row.reporter !== who.name) return reply({ ok: false, err: 'not-found' }, 404);
  if (row.status !== 'pending') return reply({ ok: false, err: 'stale' }, 409);
  const r = await env.DB.prepare("UPDATE recordings SET status = 'withdrawn', reviewed_by = ?, reviewed_at = datetime('now')"
    + " WHERE id = ? AND reporter = ? AND status = 'pending'").bind(who.name, id, who.name).run();
  return r.meta.changes ? reply({ ok: true, id, status: 'withdrawn' }) : reply({ ok: false, err: 'stale' }, 409);
}

export async function onRequestPatch({ request, env }) {
  const who = whoIs(env, request);
  if (!who.name) return reply({ ok: false, err: 'unauthorized' }, 401);
  return guard('PATCH', env, async () => {
    const raw = await request.text();
    if (raw.length > 8192) return reply({ ok: false, err: 'too-large' }, 413);
    let b;
    try { b = JSON.parse(raw); } catch (e) { b = null; }
    if (!b || typeof b !== 'object') return reply({ ok: false, err: 'bad-json' }, 400);
    const id = String(b.id || '');
    const own = b.action === 'withdraw';                              // 唯一放寬給非審核者的動作
    if (!own && !who.reviewer) return reply({ ok: false, err: 'not-reviewer' }, 403);
    const act = Object.prototype.hasOwnProperty.call(ACTIONS, b.action) ? ACTIONS[b.action] : null;
    if (!ID_RE.test(id)) return reply({ ok: false, err: 'bad-id' }, 400);
    if (own) return withdraw(env, who, id);
    if (!act) return reply({ ok: false, err: 'bad-action' }, 400);
    const row = await rowById(env, id);
    if (!row) return reply({ ok: false, err: 'not-found' }, 404);
    const stale = () => reply({ ok: false, err: 'stale' }, 409);     // 別人先動過＝不重複處理，前端重抓清單
    if (!act.from.includes(row.status)) return stale();

    const STAMP = "reviewed_by = ?, reviewed_at = datetime('now')";
    if (b.action === 'confirm') {
      const snap = typeof b.text_snap === 'string' ? b.text_snap : '';
      if (!snap || snap.length > SNAP_MAX) return reply({ ok: false, err: 'bad-snap' }, 400);
      const r = await env.DB.prepare('UPDATE recordings SET text_snap = ?, ' + STAMP + " WHERE id = ? AND status = 'live'")
        .bind(snap, who.name, id).run();
      return r.meta.changes ? reply({ ok: true, id, status: 'live' }) : stale();
    }
    const stmts = [];
    if (act.to === 'live') {
      // 同槽只留一份上線版（另有唯一索引守著）：舊的先轉走、新的才立，同一批＝同一交易。
      //   EXISTS＝本件若已被別人動過，舊上線版也不動。
      stmts.push(env.DB.prepare("UPDATE recordings SET status = 'replaced' WHERE eid = ? AND slot = ? AND status = 'live'"
        + ' AND EXISTS (SELECT 1 FROM recordings WHERE id = ? AND status = ?)').bind(row.eid, row.slot, id, row.status));
    }
    stmts.push(env.DB.prepare('UPDATE recordings SET status = ?, ' + STAMP + ' WHERE id = ? AND status = ?')
      .bind(act.to, who.name, id, row.status));
    const rs = await env.DB.batch(stmts);
    return rs[rs.length - 1].meta.changes ? reply({ ok: true, id, status: act.to }) : stale();
  });
}
