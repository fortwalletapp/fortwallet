'use strict';
// Inside the Fort Wallet browser extension (its side panel), the site shows a compact wallet layout, without the
// website's menu and footer: the extension has its own navigation. Only the extension may frame the site
// (Content-Security-Policy frame-ancestors), so "framed" means "in the extension".
(function () {
  try {
    if (window.self !== window.top) document.documentElement.classList.add('embed');
  } catch (e) {
    document.documentElement.classList.add('embed');
  }
  // the extension's own menu follows the language of the site: only this word, and the page shown, are said to it
  if (document.documentElement.classList.contains('embed')) {
    window.parent.postMessage({ fw: 'lang', lang: document.documentElement.lang.slice(0, 2) }, '*');
    window.parent.postMessage({ fw: 'path', path: location.pathname }, '*'); // so that its menu highlights the page shown
  }
})();
