// 생활비 앱 서버 기능 (Cloud Functions for Firebase)
// 1) processInbox  : MacroDroid가 보낸 알림(users/{uid}/inbox)이 들어오면 앱을 안 열어도 바로 카드/입출금 기록으로 정리
// 2) widget 갱신   : 카드/입출금 기록이 바뀔 때마다 위젯용 요약(widget/{위젯키})을 다시 계산
// 해석 규칙은 index.html(앱)의 parseTossNoti / parseWalletNoti / parseBankNoti / splitLoc 와 같게 유지할 것
const { onDocumentCreated, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const admin = require('firebase-admin');
const crypto = require('crypto');

admin.initializeApp();
const db = admin.firestore();

// Firestore 데이터베이스 위치와 같아야 함 (콘솔 → Firestore → 데이터베이스 위치 확인)
const REGION = 'asia-northeast3';
setGlobalOptions({ region: REGION, maxInstances: 2, memory: '256MiB' });

// ── 날짜: 한국 시간 기준 ──
const KST = 9 * 3600 * 1000;
const pad2 = n => String(n).padStart(2, '0');
function kstDate(ms) { const d = new Date(ms + KST); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; }
function kstMonth(ms) { return kstDate(ms).slice(0, 7); }
function nextMonth(k) { let [y, m] = k.split('-').map(Number); m++; if (m > 12) { m = 1; y++; } return `${y}-${pad2(m)}`; }

// ── 알림 해석 (앱과 동일) ──
function splitLoc(text) {
  const m = String(text || '').match(/\s*\[위치:([^\]]*)\]\s*$/);
  if (!m) return { text, loc: null };
  const n = m[1].match(/-?\d+\.\d+/g);
  let loc = null;
  if (n && n.length >= 2) { const lat = +n[0], lng = +n[1]; if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) loc = { lat, lng }; }
  return { text: text.slice(0, m.index), loc };
}
function parseTossNoti(title, text) {
  title = String(title || '').trim(); text = String(text || '').trim();
  const all = title + ' ' + text;
  if (!/결제/.test(all)) return null;
  const am = all.match(/([\d,]+)\s*원/); if (!am) return null;
  const amount = parseInt(am[1].replace(/,/g, ''), 10); if (!amount) return null;
  const line = text.includes('|') ? text : (title.includes('|') ? title : '');
  if (!line) return null;
  const parts = line.split('|');
  const card = parts[0].replace(/[\d,]+\s*원\s*결제(\s*취소)?/, '').trim();
  const rest = parts.slice(1).join('|').trim();
  const inst = rest.match(/\(([^()]*)\)\s*$/);
  const merchant = (inst ? rest.slice(0, inst.index) : rest).trim();
  if (!card) return null;
  return { amount, card, merchant: merchant || '(가맹점 없음)', plan: inst ? inst[1].trim() : '', cancel: /취소/.test(all) };
}
function parseWalletNoti(title, text) {
  title = String(title || '').trim(); text = String(text || '').replace(/\s+/g, ' ').trim();
  const i = text.indexOf('(으)로');
  if (i < 0 || !/결제|환불|취소/.test(text)) return null;
  const am = text.slice(i).match(/([\d,]+)\s*원/); if (!am) return null;
  const amount = parseInt(am[1].replace(/,/g, ''), 10); if (!amount) return null;
  const card = text.slice(0, i).replace(/[•·∙*]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!card) return null;
  return { amount, card, merchant: title || '(가맹점 없음)', plan: '', cancel: /환불|취소/.test(text) };
}
const WALLET_DEFAULT_NAMES = [[/^Redot Card/i, '레드카드']];
function parseBankNoti(title, text) {
  const raw = (String(title || '') + ' ' + String(text || '')).replace(/\s+/g, ' ').trim();
  const t = raw.replace(/입출금/g, ' ');
  const iIn = t.search(/입금/), iOut = t.search(/출금/);
  if (iIn < 0 && iOut < 0) return null;
  if (/예정|예약/.test(t)) return null;
  const type = iOut >= 0 && (iIn < 0 || iOut < iIn) ? '출금' : '입금';
  const cleaned = t.replace(/잔액\s*:?\s*[\d,]+\s*원?/g, ' ').replace(/\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2}/g, ' ').replace(/\(\s*\d{1,4}\s*\)/g, ' ').replace(/\d{1,2}[\/.-]\d{1,2}/g, ' ').replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ').replace(/[\d-]*\*+[\d*-]*/g, ' ');
  const cands = [...cleaned.matchAll(/\d{1,3}(?:,\d{3})+|\d{4,}/g)].map(m => ({ v: parseInt(m[0].replace(/,/g, ''), 10), i: m.index, won: /^\s*원/.test(cleaned.slice(m.index + m[0].length)) }));
  if (!cands.length) return { type, amount: 0, raw };
  const k = cleaned.search(type === '출금' ? /출금/ : /입금/);
  cands.sort((a, b) => (b.won - a.won) || (Math.abs(a.i - k) - Math.abs(b.i - k)));
  return { type, amount: cands[0].v || 0, raw };
}
const BANKS = [['농협', /농협|NH|nonghyup/i], ['국민은행', /KB|국민(?!연금|건강|카드)|스타뱅킹/i]];
function bankOf(t) {
  const raw = String(t.raw || ''); let best = '', bi = 1e9;
  BANKS.forEach(([n, re]) => { const i = raw.search(re); if (i >= 0 && i < bi) { bi = i; best = n; } });
  return best || '국민은행';
}

// ── 1) 알림 처리 ──
exports.processInbox = onDocumentCreated('users/{uid}/inbox/{id}', async event => {
  const snap = event.data; if (!snap) return;
  const { uid, id } = event.params;
  const userRef = db.doc(`users/${uid}`);
  const f = snap.data() || {};
  const cfgRef = userRef.collection('settings').doc('autolog');
  const cfg = (await cfgRef.get()).data() || {};
  // 키가 안 맞는 문서는 건드리지 않음 (앱의 보안 규칙이 이미 막지만 한 번 더 확인)
  if (cfg.key && f.key !== cfg.key) { logger.warn('key mismatch', uid, id); return; }

  const title = f.title || '';
  const lc = splitLoc(f.text || ''); const text = lc.text; const loc = lc.loc;
  const atMs = snap.createTime ? snap.createTime.toMillis() : Date.now();
  const date = kstDate(atMs);

  const p = parseTossNoti(title, text) || parseWalletNoti(title, text);
  if (!p) {
    const b = parseBankNoti(title, text);
    if (!b) return;                                     // 모르는 알림 → inbox에 남겨 둠(앱의 '인식 못한 알림'에서 보임)
    await userRef.collection('banklog').doc('auto_' + id).set({ ...b, date, at: atMs });
    await snap.ref.delete();
    return;
  }

  const map = cfg.map || { 'KB국민카드': '국민카드' };
  if (!(p.card in map)) {
    const d = WALLET_DEFAULT_NAMES.find(([re]) => re.test(p.card));
    map[p.card] = d ? d[1] : p.card;
    await cfgRef.set({ map }, { merge: true });
  }
  const name = (map[p.card] || p.card).trim() || p.card;
  const rec = { card: name, amount: p.amount, merchant: p.merchant, plan: p.plan, date, at: atMs };
  if (loc) rec.loc = loc;
  const col = userRef.collection('cardtx');
  const ref = col.doc('auto_' + id);

  if (p.cancel) {
    const qs = await col.where('card', '==', name).where('amount', '==', p.amount).get();
    const hit = qs.docs.filter(d => d.data().merchant === p.merchant && d.id !== ref.id).sort((a, b) => (b.data().at || 0) - (a.data().at || 0))[0];
    if (hit) await hit.ref.delete();
    else await ref.set({ ...rec, amount: -p.amount, cancel: true });
  } else {
    // 같은 결제가 다른 앱 알림으로 이미 들어왔으면(같은 카드·금액, 5분 이내) 건너뛰기
    const qs = await col.where('card', '==', name).where('amount', '==', p.amount).get();
    const dup = qs.docs.some(d => { const t = d.data(); return d.id !== ref.id && !t.cancel && Math.abs((t.at || 0) - atMs) < 5 * 60 * 1000; });
    if (!dup) await ref.set(rec);
  }
  await snap.ref.delete();
});

// ── 2) 위젯 요약 ──
// 카드/입출금 탭 맨 위 박스와 같은 숫자: 이번 달 카드결제 합계·카드별·건수 / 국민은행·농협 출금·입금·건수
const won = n => (n < 0 ? '-' : '') + '₩' + Math.abs(Math.round(n)).toLocaleString('ko-KR');
async function ensureWidgetKey(uid) {
  const ref = db.doc(`users/${uid}/settings/autolog`);
  return db.runTransaction(async tr => {
    const s = await tr.get(ref);
    const k = s.exists && s.data().widgetKey;
    if (k) return k;
    const nk = crypto.randomBytes(16).toString('hex');
    tr.set(ref, { widgetKey: nk }, { merge: true });
    return nk;
  });
}
async function rebuildWidget(uid) {
  const now = Date.now();
  const k = kstMonth(now), from = k + '-01', to = nextMonth(k) + '-01';
  const userRef = db.doc(`users/${uid}`);
  const [cs, bs] = await Promise.all([
    userRef.collection('cardtx').where('date', '>=', from).where('date', '<', to).get(),
    userRef.collection('banklog').where('date', '>=', from).where('date', '<', to).get(),
  ]);
  const card = cs.docs.map(d => d.data());
  const bank = bs.docs.map(d => d.data());
  const total = card.reduce((s, t) => s + (t.amount || 0), 0);
  const pays = card.filter(t => !t.cancel).length, cancels = card.length - pays;
  const by = {};
  card.forEach(t => { by[t.card] = (by[t.card] || 0) + (t.amount || 0); });
  const cards = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([name, sum]) => ({ name, sum }));
  const bsum = b => {
    const a = bank.filter(t => bankOf(t) === b);
    return {
      out: a.filter(t => t.type === '출금').reduce((s, t) => s + (t.amount || 0), 0),
      inn: a.filter(t => t.type === '입금').reduce((s, t) => s + (t.amount || 0), 0),
      cnt: a.length,
    };
  };
  const kb = bsum('국민은행'), nh = bsum('농협');
  const m = +k.slice(5);
  const upd = new Date(now + KST);
  const updated = `${upd.getUTCMonth() + 1}/${upd.getUTCDate()} ${pad2(upd.getUTCHours())}:${pad2(upd.getUTCMinutes())}`;
  // KWGT에서 쓰기 쉽게 모두 '글자'로 저장 (금액은 ₩ 붙인 형태)
  const w = {
    month: `${m}월`,
    card_title: `💳 ${m}월 카드결제`,
    card_total: won(total),
    card_count: `${pays}건${cancels ? ` · 취소 ${cancels}건` : ''}`,
    card_lines: cards.map(c => `${c.name}  ${won(c.sum)}`).join('\n'),
    kb_out: won(kb.out), kb_in: won(kb.inn), kb_count: `${kb.cnt}건`,
    nh_out: won(nh.out), nh_in: won(nh.inn), nh_count: `${nh.cnt}건`,
    updated,
    text: [
      `💳 ${m}월 카드결제 ${won(total)} (${pays}건)`,
      ...cards.map(c => `  ${c.name} ${won(c.sum)}`),
      `🏦 국민은행 출금 ${won(kb.out)} · 입금 ${won(kb.inn)}`,
      `🏦 농협은행 출금 ${won(nh.out)} · 입금 ${won(nh.inn)}`,
      `갱신 ${updated}`,
    ].join('\n'),
  };
  cards.slice(0, 4).forEach((c, i) => { w[`card${i + 1}_name`] = c.name; w[`card${i + 1}_sum`] = won(c.sum); });
  for (let i = cards.length; i < 4; i++) { w[`card${i + 1}_name`] = ''; w[`card${i + 1}_sum`] = ''; }
  const key = await ensureWidgetKey(uid);
  await db.doc(`widget/${key}`).set(w);
}
exports.widgetOnCard = onDocumentWritten('users/{uid}/cardtx/{id}', e => rebuildWidget(e.params.uid));
exports.widgetOnBank = onDocumentWritten('users/{uid}/banklog/{id}', e => rebuildWidget(e.params.uid));

// 달이 바뀌면(기록이 없어도) 위젯을 새 달로 — 매일 0시 5분(한국 시간)
const { onSchedule } = require('firebase-functions/v2/scheduler');
exports.widgetDaily = onSchedule({ schedule: '5 0 * * *', timeZone: 'Asia/Seoul' }, async () => {
  const users = await db.collection('users').listDocuments();
  for (const u of users) {
    const s = await u.collection('settings').doc('autolog').get();
    if (s.exists && s.data().widgetKey) await rebuildWidget(u.id);
  }
});
