// GitHub Actions가 몇 분마다 실행: 쌓인 알림 정리 + 위젯 요약 갱신
// 필요한 비밀값: FIREBASE_SA (Firebase 서비스 계정 키 JSON 전체)
// 공개 저장소라 실행 기록(로그)이 남에게 보일 수 있음 → 금액·가맹점 같은 내용은 절대 출력하지 않고 건수만 출력
const admin = require('firebase-admin');
const { AggregateField } = require('firebase-admin/firestore');
const { processInboxDoc, rebuildWidget, kstDate } = require('./core');

const sa = process.env.FIREBASE_SA;
if (!sa) { console.error('FIREBASE_SA 비밀값이 없어요'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
const db = admin.firestore();

// 이번 달 카드/입출금 기록의 건수·합계 → 바뀐 게 없으면 위젯 다시 계산 안 함(읽기 횟수 절약)
async function monthSig(uid) {
  const k = kstDate(Date.now()).slice(0, 7);
  let [y, m] = k.split('-').map(Number); m++; if (m > 12) { m = 1; y++; }
  const from = k + '-01', to = `${y}-${String(m).padStart(2, '0')}-01`;
  const agg = async c => {
    const r = await db.collection(`users/${uid}/${c}`).where('date', '>=', from).where('date', '<', to)
      .aggregate({ n: AggregateField.count(), s: AggregateField.sum('amount') }).get();
    const d = r.data(); return `${d.n}:${d.s}`;
  };
  const [a, b] = await Promise.all([agg('cardtx'), agg('banklog')]);
  return `${k}|${a}|${b}`;
}

(async () => {
  // 자동기록 설정(settings/autolog)이 있는 사용자만 처리
  const sets = (await db.collectionGroup('settings').get()).docs.filter(d => d.id === 'autolog' && d.ref.parent.parent && d.ref.parent.parent.parent.id === 'users');
  console.log(`프로젝트 ${JSON.parse(sa).project_id} · 자동기록 사용자 ${sets.length}명`);
  if (!sets.length) {   // 진단용: 개수만 출력
    const all = await db.collectionGroup('settings').get();
    const us = await db.collection('users').listDocuments();
    const cols = await db.listCollections();
    console.log(`진단: settings 문서 ${all.size}개, users 아래 ${us.length}개, 최상위 컬렉션 ${cols.map(c => c.id).join(',')}`);
  }
  for (const cfgSnap of sets) {
    const u = cfgSnap.ref.parent.parent;
    const cfg = cfgSnap.data();
    const count = {};
    const inbox = await u.collection('inbox').get();
    const docs = inbox.docs.sort((a, b) => a.createTime.toMillis() - b.createTime.toMillis());
    for (const d of docs) {
      try { const r = await processInboxDoc(db, u.id, d, cfg); count[r] = (count[r] || 0) + 1; }
      catch (e) { count.error = (count.error || 0) + 1; console.error('알림 처리 오류:', e.message); }
    }
    const sig = await monthSig(u.id);
    const wk = cfg.widgetKey;
    const old = wk ? await db.doc(`widget/${wk}`).get() : null;
    let rebuilt = false;
    if (!old || !old.exists || old.data().sig !== sig) {
      await rebuildWidget(db, u.id);
      const key = (await u.collection('settings').doc('autolog').get()).data().widgetKey;
      await db.doc(`widget/${key}`).set({ sig }, { merge: true });
      rebuilt = true;
    }
    console.log(`사용자 ${u.id.slice(0, 4)}… 알림 ${docs.length}건 처리`, JSON.stringify(count), rebuilt ? '· 위젯 갱신' : '· 위젯 그대로');
  }
})().catch(e => { console.error('실패:', e.message); process.exit(1); });
