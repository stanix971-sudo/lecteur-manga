package com.lecteurmanga.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapRegionDecoder;
import android.graphics.Rect;
import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.MlKitException;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Traduction des pages sur le téléphone (Google ML Kit, hors ligne) :
 * reconnaissance du texte des bulles puis traduction de chaque bloc.
 * Tout le travail se fait sur un fil dédié, et aucune erreur (y compris
 * le manque de mémoire) ne peut fermer l'application.
 */
@CapacitorPlugin(name = "Translator")
public class TranslatorPlugin extends Plugin {

    private static final String TAG = "LecteurTranslator";
    /** Largeur maximale analysée (au-delà, l'image est réduite). */
    private static final int MAX_WIDTH = 1400;
    /** Hauteur d'une tranche analysée (les webtoons très longs sont découpés). */
    private static final int SLICE = 2400;
    private static final int OVERLAP = 240;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Translator translator;
    private String pair = "";
    private TextRecognizer recognizer;

    private synchronized Translator getTranslator(String from, String to) {
        String p = from + ">" + to;
        if (translator == null || !p.equals(pair)) {
            if (translator != null) translator.close();
            String src = TranslateLanguage.fromLanguageTag(from);
            String dst = TranslateLanguage.fromLanguageTag(to);
            if (src == null) src = TranslateLanguage.ENGLISH;
            if (dst == null) dst = TranslateLanguage.FRENCH;
            translator = Translation.getClient(new TranslatorOptions.Builder().setSourceLanguage(src).setTargetLanguage(dst).build());
            pair = p;
        }
        return translator;
    }

    private synchronized TextRecognizer getRecognizer() {
        if (recognizer == null) recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        return recognizer;
    }

    /** Explication lisible d'une erreur (avec son code ML Kit), pour pouvoir la diagnostiquer. */
    static String describe(Throwable e) {
        Throwable c = e;
        while ((c instanceof java.util.concurrent.ExecutionException || c instanceof RuntimeException) && c.getCause() != null && c.getCause() != c) c = c.getCause();
        StringBuilder sb = new StringBuilder(c.getClass().getSimpleName());
        if (c instanceof MlKitException) sb.append(" code ").append(((MlKitException) c).getErrorCode());
        if (c.getMessage() != null) sb.append(" : ").append(c.getMessage());
        if (c.getCause() != null && c.getCause().getMessage() != null) sb.append(" (").append(c.getCause().getMessage()).append(")");
        String out = sb.toString();
        return out.length() > 220 ? out.substring(0, 220) : out;
    }

    /** Télécharge le modèle (~30 Mo, une seule fois), avec deux nouvelles tentatives. */
    private void downloadModel(String from, String to) throws Exception {
        Exception last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try {
                Tasks.await(getTranslator(from, to).downloadModelIfNeeded(new DownloadConditions.Builder().build()), 10, TimeUnit.MINUTES);
                return;
            } catch (Exception e) {
                last = e;
                Log.w(TAG, "téléchargement du modèle, essai " + (attempt + 1), e);
                // Un téléchargement resté bloqué : on efface le modèle partiel avant de réessayer.
                try {
                    synchronized (this) {
                        if (translator != null) translator.close();
                        translator = null;
                        pair = "";
                    }
                    RemoteModelManager mm = RemoteModelManager.getInstance();
                    String dst = TranslateLanguage.fromLanguageTag(to);
                    if (dst != null) Tasks.await(mm.deleteDownloadedModel(new TranslateRemoteModel.Builder(dst).build()), 30, TimeUnit.SECONDS);
                } catch (Throwable ignored) {
                    // rien à effacer
                }
                Thread.sleep(1500L * (attempt + 1));
            }
        }
        throw last;
    }

    /** Télécharge le modèle de traduction si besoin (~30 Mo, une seule fois). */
    @PluginMethod
    public void prepare(PluginCall call) {
        final String from = call.getString("from", "en");
        final String to = call.getString("to", "fr");
        worker.execute(() -> {
            try {
                downloadModel(from, to);
                call.resolve();
            } catch (Throwable e) {
                Log.w(TAG, "prepare", e);
                call.reject("Téléchargement du modèle de traduction impossible [" + describe(e) + "]");
            }
        });
    }

    /** Le texte des mangas est souvent en MAJUSCULES : on le remet en casse normale pour mieux traduire. */
    static String normalize(String s) {
        String text = s.replace('\n', ' ').replaceAll("\\s+", " ").trim();
        int letters = 0, upper = 0;
        for (char c : text.toCharArray()) {
            if (Character.isLetter(c)) {
                letters++;
                if (Character.isUpperCase(c)) upper++;
            }
        }
        if (letters == 0 || upper < letters * 0.7) return text;
        StringBuilder out = new StringBuilder();
        boolean cap = true;
        for (char c : text.toLowerCase().toCharArray()) {
            if (cap && Character.isLetter(c)) {
                out.append(Character.toUpperCase(c));
                cap = false;
            } else {
                out.append(c);
            }
            if (c == '.' || c == '!' || c == '?') cap = true;
        }
        return out.toString().replaceAll("\\bi\\b", "I").replaceAll("\\bi'", "I'");
    }

    private static class Found {
        String text;
        int l, t, r, b;
    }

    @PluginMethod
    public void translateImage(PluginCall call) {
        final String b64 = call.getString("image");
        final String from = call.getString("from", "en");
        final String to = call.getString("to", "fr");
        if (b64 == null || b64.isEmpty()) {
            call.reject("Image manquante");
            return;
        }
        worker.execute(() -> {
            BitmapRegionDecoder decoder = null;
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                final int w = bounds.outWidth;
                final int h = bounds.outHeight;
                if (w <= 0 || h <= 0) {
                    call.reject("Image illisible");
                    return;
                }
                int sample = 1;
                while (w / sample > MAX_WIDTH) sample *= 2;

                @SuppressWarnings("deprecation")
                BitmapRegionDecoder d = BitmapRegionDecoder.newInstance(bytes, 0, bytes.length, false);
                decoder = d;
                final int slice = SLICE * sample;
                final int overlap = OVERLAP * sample;
                List<Found> found = new ArrayList<>();
                for (int y = 0; y < h; y += slice - overlap) {
                    int bottom = Math.min(h, y + slice);
                    BitmapFactory.Options o = new BitmapFactory.Options();
                    o.inSampleSize = sample;
                    o.inPreferredConfig = Bitmap.Config.ARGB_8888;
                    Bitmap part = decoder.decodeRegion(new Rect(0, y, w, bottom), o);
                    if (part == null) continue;
                    try {
                        Text result = Tasks.await(getRecognizer().process(InputImage.fromBitmap(part, 0)), 60, TimeUnit.SECONDS);
                        boolean first = y == 0;
                        boolean last = bottom >= h;
                        int keepFrom = y + (first ? 0 : overlap / 2);
                        int keepTo = last ? h : bottom - overlap / 2;
                        for (Text.TextBlock blk : result.getTextBlocks()) {
                            Rect r = blk.getBoundingBox();
                            if (r == null) continue;
                            Found f = new Found();
                            f.l = r.left * sample;
                            f.r = r.right * sample;
                            f.t = r.top * sample + y;
                            f.b = r.bottom * sample + y;
                            int cy = (f.t + f.b) / 2;
                            if (cy < keepFrom || cy >= keepTo) continue; // déjà vu dans la tranche voisine
                            f.text = normalize(blk.getText());
                            if (f.text.replaceAll("[^\\p{L}]", "").length() < 2) continue;
                            found.add(f);
                        }
                    } finally {
                        part.recycle();
                    }
                    if (bottom >= h) break;
                }

                downloadModel(from, to);
                Translator t = getTranslator(from, to);
                JSArray arr = new JSArray();
                for (Found f : found) {
                    String translated;
                    try {
                        translated = Tasks.await(t.translate(f.text), 30, TimeUnit.SECONDS);
                    } catch (Throwable e) {
                        continue;
                    }
                    JSObject obj = new JSObject();
                    obj.put("text", f.text);
                    obj.put("translated", translated);
                    obj.put("x", f.l / (double) w);
                    obj.put("y", f.t / (double) h);
                    obj.put("w", (f.r - f.l) / (double) w);
                    obj.put("h", (f.b - f.t) / (double) h);
                    arr.put(obj);
                }
                JSObject ret = new JSObject();
                ret.put("blocks", arr);
                ret.put("width", w);
                ret.put("height", h);
                call.resolve(ret);
            } catch (OutOfMemoryError e) {
                Log.w(TAG, "mémoire insuffisante", e);
                call.reject("Image trop grande pour la traduction");
            } catch (Throwable e) {
                Log.w(TAG, "translateImage", e);
                call.reject("Traduction impossible [" + describe(e) + "]");
            } finally {
                if (decoder != null) decoder.recycle();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
        if (translator != null) translator.close();
        if (recognizer != null) recognizer.close();
    }
}
