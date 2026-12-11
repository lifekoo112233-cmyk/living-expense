// GitHub Actions가 몇 분마다 실행: 쌓인 알림 정리 + 위젯 요약 갱신
// 필요한 비밀값: FIREBASE_SA (Firebase 서비스 계정 키 JSON 전체)
// 공개 저장소라 실행 기록(로그)이 남에게 보일 수 있음 → 금액·가맹점 같은 내용은 절대 출력하지 않고 건수만 출력
const admin = require('firebase-admin');
const { processInboxDoc, rebuildWidget, kstDate } = require('./core');

const sa = process.env.FIREBASE_SA;
if (!sa) { console.error('FIREBASE_SA 비밀값이 없어요'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
const db = admin.firestore();

// 이번 달 카드/입출금 기록 건수 → 바뀐 게 없으면 위젯 다시 계산 안 함(읽기 횟수 절약). 금액만 고친 경우 대비로 1시간마다는 새로 계산
// (건수 세기는 추가 색인이 필요 없음)
async function monthSig(uid) {
  const k = kstDate(Date.now()).slice(0, 7);
  let [y, m] = k.split('-').map(Number); m++; if (m > 12) { m = 1; y++; }
  const from = k + '-01', to = `${y}-${String(m).padStart(2, '0')}-01`;
  const agg = async c => {
    const r = await db.collection(`users/${uid}/${c}`).where('date', '>=', from).where('date', '<', to)
      .count().get();
    return String(r.data().count);
  };
  const [a, b] = await Promise.all([agg('cardtx'), agg('banklog')]);
  return `v2|${k}|${a}|${b}`;   // v2: 위젯 칸 형식이 바뀌면 숫자를 올려서 바로 새로 계산
}

(async () => {
  // 자동기록 설정(settings/autolog)이 있는 사용자만 처리
  const sets = (await db.collectionGroup('settings').get()).docs.filter(d => d.id === 'autolog' && d.ref.parent.parent && d.ref.parent.parent.parent.id === 'users');
  console.log(`프로젝트 ${JSON.parse(sa).project_id} · 자동기록 사용자 ${sets.length}명`);
  if (JSON.parse(sa).project_id !== 'living-expense') console.error('⚠ 생활비 앱(living-expense) 프로젝트의 키가 아니에요');
  for (const cfgSnap of sets) {
    const u = cfgSnap.ref.parent.parent;
    const cfg = cfgSnap.data();
    const count = {};
    const inbox = await u.collection('inbox').get();
    const docs = inbox.docs.sort((a, b) => a.createTime.toMillis() - b.createTime.toMillis());
    for (const d of docs) {
      try {
        const r = await processInboxDoc(db, u.id, d, cfg); count[r] = (count[r] || 0) + 1;
        // 진단: 모르는 알림의 기호 글자 코드만 출력(내용은 출력 안 함)
        if (r === 'unknown') { const f = d.data(); const sym = [...new Set([...(f.title || '') + (f.text || '')].filter(ch => !/[\p{L}\p{N}]/u.test(ch)))].map(ch => 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')); console.log('모르는 알림 기호:', sym.join(' ')); }
      }
      catch (e) { count.error = (count.error || 0) + 1; console.error('알림 처리 오류:', e.message); }
    }
    const sig = (await monthSig(u.id)) + '|' + (cfg.widgetDirty || 0);   // 앱에서 '미분류' 지정/해제하면 바로 다시 계산
    const wk = cfg.widgetKey;
    const old = wk ? await db.doc(`widget/${wk}`).get() : null;
    let rebuilt = false;
    if (!old || !old.exists || old.data().sig !== sig || Date.now() - (old.data().ts || 0) > 60 * 60 * 1000) {
      await rebuildWidget(db, u.id);
      const key = (await u.collection('settings').doc('autolog').get()).data().widgetKey;
      await db.doc(`widget/${key}`).set({ sig, ts: Date.now() }, { merge: true });
      rebuilt = true;
    }
    console.log(`사용자 ${u.id.slice(0, 4)}… 알림 ${docs.length}건 처리`, JSON.stringify(count), rebuilt ? '· 위젯 갱신' : '· 위젯 그대로');
  }
})().catch(e => { console.error('실패:', e.message); process.exit(1); });
