package kr.living.lewidget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;

/** 홈 화면 위젯. 30분마다 + ↻ 누를 때 새로 받아서 그린다. */
public class WidgetProvider extends AppWidgetProvider {
    static final String REFRESH = "kr.living.lewidget.REFRESH";

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        Feed.updateAll(c);
        refreshAsync(c);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        super.onReceive(c, i);
        if (REFRESH.equals(i.getAction())) refreshAsync(c);
    }

    private void refreshAsync(Context c) {
        final PendingResult pr = goAsync();
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            try {
                Feed.fetch(app);
                Feed.updateAll(app);
            } finally {
                pr.finish();
            }
        }).start();
    }
}
