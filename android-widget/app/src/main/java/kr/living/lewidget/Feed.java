package kr.living.lewidget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** 위젯 데이터: GitHub 자동 정리가 저장한 widget/{코드} 를 읽어 와서 위젯 화면을 만든다. */
public final class Feed {
    static final String SITE = "https://lifekoo112233-cmyk.github.io/living-expense/";
    private static final String DOC =
            "https://firestore.googleapis.com/v1/projects/living-expense/databases/(default)/documents/widget/";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("lew", Context.MODE_PRIVATE);
    }

    static String key(Context c) {
        return prefs(c).getString("key", "");
    }

    /** 코드만 넣어도, 위젯 주소 전체를 넣어도 됨 → 마지막 부분(코드)만 저장 */
    static void setKey(Context c, String k) {
        k = k == null ? "" : k.trim();
        int i = k.lastIndexOf('/');
        if (i >= 0) k = k.substring(i + 1);
        int q = k.indexOf('?');
        if (q >= 0) k = k.substring(0, q);
        prefs(c).edit().putString("key", k).remove("json").remove("at").apply();
    }

    static String cached(Context c) {
        return prefs(c).getString("json", null);
    }

    static long lastAt(Context c) {
        return prefs(c).getLong("at", 0);
    }

    static String read(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) out.write(b, 0, n);
        in.close();
        return out.toString("UTF-8");
    }

    /** 서버에서 새로 받아 저장. 성공하면 null, 실패하면 이유. (네트워크 → 백그라운드에서 호출) */
    static String fetch(Context c) {
        String k = key(c);
        if (k.isEmpty()) return "아직 연결 코드가 없어요";
        try {
            HttpURLConnection h = (HttpURLConnection) new URL(DOC + k).openConnection();
            h.setConnectTimeout(10000);
            h.setReadTimeout(10000);
            int code = h.getResponseCode();
            if (code == 404) return "코드를 찾을 수 없어요. 생활비 앱 ⚡ 설정의 📱 위젯에서 코드를 다시 확인해 주세요";
            if (code == 403) return "읽기 권한이 없어요. Firestore 보안 규칙에 위젯 부분을 넣었는지 확인해 주세요";
            if (code != 200) return "서버 응답 오류 (" + code + ")";
            JSONObject o = new JSONObject(read(h.getInputStream())).getJSONObject("fields");
            // { 이름: 글자 } 형태로 바꿔서 저장
            JSONObject flat = new JSONObject();
            java.util.Iterator<String> it = o.keys();
            while (it.hasNext()) {
                String n = it.next();
                flat.put(n, o.getJSONObject(n).optString("stringValue", ""));
            }
            prefs(c).edit().putString("json", flat.toString()).putLong("at", System.currentTimeMillis()).apply();
            return null;
        } catch (Exception e) {
            return "인터넷 연결을 확인해 주세요";
        }
    }

    static JSONObject data(Context c) {
        try {
            String s = cached(c);
            return s == null ? null : new JSONObject(s);
        } catch (Exception e) {
            return null;
        }
    }

    static void updateAll(Context c) {
        updateBig(c);
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, WidgetProvider.class));
        if (ids.length == 0) return;
        RemoteViews v;
        try {
            v = build(c);
        } catch (Exception e) {
            v = new RemoteViews(c.getPackageName(), R.layout.widget);
            msg(v, "위젯 오류: " + e.getClass().getSimpleName() + " " + e.getMessage());
        }
        for (int id : ids) m.updateAppWidget(id, v);
    }

    private static void msg(RemoteViews v, String s) {
        v.setViewVisibility(R.id.tiles, View.GONE);
        v.setViewVisibility(R.id.msg, View.VISIBLE);
        v.setTextViewText(R.id.msg, s);
    }

    static RemoteViews build(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        // 위젯 누르면 생활비 앱, ↻ 누르면 새로고침
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(SITE));
        v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(c, 1, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent rf = new Intent(c, WidgetProvider.class).setAction(WidgetProvider.REFRESH);
        v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(c, 2, rf,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        if (key(c).isEmpty()) {
            Intent app = new Intent(c, MainActivity.class);
            v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(c, 3, app,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            msg(v, "눌러서 생활비 앱과 연결해 주세요");
            return v;
        }
        JSONObject d = data(c);
        if (d == null) {
            msg(v, "불러오는 중… 잠시 뒤 자동으로 나와요");
            return v;
        }
        v.setViewVisibility(R.id.msg, View.GONE);
        v.setViewVisibility(R.id.tiles, View.VISIBLE);
        // 갱신 시각은 ↻ 아래에 시:분만
        String up = d.optString("updated");
        v.setTextViewText(R.id.updated, up.contains(" ") ? up.substring(up.indexOf(' ') + 1) : up);

        // 카드: 이번 달 쓴 카드별로 칸 나누기 (많이 쓴 순서로 최대 2장)
        String month = d.optString("month");
        int[][] cs = {{R.id.c1, R.id.c1_title, R.id.c1_main, R.id.c1_sub}, {R.id.c2, R.id.c2_title, R.id.c2_main, R.id.c2_sub}};
        int shown = 0;
        for (int i = 0; i < 2; i++) {
            String nm = d.optString("card" + (i + 1) + "_name");
            if (nm.isEmpty()) { v.setViewVisibility(cs[i][0], View.GONE); continue; }
            v.setViewVisibility(cs[i][0], View.VISIBLE);
            v.setTextViewText(cs[i][1], "💳 " + nm);
            v.setTextViewText(cs[i][2], d.optString("card" + (i + 1) + "_sum"));
            v.setTextViewText(cs[i][3], d.optString("card" + (i + 1) + "_count"));
            shown++;
        }
        if (shown == 0) {   // 이번 달 카드결제가 아직 없을 때
            v.setViewVisibility(R.id.c1, View.VISIBLE);
            v.setTextViewText(R.id.c1_title, "💳 " + month + " 카드");
            v.setTextViewText(R.id.c1_main, d.optString("card_total", "₩0"));
            v.setTextViewText(R.id.c1_sub, "0건");
        }

        v.setTextViewText(R.id.kb_title, "🏦 국민 출금");
        v.setTextViewText(R.id.kb_main, d.optString("kb_out"));
        v.setTextViewText(R.id.kb_sub, "입금 " + d.optString("kb_in"));

        v.setTextViewText(R.id.nh_title, "🏦 농협 출금");
        v.setTextViewText(R.id.nh_main, d.optString("nh_out"));
        v.setTextViewText(R.id.nh_sub, "입금 " + d.optString("nh_in"));
        return v;
    }

    // ── 2칸 요약 위젯 ──
    static void updateBig(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, WidgetBigProvider.class));
        if (ids.length == 0) return;
        RemoteViews v;
        try {
            v = buildBig(c);
        } catch (Exception e) {
            v = new RemoteViews(c.getPackageName(), R.layout.widget_big);
            bigMsg(v, "위젯 오류: " + e.getClass().getSimpleName() + " " + e.getMessage());
        }
        for (int id : ids) m.updateAppWidget(id, v);
    }

    private static void bigMsg(RemoteViews v, String s) {
        v.setViewVisibility(R.id.b_body, View.GONE);
        v.setViewVisibility(R.id.b_refresh, View.GONE);
        v.setViewVisibility(R.id.b_msg, View.VISIBLE);
        v.setTextViewText(R.id.b_msg, s);
    }

    static RemoteViews buildBig(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_big);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(SITE));
        v.setOnClickPendingIntent(R.id.b_root, PendingIntent.getActivity(c, 11, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent rf = new Intent(c, WidgetProvider.class).setAction(WidgetProvider.REFRESH);
        v.setOnClickPendingIntent(R.id.b_refresh, PendingIntent.getBroadcast(c, 12, rf,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        if (key(c).isEmpty()) {
            Intent app = new Intent(c, MainActivity.class);
            v.setOnClickPendingIntent(R.id.b_root, PendingIntent.getActivity(c, 13, app,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            bigMsg(v, "눌러서 생활비 앱과 연결해 주세요");
            return v;
        }
        JSONObject d = data(c);
        if (d == null) {
            bigMsg(v, "불러오는 중… 잠시 뒤 자동으로 나와요");
            return v;
        }
        v.setViewVisibility(R.id.b_msg, View.GONE);
        v.setViewVisibility(R.id.b_body, View.VISIBLE);
        v.setViewVisibility(R.id.b_refresh, View.VISIBLE);
        String up = d.optString("updated");
        v.setTextViewText(R.id.b_refresh, "↻ " + (up.contains(" ") ? up.substring(up.indexOf(' ') + 1) : up));

        // 카드결제: 합계 + 카드별(많이 쓴 순서로 최대 3장) + 건수
        String title = d.optString("card_title");
        v.setTextViewText(R.id.b_card_t, title.isEmpty() ? "💳 " + d.optString("month") + " 카드결제" : title);
        v.setTextViewText(R.id.b_card_total, d.optString("card_total", "₩0"));
        int[][] rows = {{R.id.b_r1, R.id.b_r1_n, R.id.b_r1_v}, {R.id.b_r2, R.id.b_r2_n, R.id.b_r2_v}, {R.id.b_r3, R.id.b_r3_n, R.id.b_r3_v}};
        for (int i = 0; i < 3; i++) {
            String nm = d.optString("card" + (i + 1) + "_name");
            if (nm.isEmpty()) { v.setViewVisibility(rows[i][0], View.GONE); continue; }
            v.setViewVisibility(rows[i][0], View.VISIBLE);
            v.setTextViewText(rows[i][1], nm);
            v.setTextViewText(rows[i][2], d.optString("card" + (i + 1) + "_sum"));
        }
        v.setTextViewText(R.id.b_card_cnt, d.optString("card_count", "0건"));

        v.setTextViewText(R.id.b_kb_t, "🏦 국민은행");
        v.setTextViewText(R.id.b_kb_out, "출금 " + d.optString("kb_out"));
        v.setTextViewText(R.id.b_kb_in, "입금 " + d.optString("kb_in"));
        v.setTextViewText(R.id.b_kb_cnt, d.optString("kb_count"));

        v.setTextViewText(R.id.b_nh_t, "🏦 농협은행");
        v.setTextViewText(R.id.b_nh_out, "출금 " + d.optString("nh_out"));
        v.setTextViewText(R.id.b_nh_in, "입금 " + d.optString("nh_in"));
        v.setTextViewText(R.id.b_nh_cnt, d.optString("nh_count"));
        return v;
    }

    private Feed() {
    }
}
