package com.lecteurmanga.app;

import android.accounts.Account;
import android.accounts.AccountManager;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * Connexion au compte Google pour la synchronisation de la lecture.
 * Seul accès demandé : l'espace Google Drive réservé à cette app (drive.appdata), jamais les autres fichiers.
 * Google Play délivre et renouvelle les jetons d'accès ; l'app ne voit pas le mot de passe.
 */
@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {

    private static final String TAG = "LecteurGoogle";
    private static final String GOOGLE = "com.google";
    private static final String SCOPE = "https://www.googleapis.com/auth/drive.appdata";

    private ActivityResultLauncher<IntentSenderRequest> consentLauncher;
    private PluginCall consentCall;
    private String consentAccount;

    @Override
    public void load() {
        consentLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            this::onConsent
        );
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("google-auth", Context.MODE_PRIVATE);
    }

    /** Choix du compte, puis autorisation (écran Google la première fois). */
    @PluginMethod
    public void signIn(PluginCall call) {
        Intent i = AccountManager.newChooseAccountIntent(null, null, new String[] { GOOGLE }, null, null, null, null);
        startActivityForResult(call, i, "onAccount");
    }

    @ActivityCallback
    private void onAccount(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String name = result.getResultCode() == Activity.RESULT_OK && result.getData() != null
            ? result.getData().getStringExtra(AccountManager.KEY_ACCOUNT_NAME)
            : null;
        if (name == null) {
            call.reject("Connexion annulée", "CANCELLED");
            return;
        }
        authorize(call, name, true);
    }

    /** Jeton d'accès sans rien afficher (compte déjà connecté). */
    @PluginMethod
    public void token(PluginCall call) {
        String name = prefs().getString("account", null);
        if (name == null) call.reject("Aucun compte connecté", "NEEDS_LOGIN");
        else authorize(call, name, false);
    }

    private void authorize(PluginCall call, String name, boolean interactive) {
        AuthorizationRequest req = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(SCOPE)))
            .setAccount(new Account(name, GOOGLE))
            .build();
        Identity.getAuthorizationClient(getActivity())
            .authorize(req)
            .addOnSuccessListener((r) -> {
                if (!r.hasResolution()) {
                    finish(call, name, r);
                } else if (!interactive || r.getPendingIntent() == null) {
                    call.reject("Autorisation requise", "NEEDS_LOGIN");
                } else {
                    consentCall = call;
                    consentAccount = name;
                    consentLauncher.launch(new IntentSenderRequest.Builder(r.getPendingIntent().getIntentSender()).build());
                }
            })
            .addOnFailureListener((e) -> fail(call, e));
    }

    private void onConsent(ActivityResult result) {
        PluginCall call = consentCall;
        consentCall = null;
        if (call == null) return;
        // Une erreur de configuration revient aussi avec « annulé » : on lit d'abord la réponse de Google.
        if (result.getData() == null) {
            call.reject("Connexion annulée", "CANCELLED");
            return;
        }
        try {
            finish(call, consentAccount, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(result.getData()));
        } catch (ApiException e) {
            fail(call, e);
        }
    }

    private void finish(PluginCall call, String name, AuthorizationResult r) {
        if (r.getAccessToken() == null || !r.getGrantedScopes().contains(SCOPE)) {
            call.reject("Autorisation requise", "NEEDS_LOGIN");
            return;
        }
        prefs().edit().putString("account", name).apply();
        JSObject o = new JSObject();
        o.put("token", r.getAccessToken());
        o.put("email", name);
        call.resolve(o);
    }

    private void fail(PluginCall call, Exception e) {
        Log.w(TAG, "authorize", e);
        String msg = String.valueOf(e.getMessage());
        int status = e instanceof ApiException ? ((ApiException) e).getStatusCode() : -1;
        String code = "ERROR";
        if (status == CommonStatusCodes.DEVELOPER_ERROR || msg.contains("28444")) code = "NOT_CONFIGURED";
        else if (status == CommonStatusCodes.CANCELED) code = "CANCELLED";
        else if (status == CommonStatusCodes.NETWORK_ERROR) code = "NETWORK";
        else if (status == CommonStatusCodes.SIGN_IN_REQUIRED || status == CommonStatusCodes.RESOLUTION_REQUIRED) code = "NEEDS_LOGIN";
        call.reject(msg, code);
    }

    /** Oublie un jeton refusé par Google, pour en obtenir un neuf à la prochaine demande. */
    @PluginMethod
    public void clearToken(PluginCall call) {
        String token = call.getString("token");
        if (token == null) {
            call.resolve();
            return;
        }
        Identity.getAuthorizationClient(getActivity())
            .clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnCompleteListener((t) -> call.resolve());
    }

    /** Déconnecte cet appareil seulement (les autres appareils restent connectés). */
    @PluginMethod
    public void signOut(PluginCall call) {
        prefs().edit().remove("account").apply();
        call.resolve();
    }
}
