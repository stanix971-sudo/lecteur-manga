package com.lecteurmanga.app;

import android.view.KeyEvent;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Plein écran immersif (masque barres système) et écran toujours allumé pendant la lecture. */
@CapacitorPlugin(name = "Immersive")
public class ImmersivePlugin extends Plugin {

    /** Pendant la lecture, les boutons de volume tournent les pages au lieu de régler le son. */
    private volatile boolean volumeKeys = false;

    /** Renvoie true si l'appui est utilisé pour tourner la page. */
    boolean onVolumeKey(KeyEvent event) {
        int code = event.getKeyCode();
        if (!volumeKeys || (code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN)) return false;
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            JSObject data = new JSObject();
            data.put("dir", code == KeyEvent.KEYCODE_VOLUME_DOWN ? "down" : "up");
            notifyListeners("volume", data);
        }
        return true;
    }

    @PluginMethod
    public void volumeKeys(PluginCall call) {
        volumeKeys = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    private WindowInsetsControllerCompat controller(Window w) {
        return WindowCompat.getInsetsController(w, w.getDecorView());
    }

    @PluginMethod
    public void enter(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Window w = getActivity().getWindow();
            WindowInsetsControllerCompat c = controller(w);
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsetsCompat.Type.systemBars());
            call.resolve();
        });
    }

    @PluginMethod
    public void exit(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            controller(getActivity().getWindow()).show(WindowInsetsCompat.Type.systemBars());
            call.resolve();
        });
    }

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(() -> {
            Window w = getActivity().getWindow();
            if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }
}
