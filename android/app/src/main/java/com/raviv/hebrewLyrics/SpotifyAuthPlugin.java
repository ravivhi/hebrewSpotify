package com.raviv.hebrewLyrics;

import android.content.Intent;
import android.net.Uri;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.spotify.sdk.android.auth.AuthorizationClient;
import com.spotify.sdk.android.auth.AuthorizationRequest;
import com.spotify.sdk.android.auth.AuthorizationResponse;
import com.spotify.sdk.android.auth.PKCEInformation;
import com.spotify.sdk.android.auth.PKCEInformationFactory;
import com.spotify.sdk.android.auth.TokenExchangeRequest;
import com.spotify.sdk.android.auth.TokenExchangeResponse;
import java.util.List;

/**
 * Spotify login through Spotify's Android auth library (5.x). When the Spotify app is installed and signed in,
 * it only asks "Allow?" (no password). Otherwise the library opens Spotify's login page in a browser tab.
 * The library does the PKCE code exchange itself and returns the tokens.
 * If the Spotify app answers with an error (seen: AUTHENTICATION_SERVICE_UNAVAILABLE), the library does not fall
 * back by itself, so we open Spotify's web login in the browser, come back on hebrewlyrics://web-callback
 * (MainActivity intent filter, also a Redirect URI in the Spotify app) and exchange the code here.
 * JS: Capacitor.Plugins.SpotifyAuth.login({ clientId, redirectUri, scopes: [...] })
 *     → { accessToken, expiresIn, refreshToken }   (rejects with code "CANCELLED" or "ERROR")
 * JS: Capacitor.Plugins.SpotifyAuth.keepAwake({ on })   keeps the screen on while a song plays (FLAG_KEEP_SCREEN_ON)
 */
@CapacitorPlugin(name = "SpotifyAuth")
public class SpotifyAuthPlugin extends Plugin {

    static final String WEB_REDIRECT = "hebrewlyrics://web-callback";

    private String clientId;
    private String[] scopes = new String[0];
    private PluginCall browserCall;      // waiting for the browser login to come back
    private String browserVerifier;

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void login(PluginCall call) {
        String clientId = call.getString("clientId");
        String redirectUri = call.getString("redirectUri");
        if (clientId == null || redirectUri == null) { call.reject("clientId and redirectUri are needed", "ERROR"); return; }
        if (browserCall != null) { browserCall.reject("Login cancelled", "CANCELLED"); browserCall = null; }
        try {
            JSArray arr = call.getArray("scopes", new JSArray());
            List<String> list = arr.toList();
            this.clientId = clientId;
            this.scopes = list.toArray(new String[0]);
            AuthorizationRequest request = new AuthorizationRequest.Builder(clientId, AuthorizationResponse.Type.CODE, redirectUri)
                .setScopes(this.scopes)
                .setPkceInformation(PKCEInformationFactory.create())
                .build();
            Intent intent = AuthorizationClient.createLoginActivityIntent(getActivity(), request);
            startActivityForResult(call, intent, "onLoginResult");
        } catch (Exception e) {
            call.reject("Could not start the Spotify login: " + e.getMessage(), "ERROR", e);
        }
    }

    @ActivityCallback
    private void onLoginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        AuthorizationResponse r = AuthorizationClient.getResponse(result.getResultCode(), result.getData());
        AuthorizationResponse.Type type = r.getType();
        if (r.getAccessToken() != null && !r.getAccessToken().isEmpty()) {
            JSObject out = new JSObject();
            out.put("accessToken", r.getAccessToken());
            out.put("expiresIn", r.getExpiresIn());
            out.put("refreshToken", r.getRefreshToken());
            call.resolve(out);
        } else if (type == AuthorizationResponse.Type.CANCELLED || type == AuthorizationResponse.Type.EMPTY) {
            call.reject("Login cancelled", "CANCELLED");
        } else if (type == AuthorizationResponse.Type.ERROR) {
            // The Spotify app could not log us in: try Spotify's web login in the browser instead.
            String err = r.getError() != null ? r.getError() : "Spotify login failed";
            if (!startBrowserLogin(call)) call.reject(err, "ERROR");
        } else {
            call.reject("Spotify login failed (" + type + ")", "ERROR");
        }
    }

    private boolean startBrowserLogin(PluginCall call) {
        try {
            PKCEInformation pkce = PKCEInformationFactory.create();
            Uri uri = Uri.parse("https://accounts.spotify.com/authorize").buildUpon()
                .appendQueryParameter("client_id", clientId)
                .appendQueryParameter("response_type", "code")
                .appendQueryParameter("redirect_uri", WEB_REDIRECT)
                .appendQueryParameter("code_challenge_method", "S256")
                .appendQueryParameter("code_challenge", pkce.getChallenge())
                .appendQueryParameter("scope", String.join(" ", scopes))
                .build();
            browserVerifier = pkce.getVerifier();
            browserCall = call;
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
            return true;
        } catch (Exception e) {
            browserCall = null;
            return false;
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent != null ? intent.getData() : null;
        if (data == null || !WEB_REDIRECT.equals(data.getScheme() + "://" + data.getHost())) return;
        final PluginCall call = browserCall;
        browserCall = null;
        if (call == null) return;
        String error = data.getQueryParameter("error");
        final String code = data.getQueryParameter("code");
        if (error != null || code == null) {
            if ("access_denied".equals(error)) call.reject("Login cancelled", "CANCELLED");
            else call.reject(error != null ? error : "Spotify login failed", "ERROR");
            return;
        }
        final String verifier = browserVerifier;
        new Thread(() -> {
            try {
                TokenExchangeResponse t = new TokenExchangeRequest.Builder()
                    .setClientId(clientId).setCode(code).setRedirectUri(WEB_REDIRECT).setCodeVerifier(verifier)
                    .build().execute();
                if (t.isSuccess() && t.getAccessToken() != null) {
                    JSObject out = new JSObject();
                    out.put("accessToken", t.getAccessToken());
                    out.put("expiresIn", t.getExpiresIn());
                    out.put("refreshToken", t.getRefreshToken());
                    call.resolve(out);
                } else {
                    call.reject(t.getError() != null ? t.getError() : "Spotify login failed", "ERROR");
                }
            } catch (Exception e) {
                call.reject("Spotify login failed: " + e.getMessage(), "ERROR", e);
            }
        }).start();
    }
}
