package com.lecteurmanga.app;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Mise à jour de l'application, sans permission d'installation :
 * le gestionnaire de téléchargements d'Android récupère le nouvel APK (notification « Lecteur Manga »),
 * puis c'est l'utilisateur qui l'ouvre et confirme l'installation avec l'installateur d'Android.
 * L'app n'installe jamais rien elle-même et ne télécharge que ses propres versions publiées.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private static final String TAG = "LecteurUpdater";
    /** Seules les versions publiées de l'app peuvent être téléchargées. */
    private static final String ALLOWED_PREFIX = "https://github.com/stanix971-sudo/lecteur-manga/releases/download/";
    private static final String PREFS = "updater";

    private DownloadManager dm() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    /** État du téléchargement de cette version : none, running, ready ou failed. */
    private String state(long id) {
        if (id <= 0) return "none";
        try (Cursor c = dm().query(new DownloadManager.Query().setFilterById(id))) {
            if (c == null || !c.moveToFirst()) return "none";
            int st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (st == DownloadManager.STATUS_SUCCESSFUL) return "ready";
            if (st == DownloadManager.STATUS_FAILED) return "failed";
            return "running";
        } catch (Throwable e) {
            return "none";
        }
    }

    private long idFor(int build) {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("id-" + build, -1);
    }

    @PluginMethod
    public void status(PluginCall call) {
        int build = call.getInt("build", 0);
        JSObject r = new JSObject();
        String st = state(idFor(build));
        r.put("state", st);
        r.put("ready", "ready".equals(st));
        call.resolve(r);
    }

    /** Lance le téléchargement par Android (ou réutilise celui déjà en cours / terminé). */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        int build = call.getInt("build", 0);
        if (url == null || build <= 0 || !url.startsWith(ALLOWED_PREFIX) || !url.endsWith(".apk")) {
            call.reject("Adresse de mise à jour refusée");
            return;
        }
        try {
            long id = idFor(build);
            String st = state(id);
            if (!"running".equals(st) && !"ready".equals(st)) {
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                    .setTitle("Lecteur Manga")
                    .setDescription("Mise à jour 1.0." + build)
                    .setMimeType("application/vnd.android.package-archive")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    ;
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "Lecteur-Manga-1.0." + build + ".apk");
                } else {
                    req.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, "Lecteur-Manga-1.0." + build + ".apk");
                }
                id = dm().enqueue(req);
                getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong("id-" + build, id).apply();
                st = "running";
            }
            JSObject r = new JSObject();
            r.put("state", st);
            r.put("ready", "ready".equals(st));
            call.resolve(r);
        } catch (Throwable e) {
            Log.w(TAG, "download", e);
            call.reject("Téléchargement de la mise à jour impossible (" + e.getMessage() + ")");
        }
    }

    /** Ouvre la liste des téléchargements d'Android : il suffit de toucher « Lecteur-Manga-….apk ». */
    @PluginMethod
    public void openDownloads(PluginCall call) {
        try {
            Intent i = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Throwable e) {
            call.reject("Impossible d'ouvrir les téléchargements");
        }
    }
}
