package com.lecteurmanga.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.TranslateLanguage;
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

/**
 * Traduction des pages sur le téléphone (Google ML Kit, hors ligne) :
 * reconnaissance du texte des bulles puis traduction de chaque bloc.
 */
@CapacitorPlugin(name = "Translator")
public class TranslatorPlugin extends Plugin {

    private Translator translator;
    private String pair = "";
    private TextRecognizer recognizer;

    private Translator getTranslator(String from, String to) {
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

    private TextRecognizer getRecognizer() {
        if (recognizer == null) recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        return recognizer;
    }

    /** Télécharge le modèle de traduction si besoin (~30 Mo, une seule fois). */
    @PluginMethod
    public void prepare(PluginCall call) {
        Translator t = getTranslator(call.getString("from", "en"), call.getString("to", "fr"));
        t.downloadModelIfNeeded(new DownloadConditions.Builder().build())
            .addOnSuccessListener(v -> call.resolve())
            .addOnFailureListener(e -> call.reject("Téléchargement du modèle impossible : " + e.getMessage()));
    }

    /** Le texte des mangas est souvent en MAJUSCULES : on le remet en casse normale pour mieux traduire. */
    private static String normalize(String s) {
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

    @PluginMethod
    public void translateImage(PluginCall call) {
        String b64 = call.getString("image");
        if (b64 == null) {
            call.reject("Image manquante");
            return;
        }
        final Bitmap bmp;
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (Exception e) {
            call.reject("Image illisible");
            return;
        }
        if (bmp == null) {
            call.reject("Image illisible");
            return;
        }
        final int w = bmp.getWidth();
        final int h = bmp.getHeight();
        final Translator t = getTranslator(call.getString("from", "en"), call.getString("to", "fr"));

        getRecognizer()
            .process(InputImage.fromBitmap(bmp, 0))
            .addOnSuccessListener(result -> {
                final List<Text.TextBlock> blocks = new ArrayList<>();
                final List<String> sources = new ArrayList<>();
                final List<Task<String>> tasks = new ArrayList<>();
                for (Text.TextBlock b : result.getTextBlocks()) {
                    String src = normalize(b.getText());
                    if (b.getBoundingBox() == null || src.replaceAll("[^\\p{L}]", "").length() < 2) continue;
                    blocks.add(b);
                    sources.add(src);
                    tasks.add(t.translate(src));
                }
                Tasks.whenAllComplete(tasks).addOnCompleteListener(done -> {
                    JSArray arr = new JSArray();
                    for (int i = 0; i < blocks.size(); i++) {
                        Task<String> task = tasks.get(i);
                        if (!task.isSuccessful()) continue;
                        Rect r = blocks.get(i).getBoundingBox();
                        JSObject o = new JSObject();
                        o.put("text", sources.get(i));
                        o.put("translated", task.getResult());
                        o.put("x", r.left / (double) w);
                        o.put("y", r.top / (double) h);
                        o.put("w", r.width() / (double) w);
                        o.put("h", r.height() / (double) h);
                        arr.put(o);
                    }
                    JSObject ret = new JSObject();
                    ret.put("blocks", arr);
                    ret.put("width", w);
                    ret.put("height", h);
                    bmp.recycle();
                    call.resolve(ret);
                });
            })
            .addOnFailureListener(e -> {
                bmp.recycle();
                call.reject("Lecture du texte impossible : " + e.getMessage());
            });
    }

    @Override
    protected void handleOnDestroy() {
        if (translator != null) translator.close();
        if (recognizer != null) recognizer.close();
    }
}
