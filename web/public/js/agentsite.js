'use strict';
// The public page of the agents (/agents): its "Copy" buttons, and nothing else.
(function () {
  for (const b of document.querySelectorAll('[data-mcp]'))
    b.addEventListener('click', async () => {
      const t = b.textContent;
      try {
        await navigator.clipboard.writeText(b.dataset.mcp);
        b.textContent = 'Copied';
      } catch {
        const s = getSelection();
        s.selectAllChildren(b.previousElementSibling);
      }
      setTimeout(() => {
        b.textContent = t;
      }, 1500);
    });
})();
