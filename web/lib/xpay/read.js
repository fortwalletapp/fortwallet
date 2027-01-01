'use strict';
// Reads a post such as "@fortwalletapp send 5 USDC to @alice", in several languages and in any order, and says what it asks.
// Three levels:
//   - clear (strict: true): the post is an order and nothing else.
//   - whole (whole: true): the order is there in one piece (verb, amount, coin, one person), and the words around it change nothing:
//     "send 5 USDC to @alice (for test purposes)". Clear and whole orders can pay without a confirmation, for those who allowed it.
//   - understood (neither): an amount and a person were found, but a word may change what, how much, when or whether ("tomorrow",
//     "instead", "each", a question...). It only prepares a payment, which its author then confirms or refuses in the wallet.
// Nothing here moves money. When in doubt, the answer is never a payment.
const { KIND, HEAD, COUNT, LINK, WHY, GLUE, YEAR, PEOPLE, STOPS, WISHES } = require('./words');
const words = (s) => new Set(s.split(/[\s,]+/).filter(Boolean));
// "send", as an order: never a past form ("sent", "envoyé"), which tells a story
const VERBS = words(`send pay tip give transfer gift
  envoie envoies envoyer envoyez envoi envois paie paye payer payez donne donner donnez verse verser transfère transfere transférer transferer offre
  envía envia enviar envíe envie manda mandar mande paga pagar pague da dar transfiere transferir regala
  invia inviare invii mandare mandi pagare paghi dai trasferisci trasferire
  enviar envie pague transfere transfira
  sende senden schick schicke schicken zahle überweise ueberweise
  stuur verstuur betaal wyślij wyslij przelej gönder öde kirim bayar
  отправь отправить переведи перевести перевод заплати
  gửi`);
const CJK_VERBS = [
  '发送给',
  '发送',
  '发给',
  '发',
  '转账给',
  '转账',
  '转给',
  '转',
  '支付给',
  '支付',
  '付给',
  '付',
  '打赏',
  '给',
  '送る',
  '送って',
  '送金',
  '払って',
  '支払う',
  '보내줘',
  '보내기',
  '보내',
  '송금',
  '전송',
];
const CJK_POLITE = ['请', '麻烦', 'ください', '下さい', 'お願いします', '주세요', '谢谢', 'ありがとう', '감사합니다'];
const CJK_TO = ['给', '到', 'に', 'へ', '에게', '한테', 'を', '를', '을', '在', 'で', '에서', '上', '网络', '链'];
const NOT = words(
  "don't dont do not never no non ne n'envoie pas nicht kein nunca jamais mai не 别 不 不要 won't wont can't cant cannot stop cancel annule if si se wenn falls when quand cuando quando"
); // "do" alone: "do not send"
// a story, not an order: "I sent 5 $ to @alice"
const STORY = words(
  'sent gave paid tipped received got owe owes owed lost won envoyé envoye donné donne payé reçu recu perdu gagné enviado enviaron envió pagado pagó recibido recibí dio inviato mandato pagato ricevuto dato gesendet geschickt bezahlt bekommen gegeben enviou pagou recebi recebido отправил получил заплатил'
).difference(VERBS);
// What may surround an order that still pays without a confirmation: only what lib/xpay/words.js knows (see calm() below). These two lists say what never may,
// even inside a reason ("for the pizza") or a name. Every word here only leads to a question to its author: when in doubt, add it.
// TWIST: can change what, how much, when or whether, before or after the order. ABOUT: before it, the sentence talks about an order instead of giving one.
const TWIST =
  words(`instead except unless but however until till before after later soon tomorrow tonight next monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december
  weekly daily monthly yearly every each times twice thrice double triple half quarter max maximum min minimum least maybe perhaps probably possibly someday eventually or either versus vs without minus plus split between everyone everybody
  example examples eg e.g ie i.e sample syntax format jk joke joking kidding prank fake pretend imagine suppose hypothetically undo wait hold actually forget nevermind oops mistake wrong ignore disregard scrap
  sauf mais plutôt plutot jusque jusqu'à jusqu'au jusqu'a avant après apres tard bientôt bientot demain prochain prochaine lundi mardi mercredi jeudi vendredi samedi dimanche janvier février fevrier mars avril juin juillet août aout septembre octobre novembre décembre decembre
  chaque moitié moitie demi moins peut-être peutetre probablement ou sinon attends attendre exemple ex syntaxe blague blagues plaisante rigole faux fausse imagines erreur oublie oubliez
  pero salvo excepto hasta antes después despues luego mañana manana pronto próximo proximo próxima proxima lunes martes miércoles miercoles jueves viernes sábado sabado domingo cada doble mitad máximo maximo mínimo minimo quizás quizas talvez ejemplo formato broma bromeando falso imagina espera olvida olvídalo o
  ma tranne finché finche prima dopo domani presto prossimo prossima lunedì lunedi martedì martedi mercoledì mercoledi giovedì giovedi venerdì venerdi sabato domenica ogni ciascuno doppio triplo metà massimo forse oppure invece esempio scherzo scherzando finto immagina aspetta dimentica
  aber außer ausser bis später spaeter morgen bald nächste nächsten naechste montag dienstag mittwoch donnerstag freitag samstag sonntag jeden jede jedes doppelt dreifach hälfte haelfte maximal mindestens höchstens vielleicht oder sondern stattdessen beispiel witz scherz warte vergiss
  mas exceto até ate depois amanhã amanha logo segunda terça terca quarta quinta sexta dobro metade exemplo brincadeira esquece esqueça
  maar behalve later volgende elke iedere dubbel helft misschien voorbeeld grapje wacht niet geen nooit nie nigdy jeśli jesli jeżeli jezeli jutro inte ej aldrig om ikke aldri hvis ei älä jangan tidak bukan kalau besok không đừng nếu nu niciodată dacă daca mâine nem değil degil yok eğer eger yarın yarin nikdy pokud zítra nemoj ako huwag hindi bukas
  нет никогда если когда завтра потом позже каждый каждую каждые но или кроме вместо пример шутка шучу возможно может дважды половину якщо або але забудь`);
const ABOUT =
  words(`how what why who which where type types typing typed write writes writing wrote written tweet tweets tweeting tweeted post posts posting posted reply replies say says saying said tell tells telling told ask asks asking asked can could would should will must need needs want wants wanted wish hope going gonna trying try tried used you he she they we
  comment quote quoted think thinks thought command order orders according watch tutorial guide about how's what's that's this these those it's its like just whenever if when
  quoi pourquoi qui écris ecris écrire ecrire écrit tape tapez taper dis dire dit demande demander demandé veux voulais voudrais vouloir peux peut pourrais devrais faut essaie essaye essayer tu il elle ils elles on vous voici voilà ça c'est comme juste
  cómo como qué que quien escribe escribir escribió di decir dijo pide pedir quiero quería puedes puedo debería intenta tú él ella ellos así solo
  come cosa perché chi scrivi scrivere scritto dì detto chiedi chiedere voglio vorrei puoi posso dovrei prova lui lei loro così
  wie was warum wer schreib schreibe schreiben geschrieben sag sagen sagte frag will möchte kann könnte sollte versuch du er sie wir ihr so nur`);
const IS = words("is are was were will does did means mean equals est sont es son è sono ist sind war é são isn't doesn't wasn't"); // "... to @alice is all it takes"
const TIMES = words(
  'times time fois veces volte mal x minute minutes min mins hour hours hrs h day days week weeks month months year years second seconds heure heures jour jours semaine semaines mois an ans hora horas dia dias día días semana semanas mes meses año años ano anos ora ore giorno giorni settimana settimane mese mesi anno anni stunde stunden tag tage tagen woche wochen monat monate jahr jahre раз дней день недель неделю'
);
const LATER =
  /\b(?:in|within|dans|sous|en|tra|fra|binnen) (?:a|an|one|two|three|four|five|six|une?|deux|trois|quatre|cinq|una?|dos|tres|due|tre|einer?|einem|zwei|drei) \p{L}|\b(?:a|par|al|pro|por|la|per) (?:day|week|month|year|hour|head|person|jour|semaine|mois|an|heure|personne|tête|tete|día|dia|semana|mes|hora|persona|giorno|settimana|mese|ora|tag|woche|monat|person|pessoa)\b|\bat (?:most|least)\b|\bau (?:plus|moins)\b|\bal (?:massimo|minimo|máximo|mínimo|menos)\b|\btou(?:s|tes) les\b|\btod[oa]s l[oa]s\b|\btutt[ie] (?:i|le)\b|\b(?:two|three|four|five|deux|trois|quatre|dos|tres|cuatro|due|quattro|zwei|drei|vier) (?:times|fois|veces|volte|mal)\b|\bnever ?mind\b|\b(?:one|some|any) (?:day|time|point)\b|\bat some\b|\bin (?:principle|theory|case)\b/u;
const SAID = words('he she they il elle ils elles on él ella ellos lui lei loro er sie wir ihr so comme como come wie juste'); // of ABOUT, what a reason may hold: "because she is great"
const FRIEND = words(
  'my our the a mon ma mes notre mein meine meinen mi mis il mio la mia meu minha dear old good best friend friends buddy bro brother sis sister mom mum dad boss mate homie pal wife husband gf bf ami amie pote copain copine frère frere soeur sœur maman papa amigo amiga hermano hermana amico amica fratello sorella freund freundin bruder schwester'
);
const THEM = words('him her them you this that guy man lui leur le la les toi te lo gli ti ihm ihr dir ihn ele ela'); // in an answer: "send him 5 $"
const TESTS = words('test tests testing essai essais prueba pruebas prova prove versuch trial teste testes'); // "Test 1: ..." in front of an order. "Step 1: ..." explains how to write one
const LABEL = words(
  'test tests testing essai essais prueba pruebas prova prove versuch try trial part partie parte round level step étape etape number numéro numero número nr no. version take payment paiement pago tweet'
); // "test 2": a number that counts nothing
const PLAIN = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{M}'.-]+$/u;
// a wish weighs as much as "thanks" when a name may follow it: "happy birthday Sarah", never "if you can Sarah"
const NAMED =
  /^(?:thank|ty$|(?:very |a )?(?:very )?(?:happy|merry)|love|miss|proud|(?:good|great) (?:morning|afternoon|evening|night|luck)|merci|mille|un (?:grand|immense|énorme) merci|(?:très )?(?:joyeu|bon)|(?:je )?t['’]aime|te (?:quiero|amo)|(?:muy )?feli|buen|mil |much|grazie|buon|ti (?:amo|voglio)|danke|tausend|alles gute|herzlichen|froh|gute|ich liebe|с )/iu;
/** a note in brackets that changes nothing, "(for test purposes)", is read as if it were not there, wherever it stands */
const NOTE = /\(([^()]*)\)|\[([^[\]]*)\]/g;
const harmless = (note, ours) => calm(tokens(note), ours);
/**
 * Do these words, beside a complete order, leave it as it is? Yes only for what is known: courtesy, compliments, a small note ("pizza", "test 2", "#crypto"),
 * a name after thanks or a wish, and a reason ("for the 2 pizzas of yesterday"). Any other word, sign or number: no, and its author is asked.
 * ours: the names that may be repeated (the site, the person paid). before: the words stand in front of the order, where they could be telling a story.
 */
function calm(ts, ours, before = false) {
  if (LATER.test(ts.map((t) => t.v || '$').join(' '))) return false;
  let open = null; // the last word, when a sentence cannot end with it
  const never = (t) =>
    NOT.has(t.v) ||
    STORY.has(t.v) ||
    TWIST.has(t.v) ||
    STOPS.has(t.v) ||
    Object.hasOwn(NETS, t.v) ||
    Object.hasOwn(UNITS, t.v) ||
    EURO.has(t.v) ||
    !PLAIN.test(t.v) ||
    (before && ABOUT.has(t.v));
  const count = (i) => {
    const n = ts[i + 1];
    return (
      /^\d{1,3}$/.test(ts[i].v) &&
      n &&
      n.k === 'word' &&
      !never(n) &&
      !TIMES.has(n.v) &&
      !PEOPLE.has(n.v) &&
      !LINK.has(n.v) &&
      !isTo(n) &&
      !isOn(n) &&
      !isNice(n) &&
      !OF.has(n.v)
    );
  }; // "2 pizzas", never "3 times", "2 days", "3 friends" or "7"
  for (let i = 0; i < ts.length; i += 1) {
    const t = ts[i];
    const p = ts[i - 1];
    const n = ts[i + 1];
    const ends = !n || n.k === 'mark' || n.k === 'nice';
    if (t.k === 'mark') {
      if (open) return false;
      if (t.v === '#') {
        if (!n || n.k !== 'word' || never(n)) return false;
        i += 1;
      } else if (!SOFT.test(t.v)) return false;
      continue;
    }
    if (t.k === 'nice') continue;
    if (t.k === 'at') {
      if (!ours.includes(t.v)) return false;
      open = null;
      continue;
    }
    if (t.k === 'num') {
      open = null;
      if (p && p.k === 'word' && (LABEL.has(p.v) ? /^\d{1,3}$/ : YEAR.has(p.v) ? /^20\d\d$/ : /^$/).test(t.v)) continue;
      if (before || !count(i) || !KIND.has(n.v)) return false;
      continue;
    }
    if (t.k !== 'word') return false;
    const over =
      p && p.k === 'word' && (t.v === 'on' ? /^(?:congrat(?:s|z|ulations)|thx)$/ : t.v === 'with' ? /^(?:luck|thx)$/ : /^$/).test(p.v); // "congrats on the new job", "good luck with your project"
    if (
      (WHY.has(t.v) || (over && !before)) &&
      (!before || (p && /^(?:thanks?|thx|ty|merci|gracias|grazie|danke|obrigad[oa]|спасибо)$/.test(p.v)))
    ) {
      // a reason, up to the next sign. In front of the order, only after thanks: "for beginners: ..." explains
      let k = i + 1;
      if (
        /^p[eo]r$/.test(t.v) &&
        ts[k] &&
        !/^(?:l[aeo]s?|el|il|i|gli|l'.+|un[aeo]?|un'.+|tu[as]?|sus?|mis?|os?|as?|tod[oa]s?|tutt[oa]|cena|pranzo|colazione|ieri|ayer|ser|te|ti|voi|noi|.{2,}[aei]r(?:me|te|nos|lo|la)?)$/.test(
          ts[k].v || ''
        )
      )
        return false; // "per pizza", "por pizza": so much for each one
      let odd = before ? 2 : 0;
      for (; k < ts.length && ts[k].k !== 'mark'; k += 1) {
        const w = ts[k];
        const q = ts[k - 1];
        if (w.k === 'at') {
          if (!ours.includes(w.v)) return false;
          continue;
        }
        if (w.k === 'num') {
          if (!count(k)) return false;
          continue;
        }
        if (
          w.k !== 'word' ||
          never(w) ||
          (ABOUT.has(w.v) && !GLUE.has(w.v) && !SAID.has(w.v)) ||
          (VERBS.has(w.v) && !KIND.has(w.v) && !GLUE.has(w.v)) ||
          ((PEOPLE.has(w.v) || TIMES.has(w.v)) && COUNT.has(q.v))
        )
          return false;
        if (
          !KIND.has(w.v) &&
          !GLUE.has(w.v) &&
          !LINK.has(w.v) &&
          !FRIEND.has(w.v) &&
          !isNice(w) &&
          !TIMES.has(w.v) &&
          !COUNT.has(w.v) &&
          !LABEL.has(w.v)
        ) {
          odd += 1;
          if (odd > 2) return false;
        }
      }
      if (
        k === i + 1 ||
        k > i + 13 ||
        (ts[k - 1].k === 'word' &&
          (LINK.has(ts[k - 1].v) || WHY.has(ts[k - 1].v) || /^(?:first|second|to|with|by|in|at)$/.test(ts[k - 1].v)))
      )
        return false;
      i = k - 1;
      open = null;
      continue;
    }
    if (before && ABOUT.has(t.v)) return false;
    if (isNice(t)) {
      open = null;
      continue;
    }
    if ((before ? TESTS : LABEL).has(t.v) && !never(t)) {
      open = null;
      continue;
    }
    if (KIND.has(t.v) && !never(t)) {
      open = LINK.has(t.v) ? t : null;
      continue;
    } // a word can be kind in one language and a "but" in another: then it asks
    if (
      p &&
      p.k === 'word' &&
      HEAD.has(p.v) &&
      t.up &&
      ends &&
      !never(t) &&
      !VERBS.has(t.v) &&
      !IS.has(t.v) &&
      !TIMES.has(t.v) &&
      !PEOPLE.has(t.v)
    ) {
      open = null;
      continue;
    } // "thanks Sarah"
    return false;
  }
  return !open;
}
// "can you send": an order said politely
const POLITELY = [
  ['can', 'you'],
  ['could', 'you'],
  ['would', 'you'],
  ['will', 'you'],
  ['peux', 'tu'],
  ['tu', 'peux'],
  ['pourrais', 'tu'],
  ['tu', 'pourrais'],
  ['vous', 'pouvez'],
  ['pouvez', 'vous'],
  ['pourriez', 'vous'],
  ['kannst', 'du'],
  ['könntest', 'du'],
  ['peux-tu'],
  ['pourrais-tu'],
  ['pouvez-vous'],
  ['pourriez-vous'],
  ['puedes'],
  ['podrías'],
  ['podrias'],
  ['puoi'],
  ['potresti'],
  ['você', 'pode'],
  ['pode'],
];
const FOR_ME =
  /-(moi|nous|m'en)$|^(envíame|enviame|envíenme|mándame|mandame|págame|pagame|dame|dadme|inviami|mandami|pagami|dammi|gimme|givme|sendme|payme|me-envie|me-manda|envie-me|mande-me|pague-me)$/;
const ME = words('me moi m mí mi mir me. us nous nos noi uns myself');
const TO = words('to à a au para per an al ai alla for pour für aan voor кому для na do'); // "for @alice" counts too
const ON = words(
  'on no sur en su sul sulla auf via in op dans over through por using with chain network mainnet réseau reseau red rete netz the le la il lo el'
);
const POLITE = words(
  'please pls plz hey hi hello yo ok okay thanks thank thx ty now merci stp svp salut bonjour coucou maintenant gracias hola porfa favor ahora grazie ciao adesso bitte danke hallo obrigado obrigada oi пожалуйста спасибо'
);
const STABLE = words('usd dollar dollars dolar dólar dolares dólares dollaro dollari buck bucks доллар доллара долларов');
const UNITS = {
  usdc: 'USDC',
  usdt: 'USDT',
  tether: 'USDT',
  usdg: 'USDG',
  eth: 'ETH',
  ether: 'ETH',
  ethers: 'ETH',
  ethereum: 'ETH',
  bnb: 'BNB',
  pol: 'POL',
  matic: 'POL',
  sol: 'SOL',
  solana: 'SOL',
  btc: 'BTC',
  bitcoin: 'BTC',
  bitcoins: 'BTC',
  sat: 'SATS',
  sats: 'SATS',
  satoshi: 'SATS',
  satoshis: 'SATS',
};
const CJK_UNITS = {
  美元: 'USD',
  美金: 'USD',
  刀: 'USD',
  ドル: 'USD',
  달러: 'USD',
  以太坊: 'ETH',
  以太币: 'ETH',
  比特币: 'BTC',
  索拉纳: 'SOL',
};
const EURO = words('€ eur euro euros');
const NETS = {
  ethereum: 1,
  erc20: 1,
  base: 8453,
  arbitrum: 42161,
  arb: 42161,
  optimism: 10,
  op: 10,
  polygon: 137,
  matic: 137,
  bsc: 56,
  bnb: 56,
  binance: 56,
  bep20: 56,
  robinhood: 4663,
  hood: 4663,
  rh: 4663,
  solana: 501,
  sol: 501,
  spl: 501,
  bitcoin: 20000000000001,
  btc: 20000000000001,
};
/** what the site knows of the official Stock Tokens: (word, written with a $) -> its ticker, or null. See makeStockWords(). */
const SHARES = words(
  'share shares stock stocks action actions acción accion acciones azione azioni aktie aktien ação acao ações acoes token tokens'
);
const OF = words('of de di del von');
const IN = words('in en');
const LOUD = words('arbitrum optimism polygon bsc robinhood erc20 bep20 solana'); // clear without "on"; "base" or "op" are ordinary words

// signs that change nothing to an order. A question mark, quotation marks, a hashtag or a laughing face do: such a post is only "understood"
const CALM = /^(?:[.,!:;…~！。，、]|(?![😂🤣😜🤪😏🙃😅😆😹👉👇👆👈☝➡⬇⬆⬅])\p{Extended_Pictographic})$/u;
// signs that may stand around a complete order: those, brackets, dashes, and any small picture that does not point at something
const SOFT = /^(?:[.,!:;…~！。，、()[\]&^•–—-]|(?![👉👇👆👈☝➡⬇⬆⬅])\p{Extended_Pictographic})$/u;
const POINTS = /^["“”„«»'‘’`´?=+%×*/\\|<>→⇒👉👇👆👈☝➡⬇⬆⬅]$/u; // in front of an order: it is quoted, or shown to others

/** "5", "0.5", "0,5", "1,234.56". "1,000" means one or one thousand: never guessed (it is money). */
function number(s) {
  let t = s;
  if (/^[1-9]\d{0,2},\d{3}$/.test(t)) return null;
  if (/^\d{1,3}(,\d{3})+\.\d+$|^\d{1,3}(,\d{3}){2,}$/.test(t)) t = t.replace(/,/g, '');
  else if (/^\d+,\d+$/.test(t)) t = t.replace(',', '.');
  if (!/^\d{1,15}(\.\d{1,18})?$/.test(t)) return null;
  t = t
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
  return /[1-9]/.test(t) ? t : null;
}

const CUT =
  /@[a-z0-9_]{1,15}(?![a-z0-9_])|\d+(?:[.,]\d+)*|[$€£¥₿]|(?:\p{Script=Latin}|\p{M})+(?:['’.-](?:\p{Script=Latin}|\p{M}|\d)+)*|(?:(?!\p{Script=Latin})\p{L})+|\p{Extended_Pictographic}|[^\s]/giu;
function tokens(text) {
  const t = String(text)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/https?:\/\/\S+/gi, ' ')
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufe0f]/g, '')
    .replace(/erc-20/gi, 'erc20')
    .replace(/bep-20/gi, 'bep20')
    .replace(/\bthank you\b/gi, 'thanks')
    .replace(/(^|[\s$])[.,](?=\d)/g, '$10.')
    .replace(/(^|\s)<3+(?=$|[\s.,!])/g, '$1\u2764'); // ".5" is a half, not five. "<3" is a heart
  const out = [];
  for (const m of t.matchAll(CUT)) {
    const w = m[0].toLowerCase();
    const up = /^\p{Lu}\p{Ll}+$/u.test(m[0]); // written like a name
    if (w[0] === '@' && w.length > 1) out.push({ k: 'at', v: w.slice(1) });
    else if (/^\d/.test(w)) out.push({ k: 'num', v: w });
    else if (w === '$')
      out.push({ k: 'usd', l: /\d/.test(t[m.index - 1] || ''), r: /\p{L}/u.test(t[m.index + 1] || '') }); // "5$ eth" is five dollars, "5 $eth" is five eth
    else if (/^[€£¥₿]$/.test(w)) out.push({ k: 'word', v: w });
    else if (/^\p{Script=Latin}/u.test(w)) out.push({ k: 'word', v: w.replace(/’/g, "'"), up });
    else if (/^\p{L}/u.test(w)) out.push(...cjk(w, up));
    else if (/^\p{Extended_Pictographic}|[\p{P}\p{S}]/u.test(w)) out.push({ k: 'mark', v: w });
    else out.push({ k: 'word', v: w });
  }
  return out;
}
// Chinese, Japanese and Korean put no space between words: cut on the ones we know, longest first. Cyrillic words stay whole.
const KNOWN = [
  ...CJK_VERBS.map((v) => [v, 'verb']),
  ...CJK_POLITE.map((v) => [v, 'nice']),
  ...Object.keys(CJK_UNITS).map((v) => [v, 'unit']),
  ...CJK_TO.map((v) => [v, 'to']),
  ['我', 'me'],
  ['不要', 'not'],
  ['不', 'not'],
  ['别', 'not'],
  ['如果', 'not'],
].sort((a, b) => b[0].length - a[0].length);
function cjk(w, up) {
  if (/\p{Script=Cyrillic}/u.test(w)) return [{ k: 'word', v: w, up }];
  const out = [];
  let i = 0;
  let odd = '';
  while (i < w.length) {
    const hit = KNOWN.find(([v]) => w.startsWith(v, i));
    if (hit) {
      if (odd) {
        out.push({ k: 'word', v: odd });
        odd = '';
      }
      out.push({ k: hit[1], v: hit[0] });
      i += hit[0].length;
    } else {
      odd += w[i];
      i += 1;
    }
  }
  if (odd) out.push({ k: 'word', v: odd });
  return out;
}

const isVerb = (t) => t && (t.k === 'verb' || (t.k === 'word' && VERBS.has(t.v)));
const isTo = (t) => t && (t.k === 'to' || (t.k === 'word' && TO.has(t.v)) || (t.k === 'verb' && /给$/.test(t.v)));
const isOn = (t) => t && (t.k === 'to' || (t.k === 'word' && ON.has(t.v)));
const isNice = (t) => t && (t.k === 'mark' || t.k === 'nice' || (t.k === 'word' && POLITE.has(t.v)));

/**
 * every "number + unit" (or "$ + number") of the post: [{ from, to, n, unit, worth }]. worth: so many dollars of that coin ("$5 of ETH").
 * A stock can be written "nvda", "$nvda", "nvidia", "shares of nvidia", "nvda stock".
 */
function amounts(ts, stocks) {
  const out = [];
  const isWord = (t, set) => !!t && t.k === 'word' && set.has(t.v);
  const coin = (t, cash) => {
    if (!t) return null;
    if (t.k === 'unit') return CJK_UNITS[t.v];
    if (t.k !== 'word') return null;
    if (STABLE.has(t.v)) return cash ? null : 'USD';
    if (EURO.has(t.v)) return 'EUR';
    return Object.hasOwn(UNITS, t.v) ? UNITS[t.v] : stocks ? stocks(t.v.replace(/^d'/, ''), cash) : null;
  };
  const thing = (i) => {
    let k = i;
    if (isWord(ts[k], SHARES)) {
      k += 1;
      if (isWord(ts[k], OF)) k += 1;
    }
    let cash = false;
    if (ts[k] && ts[k].k === 'usd' && ts[k].r && !ts[k].l) {
      cash = true;
      k += 1;
    }
    const unit = coin(ts[k], cash);
    if (!unit || unit === 'USD' || unit === 'EUR') return null;
    return { unit, to: isWord(ts[k + 1], SHARES) ? k + 1 : k, name: ts[k].v };
  };
  for (let i = 0; i < ts.length; i += 1) {
    if (ts[i].k !== 'num') continue;
    const before = ts[i - 1];
    const a = ts[i + 1];
    let from = i;
    let to = i;
    let unit = null;
    let worth = false;
    if (before && before.k === 'usd') {
      from = i - 1;
      unit = 'USD';
      if (coin(a) === 'USD') to = i + 1;
    } else if (isWord(before, EURO)) {
      from = i - 1;
      unit = 'EUR';
    } else if (a && a.k === 'usd' && !(a.r && !a.l)) {
      unit = a.l && a.r ? '?' : 'USD';
      to = i + 1;
    } // "5$eth" can be read both ways: never guessed
    else if (coin(a) === 'USD' || coin(a) === 'EUR') {
      unit = coin(a);
      to = i + 1;
    } else {
      const t = thing(i + 1);
      if (t) {
        unit = t.unit;
        to = t.to;
      } else if (a && (a.k === 'usd' || (a.k === 'word' && !isTo(a) && !isOn(a) && !isNice(a) && /^[a-z0-9.]{2,12}$/.test(a.v)))) {
        unit = '?';
        to = i + 1;
      }
    }
    if (unit === 'USD') {
      // "$5 usdc" is 5 USDC. "$5 of eth", "$5 worth of nvda", "$5 eth": so many dollars of it, at the price of the moment
      let k = to + 1;
      let said = false;
      if (ts[k] && ts[k].v === 'worth') {
        said = true;
        k += 1;
      }
      if (isWord(ts[k], OF)) {
        said = true;
        k += 1;
      } else if (!said && isWord(ts[k], IN)) k += 1;
      const t = thing(k);
      const named = t && k > to + 1 && !said && Object.hasOwn(NETS, t.name) && !/^(sol|btc|bitcoin|bitcoins|bnb|matic)$/.test(t.name); // "in solana" is the network, "in sol" the coin
      if (t && !named) {
        unit = t.unit;
        to = t.to;
        worth = !/^USD[CTG]$/.test(unit);
      }
    }
    if (unit) out.push({ from, to, n: ts[i].v, unit, worth });
  }
  return out;
}
/** the network named after "on", or a name nobody uses for anything else: { from, to, id } */
function network(ts, skip) {
  for (let i = 0; i < ts.length; i += 1) {
    if (ts[i].k !== 'word' || !Object.hasOwn(NETS, ts[i].v) || skip(i)) continue;
    let from = i;
    let to = i;
    while (from > 0 && isOn(ts[from - 1]) && !skip(from - 1)) from -= 1;
    if (from === i && !LOUD.has(ts[i].v)) continue;
    while (ts[to + 1] && ts[to + 1].k === 'word' && /^(chain|network|mainnet|one|smart|pos|netz|rete|red|réseau)$/.test(ts[to + 1].v))
      to += 1;
    return { from, to, id: NETS[ts[i].v] };
  }
  return null;
}

/**
 * post: as X gives it. bot: { id, handle }. Returns
 *   { kind: 'pay', amount, unit, worth, net, to: { id, handle }, strict, whole, parent }   parent: the person is the author of the post answered
 *                                                                              worth: `amount` is in dollars, to be paid in `unit`
 *   { kind: 'unclear', why }   an order we could not read: why = amount | money | euro | who | several | self | bot
 *   { kind: 'none' }           not an order
 */
function read(post, bot, { stocks = null } = {}) {
  const none = { kind: 'none' };
  const refs = Array.isArray(post.referenced_tweets) ? post.referenced_tweets : [];
  if (String(post.author_id) === String(bot.id) || refs.some((r) => r && r.type === 'retweeted') || /^\s*rt @/i.test(post.text))
    return none;
  const me = String(bot.handle).toLowerCase();
  const ids = new Map();
  for (const m of (post.entities || {}).mentions || [])
    if (m && typeof m.username === 'string') ids.set(m.username.toLowerCase(), { id: m.id ? String(m.id) : null, handle: m.username });
  if (String(post.text).length > 30_000) return none;
  const easy = String(post.text)
    .normalize('NFC')
    .replace(WISHES, (m) => (NAMED.test(m) ? ' thx ' : ' '));
  const text = easy.replace(NOTE, (m, a, b) => (harmless(a === undefined ? b : a, [me]) ? ' ' : m));
  const ts = tokens(text);
  if (ts.length > 120) return none;
  const answer = refs.some((r) => r && r.type === 'replied_to') && post.in_reply_to_user_id ? String(post.in_reply_to_user_id) : null;
  // the mentions X puts in front of an answer, and those typed first
  let lead = 0;
  while (lead < ts.length && (ts[lead].k === 'at' || isNice(ts[lead]))) lead += 1;
  const verbAt = ts.findIndex(isVerb);
  const list = amounts(ts, stocks);
  const said = ts.slice(lead);
  if (
    said.some((t, i) =>
      t.v === 'no' && said[i + 1] && Object.hasOwn(NETS, said[i + 1].v) ? false : t.k === 'not' || (t.k === 'word' && NOT.has(t.v))
    )
  )
    return none; // "don't send", "if she wins, send": not an order for now
  const tale = ts.findIndex((t, i) => i >= lead && t.k === 'word' && STORY.has(t.v));
  if (tale >= 0 && !isVerb(ts[lead])) return none; // "I sent 5 $ to @alice"
  if (!list.length) {
    // an order without a readable amount, only when it starts like one
    return tale < 0 && isVerb(ts[lead]) && ts.some((t) => t.k === 'at' && t.v !== me) ? { kind: 'unclear', why: 'amount' } : none;
  }
  if (said.some((t) => t.k === 'word' && FOR_ME.test(t.v))) return none;
  if (verbAt >= 0) {
    const n = ts[verbAt + 1];
    if (n && (n.k === 'me' || (n.k === 'word' && ME.has(n.v)))) return none;
  } // "send me 5 $" asks for money
  const intent = verbAt >= 0;
  const bad = (why) => (intent && tale < 0 ? { kind: 'unclear', why } : none);
  const sure = list.filter((a) => a.unit !== '?');
  const noted = list.length > 1 && sure.length === 1 && list.every((a) => a === sure[0] || a.from > sure[0].to); // "send 5 $ to @alice for 2 pizzas"
  if ((list.length > 1 && !noted) || /\p{No}|[^\d\s$][.,]\d/u.test(post.text)) return bad('amount'); // "5\u00b2" looks like 5 and reads like 52; "x.5" is neither 5 nor a half
  const am = noted ? sure[0] : list[0];
  const inAmount = (i) => i >= am.from && i <= am.to;
  const n = number(am.n);
  if (n === null) return bad('amount');
  const net = network(ts, inAmount);
  if (am.unit === 'EUR') return bad('euro');
  if (am.unit === '?') return bad('money');

  const inNet = (i) => net && i >= net.from && i <= net.to;
  const bare = !answer && ts.every((t, i) => t.k === 'at' || inAmount(i) || inNet(i) || isNice(t)); // "@fortwalletapp @alice 5$": only an amount and a person
  // who: the person named after the order or right beside the amount; else the author of the post answered
  const start = intent ? Math.min(verbAt, am.from) : am.from;
  const people = (from) => {
    const s = new Map();
    ts.forEach((t, i) => {
      if (t.k === 'at' && t.v !== me && i >= from) s.set(t.v, i);
    });
    return s;
  };
  const after = people(start);
  let who = null;
  let at = -1;
  let parent = false;
  let linked = intent || bare;
  if (after.size > 1) return bad('several');
  if (after.size === 1) {
    [[who, at]] = [...after];
    if (isTo(ts[at - 1]) || at === am.to + 1 || at === am.from - 1) linked = true;
  } else if (answer && answer !== String(bot.id)) parent = true;
  else {
    const before = people(0);
    if (before.size !== 1 || !(intent || bare)) return bad(before.size > 1 ? 'several' : 'who');
    [[who, at]] = [...before];
  }
  if (!linked && !parent) return none;
  if (parent && !intent) return none;
  if (tale >= 0 && tale <= Math.max(am.to, at)) return none; // "send 5 $ to @alice for what I owe you" is an order, and its last words make it a question
  let to; // only people X itself recognised in the post: a look-alike letter in a name is never searched for
  if (parent) {
    to = [...ids.values()].find((x) => x.id === answer);
    if (!to) return bad('who');
  } else {
    if (!ids.has(who)) return bad('who');
    to = ids.get(who);
  }
  if (to.id && to.id === String(post.author_id)) return bad('self');
  if (to.id === String(bot.id) || to.handle.toLowerCase() === me) return bad('bot');

  // clear: [mentions, polite words] VERB amount (to) @person (on network) [polite words], or VERB (to) @person amount, or in an answer VERB amount
  const used = (i) =>
    i < lead ||
    i === lead ||
    inAmount(i) ||
    i === at ||
    inNet(i) ||
    (i === at - 1 && isTo(ts[i])) ||
    (i > lead && isNice(ts[i])) ||
    (ts[i].k === 'at' && ts[i].v === me);
  const order = parent
    ? am.from === lead + 1
    : at > lead && (am.from === lead + 1 ? at === am.to + 1 || (at === am.to + 2 && isTo(ts[am.to + 1])) : am.from === at + 1);
  const others = parent && ts.slice(0, lead).some((t) => t.k === 'at' && t.v !== me && t.v !== to.handle.toLowerCase()); // several people in front: which one?
  const doubt =
    /(?:…|\.\.\.)$/.test(
      String(post.text)
        .replace(/https?:\/\/\S*/gi, ' ')
        .trimEnd()
    ) /* X cut a long post: we did not read its end. The links go first, on their own: one expression for both took for ever on a post made for that */ ||
    /^[1-9]\d{0,2}\.\d{3}$/.test(am.n) /* 1.500: one and a half, or 1500 for some */ ||
    others;
  const strict =
    !doubt &&
    text === String(post.text).normalize('NFC') &&
    isVerb(ts[lead]) &&
    order &&
    ts.every((t, i) => used(i) && (t.k !== 'mark' || CALM.test(t.v))) &&
    ts.slice(0, lead).some((t) => t.k === 'at' && t.v === me);
  return {
    kind: 'pay',
    amount: n,
    unit: am.unit,
    worth: am.worth,
    net: net ? net.id : null,
    to,
    strict,
    whole:
      strict ||
      (!doubt && verbAt >= 0 && surrounded(ts, { verbAt, lead, am, at: parent ? -1 : at, net, me, who: to.handle.toLowerCase(), parent })),
    parent,
  };
}
/** Is the order in one piece, and do the words around it leave it as it is? */
function surrounded(ts, { verbAt, lead, am, at, net, me, who, parent }) {
  const end = Math.max(am.to, at, net ? net.to : -1);
  if (am.from < verbAt || (!parent && at < verbAt) || (net && net.from < verbAt)) return false;
  const word = (t, set) => t.k === 'word' && set.has(t.v);
  // inside: only the order itself, and "to my friend"
  for (let i = verbAt + 1; i <= end; i += 1) {
    const t = ts[i];
    if ((i >= am.from && i <= am.to) || i === at || (net && i >= net.from && i <= net.to) || (t.k === 'at' && t.v === me)) continue;
    if (t.k === 'mark' ? CALM.test(t.v) : isNice(t) || (parent ? word(t, THEM) : i < at && (isTo(t) || word(t, FRIEND)))) continue;
    return false;
  }
  // before: nothing, or a sentence of its own, or our name right before the verb
  let i = verbAt - 1;
  let j = i;
  while (isNice(ts[j])) j -= 1;
  const polite = POLITELY.find((p) =>
    p.every((w, k) => {
      const t = ts[j - (p.length - 1 - k)];
      return t && t.k === 'word' && t.v === w;
    })
  );
  if (polite) i = j - polite.length;
  let free = false;
  let colon = false;
  for (; i >= 0; i -= 1) {
    const t = ts[i];
    if (t.k === 'at' && (t.v === me || t.v === who || i < lead)) {
      if (t.v === me) free = true;
    } else if (isNice(t)) {
      if (t.k === 'mark' && (/^[.!;,:…)\]]$/.test(t.v) || /\p{Extended_Pictographic}/u.test(t.v))) free = true;
      if (t.k === 'mark' && POINTS.test(t.v)) return false;
      if (/^[:：]$/.test(t.v || '')) colon = true;
    } else break;
  }
  const talk = ts.slice(0, i + 1);
  if (talk.length && (!free || !calm(talk, [me, who], true))) return false;
  const last = talk[talk.length - 1];
  const label = last && (last.k === 'num' ? talk[talk.length - 2] : last);
  if (colon && last && !(label && label.k === 'word' && TESTS.has(label.v))) return false; // "Thanks for the trick: @fortwalletapp send ..." shows an order; "Test 1: ..." gives one
  // after: courtesy, a small note, a reason. Nothing else
  const rest = ts.slice(end + 1);
  const first = rest.find((t) => t.k !== 'mark');
  return !(first && word(first, IS)) && calm(rest, [me, who]);
}
// Someone who no longer wants our answers ("@fortwalletapp stop"), or wants them back ("@fortwalletapp start"). X asks every automated account to obey at once.
const STOP = words(
  'stop unsubscribe optout arrête arrete arrêtez arretez arrêter stoppe désabonner basta para parar detente smetti smettila fermati aufhören stopp halt 停止 退订 やめて 停止して 그만 стоп'
);
const TALK = words(
  'answer answering answers reply replying replies mention mentioning mentions tag tagging tags contact contacting message messaging bother bothering respond responding ping pinging write writing'
); // after "don't"
function wish(post, bot) {
  if (
    String(post.author_id) === String(bot.id) ||
    (Array.isArray(post.referenced_tweets) ? post.referenced_tweets : []).some((r) => r && r.type === 'retweeted') ||
    /^\s*rt @/i.test(post.text)
  )
    return null;
  const me = String(bot.handle).toLowerCase();
  if (
    !((post.entities || {}).mentions || []).some((m) => m && (String(m.id) === String(bot.id) || String(m.username).toLowerCase() === me))
  )
    return null;
  const w = tokens(post.text).filter((t) => t.k !== 'at' && !isNice(t));
  if (!w.length || w.length > 7 || w.some((t) => t.k === 'num' || t.k === 'usd')) return null;
  const v = w.map((t) => t.v);
  if (STOP.has(v[0]) && v[1] !== 'loss') return 'stop';
  if (v[0] === 'opt' && v[1] === 'out') return 'stop';
  if (v[0] === 'leave' && v[1] === 'me' && v[2] === 'alone') return 'stop';
  if (
    (/^(don't|dont)$/.test(v[0]) && TALK.has(v[1])) ||
    (v[0] === 'do' && v[1] === 'not' && TALK.has(v[2])) ||
    (v[0] === 'never' && TALK.has(v[1]))
  )
    return 'stop';
  return v.length === 1 && /^(start|resume|unstop)$/.test(v[0]) ? 'start' : null;
}
/** is our name typed or added, and is this a post to read at all? The same question for the three readers below */
function forUs(post, bot) {
  return (
    !(
      String(post.author_id) === String(bot.id) ||
      (Array.isArray(post.referenced_tweets) ? post.referenced_tweets : []).some((r) => r && r.type === 'retweeted') ||
      /^\s*rt @/i.test(post.text)
    ) &&
    ((post.entities || {}).mentions || []).some(
      (m) => m && (String(m.id) === String(bot.id) || String(m.username).toLowerCase() === String(bot.handle).toLowerCase())
    )
  );
}

// "@fortwalletapp check", under a post that sells a token: is it a trap? (lib/tokencheck.js). A few words only: a sentence that merely holds "check" is not a question for us.
const CHECK = words(
  'check checks scan verify test analyse analyze inspect honeypot rugcheck vérifie verifie vérifier verifier analyser scanne verifica verificar comprueba comprobar revisa analiza analizar controlla controllare analizza prüfe pruefe prüfen verifique проверь проверить 检查 检测 查 查一下 查询 確認 チェック 확인 체크'
);
const TRAP = words(
  'trap scam scams rug rugpull honeypot legit safe arnaque piège piege fiable sûr estafa trampa seguro truffa trappola sicuro betrug falle sicher golpe confiável развод скам 骗局 蜜罐 安全吗 貔貅'
);
const ELSE = words(
  'out my your our his her their inbox dm dms mail email balance account profile bio link website site app back mate payment mon ma mes ton ta tes votre notre mi tu su mio tuo'
); // "check out", "check my balance"
const ASKING = words(
  "is this it that token coin ca contract a the an one est ce que cette c'est un une es esto este esta è questo questa un'altra ist das der die"
);
function asksCheck(post, bot) {
  if (!forUs(post, bot) || String(post.text).length > 4000) return false;
  const text = String(post.text)
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/(?<![0-9a-zA-Z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9a-zA-Z])/g, ' ')
    .replace(/[$#]\p{L}[\p{L}\d_]{0,20}/gu, ' ');
  const all = tokens(text);
  if (all.some((t) => t.k === 'num' || t.k === 'usd')) return false;
  const w = all.filter((t) => t.k !== 'at' && !isNice(t)).map((t) => t.v);
  if (!w.length || w.length > 8 || w.some((x) => NOT.has(x) || VERBS.has(x))) return false;
  if (CHECK.has(w[0])) return !(w[1] && ELSE.has(w[1]));
  return (
    w.length <= 6 &&
    w.some((x) => TRAP.has(x)) &&
    (/[?？]/.test(text) || w.length === 1) &&
    w.every((x) => TRAP.has(x) || CHECK.has(x) || ASKING.has(x))
  );
}

// "$PEPE", "what do you think of $WIF?", "analyse BONK", or an address alone: someone asks about a token (lib/analysis.js). -> { names, strict } or null
//   bare: nothing but the name or the address. strict: an order ("check", "analyse"). Otherwise it is a question, and in a conversation our name must have been typed by its author
const OPINION = words(
  'analysis analyses análisis analisis analisi análise details think opinion opinions thoughts thought view views take about info infos information details detail dyor rate rating score mark review audit audited stats stat chart price prices mcap marketcap cap liquidity holders volume tell explain know good bad solid worth risky risk risks bullish bearish gem buy invest avis penses pense penser dis parle détails détail details note prix cours achat acheter opinión opinion opinas piensas piensa detalles precio riesgo vale comprar parere pensi pensa dettagli prezzo rischio comprare meinung preis risiko opinião acha preço comprar 分析 怎么样 怎麼樣 如何 价格 價格 看法 评价 評價 风险 風險 好吗 好嗎 能买吗 介绍 цена мнение анализ'
);
const NONAME = words(
  'token coin coins tokens crypto one this that them these those it please wallet address contract ca chain network price chart now today new safe scam rug trap and or for with from here there more full complete quick deep'
); // after "check": never a name
const DENY = words("don't dont not never no nicht kein nunca jamais mai 别 不要 won't wont can't cant cannot stop cancel annule");
const ASKME = /\b(give|tell|show|send)\s+(me|us)\b/gi;
const cashtags = (text) =>
  [...new Set([...String(text).matchAll(/(?<![\w$])\$([A-Za-z][A-Za-z0-9]{1,11})(?![A-Za-z0-9_])/g)].map((m) => m[1].toUpperCase()))].slice(
    0,
    6
  );
function asksToken(post, bot) {
  if (!forUs(post, bot) || String(post.text).length > 4000) return null;
  const raw = String(post.text)
    .normalize('NFC')
    .replace(/https?:\/\/\S+/gi, ' ');
  const names = cashtags(raw);
  const bare = raw.replace(/(?<![0-9a-zA-Z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9a-zA-Z])/g, ' ');
  const has = bare !== raw || names.length === 1;
  const all = tokens(bare.replace(/[$#]\p{L}[\p{L}\d_]{0,20}/gu, ' ').replace(ASKME, ' '));
  const w = all.filter((t) => t.k !== 'at' && !isNice(t)).map((t) => t.v);
  if (asksCheck(post, bot)) {
    const one =
      !names.length &&
      w.length === 2 &&
      CHECK.has(w[0]) &&
      /^[a-z][a-z0-9]{1,9}$/.test(w[1]) &&
      !NONAME.has(w[1]) &&
      !ELSE.has(w[1]) &&
      !ASKING.has(w[1]) &&
      !TRAP.has(w[1]) &&
      !CHECK.has(w[1])
        ? w[1].toUpperCase()
        : null;
    return { names: one ? [one] : names, strict: true };
  }
  if (
    !has ||
    all.some((t) => t.k === 'num' || t.k === 'usd') ||
    w.length > 14 ||
    w.some((x) => DENY.has(x) || VERBS.has(x) || STORY.has(x))
  )
    return null;
  const question = /[?？]/.test(raw) || w.some((x) => OPINION.has(x) || CHECK.has(x) || TRAP.has(x));
  return question ? { names, strict: false } : w.length ? null : { names, strict: false, bare: true };
}

// "@fortwalletapp drop 20 USDC for 10 people": an envelope (lib/xpay/drops.js). It only prepares: its author always confirms in the wallet
const DROP = words(
  'drop drops airdrop giveaway envelope envelopes redpacket lâche lache lâcher largue distribue distribuer enveloppe reparte repartir reparto sobre sorteo regalo lancia distribuisci distribuire busta 红包 发红包 撒 撒钱 空投'
);
const PERSON = words(
  'people persons person ppl followers follower friends users winners winner accounts wallets replies personnes personne gens amis abonnés gagnants personas persona gente amigos seguidores ganadores persone amici vincitori 人 个人 個人 位 名'
);
const LUCKY = words('lucky luck random surprise hasard surprises suerte sorpresa azar fortuna sorte caso 手气 拼手气 运气 随机');
const FIRST = words('first premiers premières premieres primeros primeras primi prime 前');
function asksDrop(post, bot) {
  if (!forUs(post, bot) || String(post.text).length > 4000 || (post.referenced_tweets || []).some((r) => r && r.type === 'replied_to'))
    return null;
  const me = String(bot.handle).toLowerCase();
  const text = String(post.text)
    .normalize('NFC')
    .replace(/([\d])(人|个人|個人|位|名)/g, '$1 人 ')
    .replace(/(红包|空投|撒钱|撒)(?=\S)/g, '$1 ')
    .replace(/([给前])(?=\d)/g, ' $1 ');
  const ts = tokens(text);
  if (ts.length > 80) return null;
  const said = ts.filter((t) => !(t.k === 'at' && t.v === me));
  const start = said.findIndex((t) => !isNice(t) && !(t.k === 'word' && /^(a|an|un|une|una|gm|big|new)$/.test(t.v)));
  if (start < 0 || said[start].k !== 'word' || !DROP.has(said[start].v)) return null;
  if (said.some((t) => t.k === 'not' || (t.k === 'word' && (NOT.has(t.v) || STORY.has(t.v))))) return null;
  const list = amounts(ts, null);
  const people = [];
  ts.forEach((t, i) => {
    if (t.k !== 'num') return;
    const n = ts[i + 1];
    const n2 = ts[i + 2];
    const p = ts[i - 1];
    if (
      (n && n.k === 'word' && PERSON.has(n.v)) ||
      (n &&
        n2 &&
        n.k === 'word' &&
        n2.k === 'word' &&
        (FIRST.has(n.v) || /^(lucky|random|first|new|premiers?)$/.test(n.v)) &&
        PERSON.has(n2.v)) ||
      (p && p.k === 'word' && FIRST.has(p.v)) ||
      (n && n.k === 'word' && FIRST.has(n.v))
    )
      people.push(i);
  });
  const money = list.filter((a) => a.unit !== '?' && !people.some((i) => i >= a.from && i <= a.to));
  if (!money.length && !people.length) return null;
  if (money.length !== 1 || people.length !== 1 || ts.filter((t) => t.k === 'num').length !== 2 || /\p{No}|[^\d\s$][.,]\d/u.test(post.text))
    return { why: 'dropwords' };
  const [a] = money;
  const amount = number(a.n);
  if (amount === null) return { why: 'dropwords' };
  if (a.unit === 'EUR') return { why: 'euro' };
  const net = network(ts, (i) => i >= a.from && i <= a.to);
  return {
    amount,
    unit: a.unit,
    worth: !!a.worth,
    net: net ? net.id : null,
    people: Number(ts[people[0]].v),
    lucky: said.some((t, i) => t.k === 'word' && LUCKY.has(t.v) && !(said[i + 1] && said[i + 1].k === 'word' && PERSON.has(said[i + 1].v))),
  }; // "10 lucky people" are people; "10 people, lucky" is a way to share
}
module.exports = { asksCheck, asksToken, cashtags, asksDrop, read, wish, tokens, number, TWIST, ABOUT, NOT, STORY };
