'use strict';
// The field of an amount, the same on every page: what it is, a big number, its coin, what it is worth, and the shortcuts (.amt in site.css, FW.amounts in common.js).
// o: { id, label, labelId, value, ph, sign: '$', unit: text of a coin that does not change, unitId, pick: the <select> that chooses the coin, top: right of the label,
//      worth: true = a line for its value in dollars, sub: more under the number, pct: [25, 50, 75] = parts of what one has (the page says how much: FW.amounts), max: id of "Max",
//      chips: [[value, text]], chipsId, chipsAttr, small: true, more: attributes of the input }
module.exports = (o) => {
  const chips = [
    ...(o.pct || []).map((n) => `<button type="button" data-pct="${n}" translate="no">${n}%</button>`),
    ...(o.max ? [`<button type="button" id="${o.max}">Max</button>`] : []),
    ...(o.chips || []).map(
      ([v, t, on]) =>
        `<button type="button" ${o.chipsAttr || 'data-v'}="${v}"${on === undefined ? '' : ` aria-pressed="${on}"`}${/[a-z]{3}/i.test(t) ? '' : ' translate="no"'}>${t}</button>`
    ),
  ].join('');
  return `<div class="amt${o.small ? ' amt-s' : ''}"><div class="amt-top"><label for="${o.id}"${o.labelId ? ` id="${o.labelId}"` : ''}>${o.label}</label>${o.top || ''}</div>
        <div class="amt-main">${o.sign ? `<span class="amt-sign" aria-hidden="true">${o.sign}</span>` : ''}<input class="amt-in" id="${o.id}" type="text" inputmode="decimal" autocomplete="off" placeholder="${o.ph || '0'}"${o.value === undefined ? '' : ` value="${o.value}"`}${o.more ? ` ${o.more}` : ''}>${o.pick ? `<div class="amt-pick">${o.pick}</div>` : o.unit !== undefined || o.unitId ? `<span class="amt-unit"${o.unitId ? ` id="${o.unitId}"` : ''} translate="no">${o.unit || ''}</span>` : ''}</div>
        ${o.worth || o.sub ? `<div class="amt-sub">${o.worth ? '<p class="amt-worth" translate="no"></p>' : ''}${o.sub || ''}</div>` : ''}${chips ? `<div class="amt-chips"${o.chipsId ? ` id="${o.chipsId}"` : ''}${o.chipsHidden ? ' hidden' : ''}>${chips}</div>` : ''}</div>`;
};
