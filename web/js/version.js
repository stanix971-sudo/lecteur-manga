/* Retour à la version précédente. Une copie de l'interface d'avant est publiée dans avant/ (voir pages.yml) :
   mêmes données, même application Android. Ce fichier est chargé en premier par les deux versions. */
(function (g) {
  'use strict';
  const KEY = 'version';
  const inOld = /\/avant\/(index\.html)?$/.test(location.pathname);

  g.MRVersion = {
    goOld() {
      localStorage.setItem(KEY, 'avant');
      location.replace('avant/');
    },
    goNew() {
      localStorage.removeItem(KEY);
      location.replace('../');
    },
  };
  if (!inOld && localStorage.getItem(KEY) === 'avant') {
    location.replace('avant/' + location.hash);
    return;
  }

  function bar(text, label, fn) {
    const el = document.createElement('div');
    el.id = 'version-bar';
    el.style.cssText = 'flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:calc(env(safe-area-inset-top, 0px) + 6px) 16px 6px;background:#3a1f16;font-size:13px';
    const span = document.createElement('span');
    span.textContent = text;
    const b = document.createElement('button');
    b.className = 'btn small';
    b.textContent = label;
    b.onclick = fn;
    el.append(span, b);
    document.getElementById('app').prepend(el);
  }
  addEventListener('DOMContentLoaded', () => {
    if (inOld) return bar('Version précédente', 'Revenir à la nouvelle', g.MRVersion.goNew);
    // Nouvelle version qui ne démarre pas : la précédente reste accessible.
    setTimeout(() => {
      if (!document.getElementById('view').childElementCount && document.getElementById('reader').hidden) bar("L'app ne démarre pas ?", 'Version précédente', g.MRVersion.goOld);
    }, 10000);
  });
})(self);
