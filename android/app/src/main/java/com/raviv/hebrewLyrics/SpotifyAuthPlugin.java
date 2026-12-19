package com.raviv.hebrewLyrics;

import android.content.Intent;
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
import com.spotify.sdk.android.auth.PKCEInformationFactory;
import java.util.List;

/**
 * Spotify login through Spotify's Android auth library (5.x). When the Spotify app is installed and signed in,
 * it only asks "Allow?" (no password). Otherwise the library opens Spotify's login page in a browser tab.
 * The library does the PKCE code exchange itself and returns the tokens.
 * JS: Capacitor.Plugins.SpotifyAuth.login({ clientId, redirectUri, scopes: [...] })
 *     → { accessToken, expiresIn, refreshToken }   (rejects with code "CANCELLED" or "ERROR")
 */
@CapacitorPlugin(name = "SpotifyAuth")
public class SpotifyAuthPlugin extends Plugin {

    @PluginMethod
    public void login(PluginCall call) {
        String clientId = call.getString("clientId");
        String redirectUri = call.getString("redirectUri");
        if (clientId == null || redirectUri == null) { call.reject("clientId and redirectUri are needed", "ERROR"); return; }
        try {
            JSArray arr = call.getArray("scopes", new JSArray());
            List<String> list = arr.toList();
            AuthorizationRequest request = new AuthorizationRequest.Builder(clientId, AuthorizationResponse.Type.CODE, redirectUri)
                .setScopes(list.toArray(new String[0]))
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
            call.reject(r.getError() != null ? r.getError() : "Spotify login failed", "ERROR");
        } else {
            call.reject("Spotify login failed (" + type + ")", "ERROR");
        }
    }
}
