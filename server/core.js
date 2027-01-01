// 생활비 앱 서버 동기화 공용 코드 (GitHub Actions의 sync.js가 사용)
// 1) processInboxDoc : MacroDroid가 보낸 알림(users/{uid}/inbox)을 앱을 안 열어도 카드/입출금 기록으로 정리
// 2) rebuildWidget   : 위젯용 요약(widget/{위젯키})을 다시 계산
// 해석 규칙은 index.html(앱)의 parseTossNoti / parseWalletNoti / parseBankNoti / splitLoc 와 같게 유지할 것
const crypto = require('crypto');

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
  let sep='|';
  let line=text.includes('|')?text:(title.includes('|')?title:'');
  if(!line){   // 토스페이 등: "청춘대로 톡톡카드 · 삼성화재 다이렉트(일시불) 보너스 포인트 적립 가능"
    line=[text,title].find(x=>/\s[·•∙・ㆍ‧]\s/.test(x))||'';
    if(!line)return null;
    sep=line.match(/\s([·•∙・ㆍ‧])\s/)[1];
  }
  const parts=line.split(sep);
  const card=parts[0].replace(/[\d,]+\s*원\s*결제(\s*취소)?/,'').trim();
  const rest=parts.slice(1).join(sep).trim();
  // 할부 표시: 끝에 (일시불) / 뒤에 다른 글이 더 붙어 있으면 (일시불)·(3개월 할부) 같은 괄호를 찾음
  const inst=rest.match(/\(([^()]*)\)\s*$/)||rest.match(/\(((?:일시불|[^()]*할부|\d+\s*개월)[^()]*)\)/);
  const merchant = (inst ? rest.slice(0, inst.index) : rest).trim();
  if (!card) return null;
  return { amount, card, merchant: merchant || '(가맹점 없음)', plan: inst ? inst[1].trim() : '', src: sep === '|' ? 'toss' : 'tosspay', cancel: /취소/.test(all) };
}
function parseWalletNoti(title, text) {
  title = String(title || '').trim(); text = String(text || '').replace(/\s+/g, ' ').trim();
  const i = text.indexOf('(으)로');
  if (i < 0 || !/결제|환불|취소/.test(text)) return null;
  const am = text.slice(i).match(/([\d,]+)\s*원/); if (!am) return null;
  const amount = parseInt(am[1].replace(/,/g, ''), 10); if (!amount) return null;
  const card = text.slice(0, i).replace(/[•·∙*]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!card) return null;
  return { amount, card, merchant: title || '(가맹점 없음)', plan: '', src: 'wallet', cancel: /환불|취소/.test(text) };
}
const WALLET_DEFAULT_NAMES = [[/^Redot Card/i, '레드카드']];
// RedotPay 앱 알림: 제목 "Transaction successful" / 내용 "Card 0000 transaction successful 가맹점명 12000.00KRW"
// 카드 이름을 "Redot Card 끝4자리"로 만들어 월렛 알림과 같은 '레드카드'로 기록(같은 결제가 월렛으로도 오면 5분 중복 검사로 한 번만)
function parseRedotNoti(title,text){
  const all=(String(title||'')+' '+String(text||'')).replace(/\s+/g,' ').trim();
  const cm=all.match(/\bCard\s*[•·*]*\s*(\d{4})\b/i);if(!cm)return null;
  if(/fail|declin|reject|insufficient/i.test(all))return null;
  if(!/success|complete|approved|refund|revers|cancel/i.test(all))return null;
  const am=all.match(/([\d,]+(?:\.\d+)?)\s*KRW\b/i)||all.match(/KRW\s*([\d,]+(?:\.\d+)?)/i)||all.match(/₩\s*([\d,]+(?:\.\d+)?)/);
  if(!am)return null;   // 원화가 아닌 결제는 '인식 못한 알림'으로 남겨 직접 기록
  const amount=Math.round(parseFloat(am[1].replace(/,/g,'')));if(!amount)return null;
  const body=String(text||'').replace(/\s+/g,' ').trim();
  const mm=body.match(/(?:successful(?:ly)?|completed?|approved|refunded|refund|reversed|cancell?ed)\s*:?\s*(.*?)\s*(?:KRW\s*)?[₩]?\s*[\d,]+(?:\.\d+)?\s*(?:KRW)?\s*$/i);
  const merchant=(mm&&mm[1]||'').replace(/^(successful(ly)?|completed?|approved)\s+/i,'').replace(/^(at|to|from)\s+/i,'').trim();
  return{amount,card:'Redot Card '+cm[1],merchant:merchant||'(가맹점 없음)',plan:'',src:'redot',cancel:/refund|revers|cancel/i.test(all)};
}

// 같은 결제인지 판단(앱 index.html과 서버 server/core.js가 같은 규칙이어야 함)
// - 기록마다 어느 앱 알림이 왔는지 srcs:{알림종류:알림id}로 남김. 같은 카드·금액이 5분 이내라도 '다른 앱' 알림일 때만 같은 결제로 봄
// - 같은 앱에서 또 온 알림은 새 결제. 단 30초 안에 가맹점까지 같으면 알림이 두 번 뜬 것으로 봄
// - srcs가 없는 기록(예전 기록·직접 입력)은 전처럼 5분 이내면 같은 결제로 봄
function findSameTx(list,src,id,p,at){
  const near=list.filter(t=>!t.cancel&&t.id!=='auto_'+id&&Math.abs((t.at||0)-at)<5*60*1000)
    .sort((a,b)=>Math.abs((a.at||0)-at)-Math.abs((b.at||0)-at));
  return near.find(t=>t.srcs&&t.srcs[src]===id)
    ||near.find(t=>t.srcs&&t.srcs[src]&&t.merchant===p.merchant&&Math.abs((t.at||0)-at)<30*1000)
    ||near.find(t=>!t.srcs||!t.srcs[src])||null;
}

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
  if (t.bank) return t.bank;   // 앱에서 직접 입력한 기록(카카오뱅크 등)은 적은 은행 이름 — 위젯의 국민·농협 합계에 안 섞임
  const raw = String(t.raw || ''); let best = '', bi = 1e9;
  BANKS.forEach(([n, re]) => { const i = raw.search(re); if (i >= 0 && i < bi) { bi = i; best = n; } });
  return best || '국민은행';
}

// ── 1) 알림 처리 ── (반환: 'card' | 'cancel' | 'dup' | 'bank' | 'unknown' | 'skip')
async function processInboxDoc(db, uid, snap, cfg) {
  const userRef = db.doc(`users/${uid}`);
  const f = snap.data() || {};
  if (cfg.key && f.key !== cfg.key) return 'skip';      // 키가 안 맞는 문서는 건드리지 않음
  const title = f.title || '';
  const lc = splitLoc(f.text || ''); const text = lc.text; const loc = lc.loc;
  const atMs = snap.createTime ? snap.createTime.toMillis() : Date.now();
  const date = kstDate(atMs);
  const id = snap.id;

  const p = parseTossNoti(title, text) || parseWalletNoti(title, text) || parseRedotNoti(title, text);
  if (!p) {
    const b = parseBankNoti(title, text);
    if (!b) return 'unknown';                           // 모르는 알림 → inbox에 남겨 둠(앱의 '인식 못한 알림'에서 보임)
    await userRef.collection('banklog').doc('auto_' + id).set({ ...b, date, at: atMs });
    await snap.ref.delete();
    return 'bank';
  }
  const map = cfg.map || (cfg.map = { 'KB국민카드': '국민카드' });
  if (!(p.card in map)) {
    const d = WALLET_DEFAULT_NAMES.find(([re]) => re.test(p.card));
    map[p.card] = d ? d[1] : p.card;
    await userRef.collection('settings').doc('autolog').set({ map: { [p.card]: map[p.card] } }, { merge: true });
  }
  const name = (map[p.card] || p.card).trim() || p.card;
  const rec = { card: name, raw: p.card, amount: p.amount, merchant: p.merchant, plan: p.plan, date, at: atMs };
  if (loc) rec.loc = loc;
  const col = userRef.collection('cardtx');
  const ref = col.doc('auto_' + id);
  // 앱이 그 사이 먼저 처리했으면(알림이 이미 지워짐) 건너뜀 → 취소가 두 번 적용되는 것 방지
  if (!(await snap.ref.get()).exists) return 'skip';
  let res;
  if (p.cancel) {
    const qs = await col.where('card', '==', name).where('amount', '==', p.amount).get();
    const hit = qs.docs.filter(d => d.data().merchant === p.merchant && d.id !== ref.id).sort((a, b) => (b.data().at || 0) - (a.data().at || 0))[0];
    if (hit) await hit.ref.delete();
    else await ref.set({ ...rec, amount: -p.amount, cancel: true });
    res = 'cancel';
  } else {
    // 같은 결제가 다른 앱 알림으로 이미 들어왔으면 건너뛰고, 어느 앱 알림까지 왔는지만 표시
    rec.srcs = { [p.src]: id };
    const qs = await col.where('card', '==', name).where('amount', '==', p.amount).get();
    const same = findSameTx(qs.docs.map(d => ({ ...d.data(), id: d.id })), p.src, id, p, atMs);
    if (!same) await ref.set(rec);
    else if (!same.srcs || !same.srcs[p.src]) await col.doc(same.id).update({ ['srcs.' + p.src]: id });
    res = same ? 'dup' : 'card';
  }
  await snap.ref.delete();
  return res;
}

// ── 2) 위젯 요약 ──
// 카드/입출금 탭 맨 위 박스와 같은 숫자: 이번 달 카드결제 합계·카드별·건수 / 국민은행·농협 출금·입금·건수
const won = n => (n < 0 ? '-' : '') + '₩' + Math.abs(Math.round(n)).toLocaleString('ko-KR');
async function ensureWidgetKey(db, uid) {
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
async function rebuildWidget(db, uid) {
  const now = Date.now();
  const k = kstMonth(now), from = k + '-01', to = nextMonth(k) + '-01';
  const userRef = db.doc(`users/${uid}`);
  const [cs, bs, ins, ins2] = await Promise.all([
    userRef.collection('cardtx').where('date', '>=', from).where('date', '<', to).get(),
    userRef.collection('banklog').where('date', '>=', from).where('date', '<', to).get(),
    userRef.collection('cardtx').where('plan', 'not-in', ['', '일시불']).get(),   // 할부 후보(지난 달 할부도 이번 달 회차가 있음)
    userRef.collection('cardtx').where('inst', '>=', 2).get(),                     // 앱의 💳 할부 버튼으로 직접 정한 할부
  ]);
  // 카드 할부('N개월'): 결제한 달이 1회차, N개월 동안 달마다 나눈 금액만 합계에 (앱 cardSlices()와 같은 규칙)
  const instN = t => { if (t.inst != null) { const v = +t.inst || 0; return v >= 2 && v <= 60 ? v : 0; }
    const m = String(t.plan || '').match(/(\d+)\s*개월/); const n = m ? +m[1] : 0; return n >= 2 && n <= 60 ? n : 0; };
  const mDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
  const slice = t => {
    const n = instN(t); if (!n) return t.date && t.date.slice(0, 7) === k ? t : null;
    const i = mDiff(t.date.slice(0, 7), k); if (i < 0 || i >= n) return null;
    const full = t.amount || 0, per = Math.trunc(full / n);
    return { ...t, amount: i === n - 1 ? full - per * (n - 1) : per };
  };
  const seen = new Set(), raw = [];
  [...cs.docs, ...ins.docs, ...ins2.docs].forEach(d => { if (!seen.has(d.id)) { seen.add(d.id); raw.push(d.data()); } });
  // '미분류'(excl)로 지정한 내역은 위젯 합계에서 뺌
  const card = raw.map(slice).filter(t => t && !t.excl);
  const bank = bs.docs.map(d => d.data()).filter(t => !t.excl);
  const total = card.reduce((s, t) => s + (t.amount || 0), 0);
  const pays = card.filter(t => !t.cancel).length, cancels = card.length - pays;
  const by = {};
  card.forEach(t => { const o = by[t.card] || (by[t.card] = { sum: 0, cnt: 0 }); o.sum += t.amount || 0; if (!t.cancel) o.cnt++; });
  const cards = Object.entries(by).sort((a, b) => b[1].sum - a[1].sum).map(([name, o]) => ({ name, sum: o.sum, cnt: o.cnt }));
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
  // 카드별 칸(위젯): 이번 달 쓴 순서대로 최대 4장
  cards.slice(0, 4).forEach((c, i) => { w[`card${i + 1}_name`] = c.name; w[`card${i + 1}_sum`] = won(c.sum); w[`card${i + 1}_count`] = `${c.cnt}건`; });
  for (let i = cards.length; i < 4; i++) { w[`card${i + 1}_name`] = ''; w[`card${i + 1}_sum`] = ''; w[`card${i + 1}_count`] = ''; }
  const key = await ensureWidgetKey(db, uid);
  await db.doc(`widget/${key}`).set(w);
}
module.exports = { processInboxDoc, rebuildWidget, parseTossNoti, parseWalletNoti, parseRedotNoti, parseBankNoti, splitLoc, kstDate, findSameTx };
