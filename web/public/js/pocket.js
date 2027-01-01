'use strict';
// The link of a shared pocket (/pocket/<number>), for someone who may not have an account yet: who opened it, and how to see whether something is
// there for them. Never who is on the list, nor how much each one can take. The words come from the person who opened it, and are shown as such.
(function () {
  const { $, api } = window.FW;
  const id = (location.pathname.match(/^\/pocket\/([2-9A-HJ-NP-Za-km-z]{16})\/?$/) || [])[1];
  const show = (step) =>
    document.querySelectorAll('[data-pk]').forEach((e) => {
      e.hidden = e.dataset.pk !== step;
    });
  const over = (title, text) => {
    $('#po-over-title').textContent = title;
    $('#po-over-text').textContent = text;
    show('over');
  };
  (async () => {
    if (!id) return over('This link is not complete', 'Ask for it again, or copy it once more.');
    let p;
    try {
      p = await api('GET', `/api/pocket/${id}`);
    } catch (e) {
      return e.status === 404
        ? over('This pocket does not exist', 'Ask the person who sent you this link.')
        : over('No connection', e.message);
    }
    if (p.yours) {
      location.replace(`/app/pockets?p=${id}`);
      return undefined;
    } // one of their wallets is on the list, or it is theirs
    $('#po-name').textContent = p.name;
    $('#po-note').hidden = !p.note;
    $('#po-note').textContent = p.note || '';
    $('#po-text').textContent = p.own
      ? `If one of your wallets is on the list of this pocket, you can take ${p.symbol} from it. Your wallet pays the network fee.`
      : `If one of your wallets is on the list of this pocket, you can take ${p.symbol} from it, without any network fee.`;
    $('#po-beta').hidden = !p.test;
    $('#po-reported').hidden = !p.reported;
    $('#po-go').href = `/app/pockets?p=${id}`;
    $('#po-new').href = `/signup?next=pocket-${id}`;
    show('on');
    return undefined;
  })();
})();
