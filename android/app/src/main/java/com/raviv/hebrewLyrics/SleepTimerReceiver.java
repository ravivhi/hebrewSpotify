package com.raviv.hebrewLyrics;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.SystemClock;
import android.view.KeyEvent;

/**
 * The sleep timer's end (alarm set by SpotifyAuthPlugin.sleepTimer). Android may have frozen or closed the page by then,
 * so this sends the phone's own "pause" media key, like a headset button: it needs no login and no connection.
 * The key only pauses, it never starts music.
 */
public class SleepTimerReceiver extends BroadcastReceiver {
    static final String EXTRA_AT = "at";
    private static final long TOO_LATE_MS = 60 * 60 * 1000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        long at = intent.getLongExtra(EXTRA_AT, 0);
        if (System.currentTimeMillis() - at > TOO_LATE_MS) return;   // don't stop music that was started much later
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        long now = SystemClock.uptimeMillis();
        audio.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
        audio.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
    }
}
