package com.lecteurmanga.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Mise à jour de l'application : télécharge le nouvel APK en arrière-plan dans l'app,
 * puis ouvre l'installateur d'Android (un seul bouton à toucher).
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private static final String TAG = "LecteurUpdater";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean downloading = false;

    private File dir() {
        File d = new File(getContext().getCacheDir(), "updates");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private File apkFor(int build) {
        return new File(dir(), "lecteur-manga-" + build + ".apk");
    }

    private long currentBuild() {
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    /** Vérifie qu'un fichier est bien un APK de cette app, plus récent que la version installée. */
    private boolean valid(File f) {
        if (!f.exists() || f.length() < 100_000) return false;
        PackageInfo pi = getContext().getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
        if (pi == null || !getContext().getPackageName().equals(pi.packageName)) return false;
        long code = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        return code > currentBuild();
    }

    /** Une mise à jour déjà téléchargée ? */
    @PluginMethod
    public void status(PluginCall call) {
        int build = call.getInt("build", 0);
        JSObject r = new JSObject();
        r.put("ready", build > 0 && valid(apkFor(build)));
        r.put("downloading", downloading);
        r.put("canInstall", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    /** Télécharge l'APK (sans rien afficher). Les anciennes versions téléchargées sont effacées. */
    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final int build = call.getInt("build", 0);
        if (url == null || build <= 0) {
            call.reject("Adresse de mise à jour manquante");
            return;
        }
        worker.execute(() -> {
            File target = apkFor(build);
            if (valid(target)) {
                resolveReady(call, target);
                return;
            }
            downloading = true;
            File part = new File(dir(), "download.part");
            HttpURLConnection c = null;
            try {
                File[] old = dir().listFiles();
                if (old != null) for (File f : old) f.delete();
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(20000);
                c.setReadTimeout(60000);
                c.setRequestProperty("User-Agent", "LecteurManga-Updater");
                int code = c.getResponseCode();
                if (code >= 400) throw new Exception("HTTP " + code);
                long total = c.getContentLengthLong();
                long received = 0;
                long lastNotify = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        received += n;
                        long now = System.currentTimeMillis();
                        if (now - lastNotify > 500) {
                            lastNotify = now;
                            JSObject p = new JSObject();
                            p.put("received", received);
                            p.put("total", total);
                            notifyListeners("progress", p);
                        }
                    }
                }
                if (!part.renameTo(target)) throw new Exception("enregistrement impossible");
                if (!valid(target)) {
                    target.delete();
                    throw new Exception("fichier de mise à jour invalide");
                }
                resolveReady(call, target);
            } catch (Throwable e) {
                Log.w(TAG, "download", e);
                part.delete();
                call.reject("Téléchargement de la mise à jour impossible (" + e.getMessage() + ")");
            } finally {
                downloading = false;
                if (c != null) c.disconnect();
            }
        });
    }

    private void resolveReady(PluginCall call, File f) {
        JSObject r = new JSObject();
        r.put("ready", true);
        r.put("size", f.length());
        call.resolve(r);
    }

    /** Ouvre l'installateur d'Android sur l'APK téléchargé. */
    @PluginMethod
    public void install(PluginCall call) {
        int build = call.getInt("build", 0);
        File f = apkFor(build);
        if (!valid(f)) {
            call.reject("Mise à jour pas encore téléchargée");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                // Première fois : Android demande d'autoriser l'app à installer ses mises à jour.
                Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(s);
                JSObject r = new JSObject();
                r.put("needsPermission", true);
                call.resolve(r);
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject r = new JSObject();
            r.put("started", true);
            call.resolve(r);
        } catch (Throwable e) {
            Log.w(TAG, "install", e);
            call.reject("Installation impossible (" + e.getMessage() + ")");
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }
}
