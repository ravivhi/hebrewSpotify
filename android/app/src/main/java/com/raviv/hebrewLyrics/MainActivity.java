package com.raviv.hebrewLyrics;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SpotifyAuthPlugin.class);   // must come before super.onCreate
        super.onCreate(savedInstanceState);
        // The phone's Back button: Capacitor's BridgeActivity does not handle it, so it used to close the app.
        // Settings, Find a song and Add to a playlist push a history entry in the page (app.js pushOverlay):
        // when the page can go back, Back closes that screen; on the player, Back works as usual.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web != null && web.canGoBack()) { web.goBack(); return; }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
