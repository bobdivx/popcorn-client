#!/usr/bin/env node
/**
 * Script pour patcher AndroidManifest.xml :
 * 1. Activer le trafic HTTP non chiffré (cleartext traffic)
 * 2. Rendre les features optionnelles pour compatibilité Mobile + Tablette + TV
 * 
 * Android bloque par défaut le trafic HTTP non chiffré depuis Android 9 (API 28).
 * Ce script ajoute android:usesCleartextTraffic="true" dans le manifest pour permettre
 * les connexions HTTP vers le backend local (ex: http://192.168.1.x:3000).
 * 
 * Pour compatibilité Mobile + TV, les features comme touchscreen et leanback
 * sont rendues non requises pour permettre l'installation sur tous les types d'appareils.
 * 
 * Usage: node scripts/patch-android-manifest.js
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { patchAndroidTvWebView } from './patch-android-tv-webview.js';
import { patchAndroidFullscreen } from './patch-android-fullscreen.js';

const projectRoot = process.cwd();

// Chemins possibles pour AndroidManifest.xml (Tauri génère dans différents endroits selon la version)
const possibleManifestPaths = [
  // Tauri v2 - chemin standard
  join(projectRoot, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
  // Build output
  join(projectRoot, 'src-tauri', 'target', 'aarch64-linux-android', 'release', 'app', 'src', 'main', 'AndroidManifest.xml'),
  // Chemin de build alternatif
  join(projectRoot, 'src-tauri', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
];

function appendBeforeManifestClose(content, lineToAppend) {
  const manifestClosePattern = /(\s*)(<\/manifest>)/;
  return content.replace(manifestClosePattern, `\n    ${lineToAppend}$1$2`);
}

function findManifestPath() {
  for (const path of possibleManifestPaths) {
    if (existsSync(path)) {
      return path;
    }
  }
  return null;
}

function patchManifest(manifestPath) {
  console.log(`📝 Lecture de ${manifestPath}...`);
  
  let content = readFileSync(manifestPath, 'utf-8');
  let modified = false;
  
  // 1. Patch usesCleartextTraffic
  if (!content.includes('android:usesCleartextTraffic="true"')) {
    modified = true;
  
    // Vérifier si usesCleartextTraffic est présent mais avec une autre valeur
    if (content.includes('android:usesCleartextTraffic')) {
      console.log('⚠️  usesCleartextTraffic existe déjà avec une autre valeur, remplacement...');
      content = content.replace(
        /android:usesCleartextTraffic="[^"]*"/g,
        'android:usesCleartextTraffic="true"'
      );
    } else {
      // Trouver la balise <application> et ajouter l'attribut
      const applicationPattern = /(<application\s+)([^>]*)(>)/;
      const match = content.match(applicationPattern);
      
      if (!match) {
        console.error('❌ Impossible de trouver la balise <application> dans le manifest');
        return false;
      }
      
      const beforeAttrs = match[1];
      const existingAttrs = match[2];
      const closingBracket = match[3];
      
      if (existingAttrs.trim()) {
        content = content.replace(
          applicationPattern,
          `${beforeAttrs}${existingAttrs} android:usesCleartextTraffic="true"${closingBracket}`
        );
      } else {
        content = content.replace(
          applicationPattern,
          `${beforeAttrs}android:usesCleartextTraffic="true"${closingBracket}`
        );
      }
    }
    console.log('✅ Patch usesCleartextTraffic appliqué');
  } else {
    console.log('✅ Le manifest contient déjà usesCleartextTraffic="true"');
  }
  
  // 2. Patch pour compatibilité Mobile + TV : rendre touchscreen non requis
  // Les TV Android n'ont pas d'écran tactile, donc touchscreen ne doit pas être requis
  const touchscreenPattern = /<uses-feature\s+android:name="android\.hardware\.touchscreen"[^>]*android:required="true"[^>]*\/>/g;
  if (content.match(touchscreenPattern)) {
    console.log('🔧 Modification: touchscreen requis -> non requis (pour compatibilité TV)');
    content = content.replace(
      touchscreenPattern,
      '<uses-feature android:name="android.hardware.touchscreen" android:required="false" />'
    );
    modified = true;
  }
  
  // Si touchscreen est déclaré sans required, s'assurer qu'il est non requis
  const touchscreenPattern2 = /<uses-feature\s+android:name="android\.hardware\.touchscreen"(?!\s+android:required)/g;
  if (content.match(touchscreenPattern2)) {
    console.log('🔧 Ajout: touchscreen non requis (pour compatibilité TV)');
    content = content.replace(
      touchscreenPattern2,
      '<uses-feature android:name="android.hardware.touchscreen" android:required="false"'
    );
    modified = true;
  }

  // Si touchscreen est ABSENT du manifest, Android l'implique comme requis → l'ajouter explicitement
  if (!content.includes('android.hardware.touchscreen')) {
    console.log('🔧 Ajout explicite: touchscreen non requis (absent du manifest, Android l\'implique sinon)');
    content = appendBeforeManifestClose(
      content,
      '<uses-feature android:name="android.hardware.touchscreen" android:required="false" />'
    );
    modified = true;
  }

  // 2b. Faketouch : requis par défaut dans beaucoup de builds, incompatible avec Android TV / Google TV
  const faketouchPattern = /<uses-feature\s+android:name="android\.hardware\.faketouch"[^>]*android:required="true"[^>]*\/>/g;
  if (content.match(faketouchPattern)) {
    console.log('🔧 Modification: faketouch requis -> non requis (pour compatibilité TV)');
    content = content.replace(
      faketouchPattern,
      '<uses-feature android:name="android.hardware.faketouch" android:required="false" />'
    );
    modified = true;
  }
  const faketouchPattern2 = /<uses-feature\s+android:name="android\.hardware\.faketouch"(?!\s+android:required)/g;
  if (content.match(faketouchPattern2)) {
    console.log('🔧 Ajout: faketouch non requis (pour compatibilité TV / Google TV)');
    content = content.replace(
      faketouchPattern2,
      '<uses-feature android:name="android.hardware.faketouch" android:required="false"'
    );
    modified = true;
  }

  // Si faketouch est ABSENT du manifest, Android l'implique comme requis → l'ajouter explicitement
  // C'est la cause principale des "0 appareils TV" sur Play Console
  if (!content.includes('android.hardware.faketouch')) {
    console.log('🔧 Ajout explicite: faketouch non requis (absent du manifest, Android l\'implique sinon → bloque les TVs)');
    content = appendBeforeManifestClose(
      content,
      '<uses-feature android:name="android.hardware.faketouch" android:required="false" />'
    );
    modified = true;
  }
  
  // 3. S'assurer que leanback (TV) n'est pas requis (pour permettre mobile/tablette)
  const leanbackPattern = /<uses-feature\s+android:name="android\.software\.leanback"[^>]*android:required="true"[^>]*\/>/g;
  if (content.match(leanbackPattern)) {
    console.log('🔧 Modification: leanback requis -> non requis (pour compatibilité mobile)');
    content = content.replace(
      leanbackPattern,
      '<uses-feature android:name="android.software.leanback" android:required="false" />'
    );
    modified = true;
  }
  
  // 4. Ajouter la déclaration leanback si elle n'existe pas (pour support TV optionnel)
  if (!content.includes('android.software.leanback')) {
    console.log('🔧 Ajout: déclaration leanback (non requis) pour support TV optionnel');
    content = appendBeforeManifestClose(content, '<!-- Support Android TV optionnel -->');
    content = appendBeforeManifestClose(
      content,
      '<uses-feature android:name="android.software.leanback" android:required="false" />'
    );
    modified = true;
  }

  // 5. Ajouter la catégorie LEANBACK_LAUNCHER (OBLIGATOIRE pour Android TV sur Play Console)
  // Sans cette catégorie, Google Play affiche "0 appareils" pour Télévision.
  // L'activité principale doit avoir LEANBACK_LAUNCHER dans son intent-filter launcher.
  if (!content.includes('android.intent.category.LEANBACK_LAUNCHER')) {
    console.log('🔧 Ajout: catégorie LEANBACK_LAUNCHER (obligatoire pour compatibilité Android TV)');
    // Accepter divers formats (espaces, retours à la ligne)
    const launcherCategoryRe = /<category\s+android:name="android\.intent\.category\.LAUNCHER"\s*\/>/;
    if (content.match(launcherCategoryRe)) {
      content = content.replace(
        launcherCategoryRe,
        '<category android:name="android.intent.category.LAUNCHER" />\n                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />'
      );
      modified = true;
    } else {
      console.warn('⚠️ Balise category LAUNCHER introuvable dans le manifest, LEANBACK_LAUNCHER non ajouté');
    }
  }

  // 6. Ajouter le banner TV dans l'activité principale (requis pour détection TV par Play Console)
  // Le banner doit être déclaré dans l'activité avec android:banner
  // Google Play Console exige un banner TV (320x180dp) pour détecter la compatibilité TV
  const mainActivityPattern = /(<activity[^>]*android:name="[^"]*MainActivity"[^>]*)(>)/;
  if (content.match(mainActivityPattern) && !content.includes('android:banner')) {
    console.log('🔧 Ajout: déclaration banner TV dans MainActivity (pour détection Play Console)');
    // Ajouter android:banner à l'activité principale
    // Le banner sera créé par un script séparé dans les ressources drawable
    content = content.replace(
      mainActivityPattern,
      '$1 android:banner="@drawable/banner"$2'
    );
    modified = true;
  }
  
  // 7. S'assurer que les features critiques ne sont pas déclarées comme requises
  // Liste des features qui ne doivent pas être requises pour compatibilité large
  const optionalFeatures = [
    'android.hardware.camera',
    'android.hardware.camera.autofocus',
    'android.hardware.location',
    'android.hardware.location.gps',
    'android.hardware.wifi',
    'android.hardware.bluetooth',
    'android.hardware.faketouch'  // TV / Google TV n'ont pas faketouch
  ];
  
  optionalFeatures.forEach(feature => {
    const featurePattern = new RegExp(`<uses-feature\\s+android:name="${feature.replace('.', '\\.')}"[^>]*android:required="true"[^>]*\\/>`, 'g');
    if (content.match(featurePattern)) {
      console.log(`🔧 Modification: ${feature} requis -> non requis`);
      content = content.replace(
        featurePattern,
        `<uses-feature android:name="${feature}" android:required="false" />`
      );
      modified = true;
    }
  });
  
  // 8. Deep links retour Pocket ID (connexion dans le navigateur système) :
  //    - App Link https://popcornn.jeser.app/app/auth/* (autoVerify ; ancien hôte popcornn.app conservé)
  //    - Schéma popcornn://auth/* (repli si l'App Link n'est pas vérifié, ex. clé Play absente)
  //    Même bloc / même marqueur que tauri-plugin-deep-link (config plugins.deep-link.mobile) :
  //    le build.rs du plugin remplace ce bloc à l'identique s'il s'exécute → pas de doublon.
  //    Ajout ici pour ne pas dépendre de l'ordre manifest / build Rust dans Gradle.
  const deepLinkMarker = '<!-- DEEP LINK PLUGIN. AUTO-GENERATED. DO NOT REMOVE. -->';
  if (!content.includes('android:scheme="popcornn"')) {
    const activityCloseRe = /^([ \t]*)<\/activity>/m;
    const activityMatch = content.match(activityCloseRe);
    if (activityMatch) {
      const indent = `${activityMatch[1]}    `;
      const block = [
        deepLinkMarker,
        '<intent-filter android:autoVerify="true" >',
        '    <action android:name="android.intent.action.VIEW" />',
        '    <!-- ChromeOS ARC++ uses a different action for deep links -->',
        '    <action android:name="org.chromium.arc.intent.action.VIEW" />',
        '    <category android:name="android.intent.category.DEFAULT" />',
        '    <category android:name="android.intent.category.BROWSABLE" />',
        '    <data android:scheme="https" />',
        '    <data android:host="popcornn.jeser.app" />',
        '    <data android:host="popcornn.app" />',
        '    <data android:pathPrefix="/app/auth" />',
        '</intent-filter>',
        '<intent-filter >',
        '    <action android:name="android.intent.action.VIEW" />',
        '    <!-- ChromeOS ARC++ uses a different action for deep links -->',
        '    <action android:name="org.chromium.arc.intent.action.VIEW" />',
        '    <category android:name="android.intent.category.DEFAULT" />',
        '    <category android:name="android.intent.category.BROWSABLE" />',
        '    <data android:scheme="popcornn" />',
        '    <data android:host="auth" />',
        '</intent-filter>',
        deepLinkMarker,
      ].map((line) => `${indent}${line}`).join('\n');
      // Retirer un éventuel bloc vide du plugin avant d'insérer le nôtre
      const emptyBlockRe = new RegExp(`[ \\t]*${deepLinkMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n[ \\t]*${deepLinkMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*\\n?`, 'g');
      content = content.replace(emptyBlockRe, '');
      content = content.replace(activityCloseRe, `${block}\n${activityMatch[0]}`);
      console.log('🔧 Ajout: deep links Pocket ID (https://popcornn.jeser.app/app/auth + popcornn://auth)');
      modified = true;
    } else {
      console.warn('⚠️ Balise </activity> introuvable : deep links Pocket ID non ajoutés');
    }
  } else {
    console.log('✅ Deep links Pocket ID déjà présents');
  }

  // 9. Protection manifest merger : une dépendance qui déclarerait touchscreen / faketouch / leanback
  //    en required="true" ferait gagner "true" à la fusion → app exclue des TV. tools:replace force
  //    la valeur "false" du manifest principal.
  if (!/<manifest\b[^>]*xmlns:tools=/.test(content)) {
    content = content.replace(
      /<manifest\b/,
      '<manifest xmlns:tools="http://schemas.android.com/tools"'
    );
    modified = true;
  }
  ['android.hardware.touchscreen', 'android.hardware.faketouch', 'android.software.leanback'].forEach((feature) => {
    const escaped = feature.replace(/\./g, '\\.');
    const re = new RegExp(`<uses-feature\\s+android:name="${escaped}"\\s+android:required="false"(?![^>]*tools:replace)`, 'g');
    if (re.test(content)) {
      content = content.replace(re, (m) => `${m} tools:replace="android:required"`);
      console.log(`🔧 Protection merge: tools:replace="android:required" sur ${feature}`);
      modified = true;
    }
  });

  // Sauvegarder le fichier modifié seulement si des changements ont été faits
  if (modified) {
    writeFileSync(manifestPath, content, 'utf-8');
    console.log('✅ Tous les patches appliqués avec succès');
  } else {
    console.log('✅ Aucun patch nécessaire, le manifest est déjà correct');
  }
  
  return true;
}

// Fonction principale
function main() {
  console.log('🔧 Patch AndroidManifest.xml pour activer cleartext traffic...\n');
  
  const manifestPath = findManifestPath();
  
  if (!manifestPath) {
    console.error('❌ AndroidManifest.xml introuvable dans les emplacements suivants:');
    possibleManifestPaths.forEach(path => {
      console.error(`   - ${path}`);
    });
    console.error('\n💡 Assurez-vous que le build Android a été lancé au moins une fois.');
    console.error('   Le manifest est généré par Tauri lors du build.');
    process.exit(1);
  }
  
  console.log(`✅ AndroidManifest.xml trouvé: ${manifestPath}\n`);
  
  const success = patchManifest(manifestPath);

  // Android TV / Google TV : WebView en viewport 1920 (comme webOS), textZoom 100, jeton UA TV.
  // Échec bloquant : sans ce patch l'UI TV s'affiche ~2× trop grande sur Google TV.
  try {
    patchAndroidTvWebView(projectRoot);
  } catch (e) {
    console.error(`\n❌ Patch MainActivity (Android TV WebView) : ${e.message}`);
    process.exit(1);
  }

  // Plein écran natif (onShowCustomView réel, immersif, paysage) — APRÈS le patch TV
  // (branché dans son onWebViewCreate). Non bloquant : sans lui, useFullscreen.ts garde
  // son repli CSS (barres système visibles).
  try {
    patchAndroidFullscreen(projectRoot);
  } catch (e) {
    console.warn(`\n⚠️ Patch MainActivity (plein écran natif) ignoré : ${e.message}`);
  }
  
  if (success) {
    console.log('\n✅ Patch terminé avec succès!');
    process.exit(0);
  } else {
    console.error('\n❌ Échec du patch');
    process.exit(1);
  }
}

// Exécuter le script
main();
