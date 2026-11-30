package kr.living.lewidget;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** 위젯 앱 화면: 계정 연결(코드), 새로고침, 업데이트 확인 */
public class MainActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private TextView status;
    private EditText code;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        buildUi();
        handleLink(getIntent());
        refreshStatus();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handleLink(i);
    }

    /** 생활비 앱의 "위젯 앱에 바로 연결" 버튼으로 열린 경우: lewidget://connect?k=코드 */
    private void handleLink(Intent i) {
        Uri d = i == null ? null : i.getData();
        if (d == null || !"lewidget".equals(d.getScheme())) return;
        String k = d.getQueryParameter("k");
        if (k != null && k.trim().length() >= 10) connect(k.trim());
    }

    private void connect(String k) {
        Feed.setKey(this, k);
        code.setText(Feed.key(this));
        status.setText("연결하는 중…");
        refresh(true);
    }

    private void refresh(boolean connecting) {
        new Thread(() -> {
            String err = Feed.fetch(this);
            Feed.updateAll(this);
            ui.post(() -> {
                refreshStatus();
                if (err != null) Toast.makeText(this, err, Toast.LENGTH_LONG).show();
                else Toast.makeText(this, connecting ? "연결됐어요" : "새로고침했어요", Toast.LENGTH_SHORT).show();
            });
        }).start();
    }

    private void refreshStatus() {
        String k = Feed.key(this);
        if (k.isEmpty()) {
            status.setText("아직 연결 안 됨\n생활비 앱 ⚡ 결제알림 자동기록 설정 → 📱 위젯에서 \"위젯 앱에 바로 연결\"을 눌러 주세요.");
            status.setTextColor(Color.parseColor("#B91C1C"));
            return;
        }
        long at = Feed.lastAt(this);
        String when = at == 0 ? "아직 못 받음" : new SimpleDateFormat("M/d HH:mm", Locale.KOREA).format(new Date(at));
        status.setText("✅ 연결됨\n마지막으로 받은 시각 " + when);
        status.setTextColor(Color.parseColor("#047857"));
    }

    private int versionCode() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    /** 사이트의 /widget/version.json 과 비교해서 새 버전이면 받기 */
    private void checkUpdate() {
        Toast.makeText(this, "확인하는 중…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            int latest = -1;
            String apk = "https://github.com/lifekoo112233-cmyk/living-expense/releases/latest/download/le-widget.apk";
            try {
                HttpURLConnection h = (HttpURLConnection) new URL(Feed.SITE + "widget/version.json?t=" + System.currentTimeMillis()).openConnection();
                h.setConnectTimeout(10000);
                h.setReadTimeout(10000);
                JSONObject o = new JSONObject(Feed.read(h.getInputStream()));
                latest = o.optInt("code", -1);
            } catch (Exception ignored) {
            }
            final int lt = latest;
            ui.post(() -> {
                if (lt < 0) {
                    Toast.makeText(this, "확인하지 못했어요. 인터넷을 확인해 주세요", Toast.LENGTH_LONG).show();
                } else if (lt > versionCode()) {
                    new AlertDialog.Builder(this)
                            .setTitle("새 버전이 있어요")
                            .setMessage("새 설치 파일을 받아 열면 지금 앱 위에 덮어써져요. 연결은 그대로예요.")
                            .setPositiveButton("받기", (d, w) -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(apk))))
                            .setNegativeButton("나중에", null)
                            .show();
                } else {
                    Toast.makeText(this, "최신 버전이에요", Toast.LENGTH_SHORT).show();
                }
            });
        }).start();
    }

    // ── 화면 구성 ──
    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private TextView text(String s, int sp, boolean bold, String color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(Color.parseColor(color));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private Button button(String s, Runnable r) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private void buildUi() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(22), dp(40), dp(22), dp(30));

        l.addView(text("💰 생활비 위젯", 24, true, "#0F172A"));
        status = text("", 15, true, "#047857");
        l.addView(status);

        l.addView(text("① 계정 연결", 17, true, "#0F172A"));
        l.addView(text("생활비 앱 ⚡ 결제알림 자동기록 설정 → 📱 위젯 → \"위젯 앱에 바로 연결\"을 누르면 자동으로 연결돼요. 안 되면 코드(또는 위젯 주소)를 복사해서 아래에 붙여넣으세요.", 14, false, "#475569"));
        code = new EditText(this);
        code.setHint("연결 코드 붙여넣기");
        code.setSingleLine(true);
        code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setText(Feed.key(this));
        l.addView(code);
        l.addView(button("연결하기", () -> {
            String k = code.getText().toString().trim();
            if (k.length() < 10) {
                Toast.makeText(this, "코드를 확인해 주세요", Toast.LENGTH_SHORT).show();
                return;
            }
            connect(k);
        }));

        l.addView(text("② 홈 화면에 위젯 추가", 17, true, "#0F172A"));
        l.addView(text("홈 화면 빈 곳을 길게 누름 → 위젯 → \"생활비 위젯\"을 끌어다 놓으세요. 위젯을 누르면 생활비 앱이 열리고, ↻ 를 누르면 새로고침돼요.", 14, false, "#475569"));
        l.addView(button("지금 새로고침", () -> refresh(false)));
        l.addView(button("생활비 앱 열기", () -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Feed.SITE)))));

        l.addView(text("버전 " + versionName(), 13, false, "#94A3B8"));
        l.addView(button("업데이트 확인", this::checkUpdate));

        TextView foot = text("결제·입출금은 GitHub 자동 정리가 5~15분마다 정리하고, 위젯은 30분마다(또는 ↻) 새로 받아요.", 12, false, "#94A3B8");
        foot.setGravity(Gravity.START);
        l.addView(foot);

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(Color.WHITE);
        sv.addView(l);
        setContentView(sv);
    }
}
