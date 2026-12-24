// Prépare le projet Android généré par Capacitor (utilisé par GitHub Actions).
import fs from 'node:fs';

const build = parseInt(process.env.BUILD_NUMBER || '1', 10);
const javaDir = 'android/app/src/main/java/com/lecteurmanga/app';

// 1. Code natif (plein écran immersif, écran allumé)
for (const f of ['MainActivity.java', 'ImmersivePlugin.java', 'TranslatorPlugin.java', 'UpdaterPlugin.java', 'GoogleAuthPlugin.java']) {
  fs.copyFileSync(`android-overrides/${f}`, `${javaDir}/${f}`);
}

// Icône et écran de démarrage, déjà générés (voir README) : pas d'outil d'images à installer pour construire l'APK.
fs.cpSync('android-overrides/res', 'android/app/src/main/res', { recursive: true });

// 2. Numéro de version
const gradle = 'android/app/build.gradle';
let g = fs.readFileSync(gradle, 'utf8');
g = g.replace(/versionCode \d+/, `versionCode ${build}`).replace(/versionName "[^"]*"/, `versionName "1.0.${build}"`);
// Traduction hors ligne (Google ML Kit)
// (reconnaissance du texte via les services Google Play : modèle non inclus dans l'APK)
if (!g.includes('com.google.mlkit:language-id')) {
  g = g.replace(/dependencies\s*\{/, (m) => `${m}
    implementation 'com.google.mlkit:text-recognition:16.0.1'
    implementation 'com.google.mlkit:translate:17.0.3'
    implementation 'com.google.mlkit:language-id:17.0.6'`);
}
// Connexion au compte Google (synchronisation de la lecture)
if (!g.includes('play-services-auth')) {
  g = g.replace(/dependencies\s*\{/, (m) => `${m}
    implementation 'com.google.android.gms:play-services-auth:22.0.0'`);
}
// APK plus léger : uniquement les processeurs des téléphones Android (ARM)
if (!g.includes('abiFilters') && !process.env.E2E) {
  g = g.replace(/defaultConfig\s*\{/, (m) => `${m}
        ndk { abiFilters 'arm64-v8a', 'armeabi-v7a' }`);
}
// Pas de réduction du code (R8) : elle casse Google ML Kit (erreur « NullPointerException » au
// téléchargement du modèle de traduction). La version de test (debug) et la version publiée sont ainsi identiques.
g = g.replace(/minifyEnabled true/g, 'minifyEnabled false');
fs.writeFileSync(gradle, g);

// 3. Permissions : on retire la localisation ajoutée par le plugin de tâche de fond
const manifest = 'android/app/src/main/AndroidManifest.xml';
let m = fs.readFileSync(manifest, 'utf8');
if (!m.includes('xmlns:tools')) m = m.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ');
const remove = ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'ACCESS_BACKGROUND_LOCATION']
  .filter((p) => !m.includes(`android.permission.${p}" tools:node`))
  .map((p) => `    <uses-permission android:name="android.permission.${p}" tools:node="remove" />`)
  .join('\n');
if (remove) m = m.replace('</manifest>', `${remove}\n</manifest>`);
// Sécurité : l'app ne doit jamais pouvoir installer d'autres applications elle-même.
m = m.replace(/\s*<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"[^>]*\/>/g, '');
// Téléchargement automatique du modèle de lecture du texte par les services Google Play
if (!m.includes('com.google.mlkit.vision.DEPENDENCIES')) {
  m = m.replace('</application>', '    <meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="ocr" />\n    </application>');
}
fs.writeFileSync(manifest, m);

console.log(`Android prêt : version 1.0.${build} (${build})`);
