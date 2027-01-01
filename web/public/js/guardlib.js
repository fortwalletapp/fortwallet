'use strict';
// Fort Guard, the watcher of the chat: its rules, the same ones on this server for the public room (lib/guard.js) and on the device for the private messages, which nobody but the two people can
// read (public/js/world/talk.js). A chat inside a wallet is where thieves come first, so the rules look for how they work, in the five languages that one hears here:
//   block  - never published, only the sender sees why: secret words and keys. In the pages they do not even leave the device
//   remove - replaced by a notice that says why: fake support, links, "write to me on Telegram", "send 1 and get 2", sure gains, insults, the same thing again and again
//   publish - fine
// Letters of other alphabets, invisible characters and "dot com" are read for what they mean.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWGuard = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const EN = new Set(
    'abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve acid acoustic acquire across act action actor actress actual adapt add addict address adjust admit adult advance advice aerobic affair afford afraid again age agent agree ahead aim air airport aisle alarm album alcohol alert alien all alley allow almost alone alpha already also alter always amateur amazing among amount amused analyst anchor ancient anger angle angry animal ankle announce annual another answer antenna antique anxiety any apart apology appear apple approve april arch arctic area arena argue arm armed armor army around arrange arrest arrive arrow art artefact artist artwork ask aspect assault asset assist assume asthma athlete atom attack attend attitude attract auction audit august aunt author auto autumn average avocado avoid awake aware away awesome awful awkward axis baby bachelor bacon badge bag balance balcony ball bamboo banana banner bar barely bargain barrel base basic basket battle beach bean beauty because become beef before begin behave behind believe below belt bench benefit best betray better between beyond bicycle bid bike bind biology bird birth bitter black blade blame blanket blast bleak bless blind blood blossom blouse blue blur blush board boat body boil bomb bone bonus book boost border boring borrow boss bottom bounce box boy bracket brain brand brass brave bread breeze brick bridge brief bright bring brisk broccoli broken bronze broom brother brown brush bubble buddy budget buffalo build bulb bulk bullet bundle bunker burden burger burst bus business busy butter buyer buzz cabbage cabin cable cactus cage cake call calm camera camp can canal cancel candy cannon canoe canvas canyon capable capital captain car carbon card cargo carpet carry cart case cash casino castle casual cat catalog catch category cattle caught cause caution cave ceiling celery cement census century cereal certain chair chalk champion change chaos chapter charge chase chat cheap check cheese chef cherry chest chicken chief child chimney choice choose chronic chuckle chunk churn cigar cinnamon circle citizen city civil claim clap clarify claw clay clean clerk clever click client cliff climb clinic clip clock clog close cloth cloud clown club clump cluster clutch coach coast coconut code coffee coil coin collect color column combine come comfort comic common company concert conduct confirm congress connect consider control convince cook cool copper copy coral core corn correct cost cotton couch country couple course cousin cover coyote crack cradle craft cram crane crash crater crawl crazy cream credit creek crew cricket crime crisp critic crop cross crouch crowd crucial cruel cruise crumble crunch crush cry crystal cube culture cup cupboard curious current curtain curve cushion custom cute cycle dad damage damp dance danger daring dash daughter dawn day deal debate debris decade december decide decline decorate decrease deer defense define defy degree delay deliver demand demise denial dentist deny depart depend deposit depth deputy derive describe desert design desk despair destroy detail detect develop device devote diagram dial diamond diary dice diesel diet differ digital dignity dilemma dinner dinosaur direct dirt disagree discover disease dish dismiss disorder display distance divert divide divorce dizzy doctor document dog doll dolphin domain donate donkey donor door dose double dove draft dragon drama drastic draw dream dress drift drill drink drip drive drop drum dry duck dumb dune during dust dutch duty dwarf dynamic eager eagle early earn earth easily east easy echo ecology economy edge edit educate effort egg eight either elbow elder electric elegant element elephant elevator elite else embark embody embrace emerge emotion employ empower empty enable enact end endless endorse enemy energy enforce engage engine enhance enjoy enlist enough enrich enroll ensure enter entire entry envelope episode equal equip era erase erode erosion error erupt escape essay essence estate eternal ethics evidence evil evoke evolve exact example excess exchange excite exclude excuse execute exercise exhaust exhibit exile exist exit exotic expand expect expire explain expose express extend extra eye eyebrow fabric face faculty fade faint faith fall false fame family famous fan fancy fantasy farm fashion fat fatal father fatigue fault favorite feature february federal fee feed feel female fence festival fetch fever few fiber fiction field figure file film filter final find fine finger finish fire firm first fiscal fish fit fitness fix flag flame flash flat flavor flee flight flip float flock floor flower fluid flush fly foam focus fog foil fold follow food foot force forest forget fork fortune forum forward fossil foster found fox fragile frame frequent fresh friend fringe frog front frost frown frozen fruit fuel fun funny furnace fury future gadget gain galaxy gallery game gap garage garbage garden garlic garment gas gasp gate gather gauge gaze general genius genre gentle genuine gesture ghost giant gift giggle ginger giraffe girl give glad glance glare glass glide glimpse globe gloom glory glove glow glue goat goddess gold good goose gorilla gospel gossip govern gown grab grace grain grant grape grass gravity great green grid grief grit grocery group grow grunt guard guess guide guilt guitar gun gym habit hair half hammer hamster hand happy harbor hard harsh harvest hat have hawk hazard head health heart heavy hedgehog height hello helmet help hen hero hidden high hill hint hip hire history hobby hockey hold hole holiday hollow home honey hood hope horn horror horse hospital host hotel hour hover hub huge human humble humor hundred hungry hunt hurdle hurry hurt husband hybrid ice icon idea identify idle ignore ill illegal illness image imitate immense immune impact impose improve impulse inch include income increase index indicate indoor industry infant inflict inform inhale inherit initial inject injury inmate inner innocent input inquiry insane insect inside inspire install intact interest into invest invite involve iron island isolate issue item ivory jacket jaguar jar jazz jealous jeans jelly jewel job join joke journey joy judge juice jump jungle junior junk just kangaroo keen keep ketchup key kick kid kidney kind kingdom kiss kit kitchen kite kitten kiwi knee knife knock know lab label labor ladder lady lake lamp language laptop large later latin laugh laundry lava law lawn lawsuit layer lazy leader leaf learn leave lecture left leg legal legend leisure lemon lend length lens leopard lesson letter level liar liberty library license life lift light like limb limit link lion liquid list little live lizard load loan lobster local lock logic lonely long loop lottery loud lounge love loyal lucky luggage lumber lunar lunch luxury lyrics machine mad magic magnet maid mail main major make mammal man manage mandate mango mansion manual maple marble march margin marine market marriage mask mass master match material math matrix matter maximum maze meadow mean measure meat mechanic medal media melody melt member memory mention menu mercy merge merit merry mesh message metal method middle midnight milk million mimic mind minimum minor minute miracle mirror misery miss mistake mix mixed mixture mobile model modify mom moment monitor monkey monster month moon moral more morning mosquito mother motion motor mountain mouse move movie much muffin mule multiply muscle museum mushroom music must mutual myself mystery myth naive name napkin narrow nasty nation nature near neck need negative neglect neither nephew nerve nest net network neutral never news next nice night noble noise nominee noodle normal north nose notable note nothing notice novel now nuclear number nurse nut oak obey object oblige obscure observe obtain obvious occur ocean october odor off offer office often oil okay old olive olympic omit once one onion online only open opera opinion oppose option orange orbit orchard order ordinary organ orient original orphan ostrich other outdoor outer output outside oval oven over own owner oxygen oyster ozone pact paddle page pair palace palm panda panel panic panther paper parade parent park parrot party pass patch path patient patrol pattern pause pave payment peace peanut pear peasant pelican pen penalty pencil people pepper perfect permit person pet phone photo phrase physical piano picnic picture piece pig pigeon pill pilot pink pioneer pipe pistol pitch pizza place planet plastic plate play please pledge pluck plug plunge poem poet point polar pole police pond pony pool popular portion position possible post potato pottery poverty powder power practice praise predict prefer prepare present pretty prevent price pride primary print priority prison private prize problem process produce profit program project promote proof property prosper protect proud provide public pudding pull pulp pulse pumpkin punch pupil puppy purchase purity purpose purse push put puzzle pyramid quality quantum quarter question quick quit quiz quote rabbit raccoon race rack radar radio rail rain raise rally ramp ranch random range rapid rare rate rather raven raw razor ready real reason rebel rebuild recall receive recipe record recycle reduce reflect reform refuse region regret regular reject relax release relief rely remain remember remind remove render renew rent reopen repair repeat replace report require rescue resemble resist resource response result retire retreat return reunion reveal review reward rhythm rib ribbon rice rich ride ridge rifle right rigid ring riot ripple risk ritual rival river road roast robot robust rocket romance roof rookie room rose rotate rough round route royal rubber rude rug rule run runway rural sad saddle sadness safe sail salad salmon salon salt salute same sample sand satisfy satoshi sauce sausage save say scale scan scare scatter scene scheme school science scissors scorpion scout scrap screen script scrub sea search season seat second secret section security seed seek segment select sell seminar senior sense sentence series service session settle setup seven shadow shaft shallow share shed shell sheriff shield shift shine ship shiver shock shoe shoot shop short shoulder shove shrimp shrug shuffle shy sibling sick side siege sight sign silent silk silly silver similar simple since sing siren sister situate six size skate sketch ski skill skin skirt skull slab slam sleep slender slice slide slight slim slogan slot slow slush small smart smile smoke smooth snack snake snap sniff snow soap soccer social sock soda soft solar soldier solid solution solve someone song soon sorry sort soul sound soup source south space spare spatial spawn speak special speed spell spend sphere spice spider spike spin spirit split spoil sponsor spoon sport spot spray spread spring spy square squeeze squirrel stable stadium staff stage stairs stamp stand start state stay steak steel stem step stereo stick still sting stock stomach stone stool story stove strategy street strike strong struggle student stuff stumble style subject submit subway success such sudden suffer sugar suggest suit summer sun sunny sunset super supply supreme sure surface surge surprise surround survey suspect sustain swallow swamp swap swarm swear sweet swift swim swing switch sword symbol symptom syrup system table tackle tag tail talent talk tank tape target task taste tattoo taxi teach team tell ten tenant tennis tent term test text thank that theme then theory there they thing this thought three thrive throw thumb thunder ticket tide tiger tilt timber time tiny tip tired tissue title toast tobacco today toddler toe together toilet token tomato tomorrow tone tongue tonight tool tooth top topic topple torch tornado tortoise toss total tourist toward tower town toy track trade traffic tragic train transfer trap trash travel tray treat tree trend trial tribe trick trigger trim trip trophy trouble truck true truly trumpet trust truth try tube tuition tumble tuna tunnel turkey turn turtle twelve twenty twice twin twist two type typical ugly umbrella unable unaware uncle uncover under undo unfair unfold unhappy uniform unique unit universe unknown unlock until unusual unveil update upgrade uphold upon upper upset urban urge usage use used useful useless usual utility vacant vacuum vague valid valley valve van vanish vapor various vast vault vehicle velvet vendor venture venue verb verify version very vessel veteran viable vibrant vicious victory video view village vintage violin virtual virus visa visit visual vital vivid vocal voice void volcano volume vote voyage wage wagon wait walk wall walnut want warfare warm warrior wash wasp waste water wave way wealth weapon wear weasel weather web wedding weekend weird welcome west wet whale what wheat wheel when where whip whisper wide width wife wild will win window wine wing wink winner winter wire wisdom wise wish witness wolf woman wonder wood wool word work world worry worth wrap wreck wrestle wrist write wrong yard year yellow you young youth zebra zero zone zoo'.split(
      ' '
    )
  );
  // ---------------- how a text is read ----------------
  const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '€': 'e', '!': 'i' };
  const TWINS = {
    а: 'a',
    в: 'b',
    с: 'c',
    ԁ: 'd',
    е: 'e',
    ғ: 'f',
    ɡ: 'g',
    һ: 'h',
    і: 'i',
    ј: 'j',
    к: 'k',
    ӏ: 'l',
    м: 'm',
    н: 'h',
    о: 'o',
    р: 'p',
    ѕ: 's',
    т: 't',
    у: 'y',
    х: 'x',
    ѡ: 'w',
    α: 'a',
    β: 'b',
    ε: 'e',
    η: 'n',
    ι: 'i',
    κ: 'k',
    ν: 'v',
    ο: 'o',
    ρ: 'p',
    τ: 't',
    υ: 'u',
    χ: 'x',
    ω: 'w',
    ı: 'i',
    ł: 'l',
    ø: 'o',
    đ: 'd',
  };
  /** small letters, no accent, nothing invisible, the look-alike letters of the other alphabets as the ones they imitate */
  const flat = (text) =>
    String(text || '')
      .normalize('NFKC')
      .replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g, '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u0131\u0142\u00f8\u0111\u0261\u03b1-\u03c9\u0430-\u052f]/g, (c) => TWINS[c] || c);
  /** Lower case, no accents, leetspeak undone, runs of 3+ identical letters cut to 2. */
  function normalize(text) {
    return flat(text)
      .replace(/[0134578@$€!]/g, (c) => LEET[c] || c)
      .replace(/(.)\1{2,}/g, '$1$1');
  }
  const words = (t) => t.split(/[^a-z]+/).filter(Boolean);
  const squash = (t) => t.replace(/[^a-z]/g, '');
  const single = (t) => t.replace(/(.)\1+/g, '$1');

  // ---------------- insults ----------------
  // Short ones must match a whole word; long ones are also found when the letters are spaced or dotted ("c.o.n.n.a.r.d"). Mild words (idiot, nul...) are allowed: this is about abuse.
  const INSULT_WORDS = [
    'connard',
    'connards',
    'connasse',
    'connasses',
    'salope',
    'salopes',
    'salaud',
    'salauds',
    'encule',
    'encules',
    'enculee',
    'batard',
    'batards',
    'fdp',
    'ntm',
    'pute',
    'putes',
    'pd',
    'pede',
    'pedes',
    'tapette',
    'gouine',
    'bougnoule',
    'youpin',
    'negre',
    'negresse',
    'bicot',
    'chintok',
    'fuck',
    'fucker',
    'fuckers',
    'motherfucker',
    'motherfuckers',
    'bitch',
    'bitches',
    'cunt',
    'cunts',
    'asshole',
    'assholes',
    'dickhead',
    'retard',
    'retards',
    'faggot',
    'faggots',
    'fag',
    'nigger',
    'niggers',
    'nigga',
    'niggas',
    'whore',
    'whores',
    'slut',
    'sluts',
    'hijueputa',
    'gilipollas',
    'maricon',
    'maricones',
    'pendejo',
    'pendejos',
    'cabron',
    'cabrones',
    'malparido',
    'zorra',
    'zorras',
    'stronzo',
    'stronzi',
    'stronza',
    'vaffanculo',
    'puttana',
    'puttane',
    'troia',
    'troie',
    'coglione',
    'coglioni',
    'frocio',
    'froci',
    'ricchione',
  ];
  const INSULT_PHRASES = [
    'nique ta mere',
    'ta mere la pute',
    'fils de pute',
    'ta gueule',
    'va te faire',
    'kill yourself',
    'go die',
    'kys',
    'hijo de puta',
    'hija de puta',
    'puta madre',
    'vete a la mierda',
    'figlio di puttana',
    'pezzo di merda',
    'testa di cazzo',
  ];
  const INSULT_HAN = /操你|草你妈|傻逼|煞笔|妈的逼|去死吧|狗娘养|滚蛋/;
  const SQUASHABLE = INSULT_WORDS.filter((w) => w.length >= 6 && !['stronza', 'puttane', 'troiane'].includes(w));
  /** more: other words, already normalised */
  function hasInsult(text, more = []) {
    const n = normalize(text);
    const ws = new Set([...words(n), ...words(single(n))]);
    if ([...INSULT_WORDS, ...more].some((w) => ws.has(w)) || INSULT_HAN.test(String(text))) return true;
    const spaced = ` ${words(n).join(' ')} `;
    if (INSULT_PHRASES.some((p) => spaced.includes(` ${p} `))) return true;
    const sq = squash(n);
    const sq1 = single(sq);
    return SQUASHABLE.some((w) => sq.includes(w) || sq1.includes(single(w)));
  }

  // ---------------- what must never leave ----------------
  /** 12 or more words of a recovery phrase in a row (one other word allowed between two of them), wherever they sit in the message, numbered or not */
  function looksLikeSecretWords(text) {
    const all = flat(text)
      .split(/[^a-z]+/)
      .filter(Boolean);
    let run = 0;
    let gap = 0;
    let best = 0;
    for (const w of all) {
      if (w.length >= 3 && EN.has(w)) {
        run += 1;
        best = Math.max(best, run);
      } else if (gap === 0 && run > 0) gap = 1;
      else {
        run = 0;
        gap = 0;
      }
    }
    return best >= 12;
  }
  /** a private key in one of the shapes it has: 64 figures of hexadecimal, the long one of Solana, the one of Bitcoin, an extended key, 64 numbers between brackets */
  const KEYS = [
    /(?:^|[^0-9a-z])(0x)?[0-9a-f]{64}(?![0-9a-z])/i,
    /(?:^|[^1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{86,88}(?![1-9A-HJ-NP-Za-km-z])/,
    /(?:^|[^1-9A-HJ-NP-Za-km-z])[5KL][1-9A-HJ-NP-Za-km-z]{50,51}(?![1-9A-HJ-NP-Za-km-z])/,
    /\b[xyz]prv[1-9A-HJ-NP-Za-km-z]{60,}/,
    /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/,
  ];
  const isKey = (t) => KEYS.some((r) => r.test(t));

  // ---------------- how thieves write ----------------
  const ASK_SECRET = [
    /(seed|secret|recovery|mnemonic|backup)\s*(phrase|words?)/,
    /private\s*keys?/,
    /\b(12|24|twelve|twenty\s*four)\s*words?\b/,
    /phrase\s*(secrete|de\s*recuperation)/,
    /cles?\s*privees?/,
    /\b(12|24|douze)\s*mots\b/,
    /frase\s*(semilla|secreta|de\s*recuperacion|segreta|di\s*recupero)/,
    /claves?\s*privadas?/,
    /chiav[ei]\s*privat[ae]/,
    /\b(12|24|doce|dodici)\s*(palabras|parole)\b/,
    /parole\s*segrete|palabras\s*secretas/,
    /助记词|私钥|恢复短语|种子短语/,
  ];
  const ASK_VERB =
    /\b(send|share|give|dm|pm|post|type|enter|verify|validate|sync|import|connect|envoie|envoyez|donne|donnez|partage|partagez|ecris|tape|tapez|verifier|valider|mp|envia|enviame|manda|mandami|comparte|condividi|escribe|scrivi|dame|dammi|inserisci|introduce|verifica|valida)\b|发给|发我|告诉|输入|提供|验证/;
  const NEVER =
    /\b(never|dont|don't|do not|jamais|ne .{0,20}pas|n'.{0,20}pas|nunca|jamas|no (des|compartas|envies|escribas)|mai|non (dare|condividere|inviare|scrivere|date|condividete))\b|不要|别给|绝不|切勿|永远不/; /* "never share your 12 words" is good advice */
  const WRITE =
    /\b(dm|dms|pm|pms|mp|inbox|message me|text me|write me|write to me|contact me|contact us|reach (me|us|out)|hit me up|ecris[- ]moi|ecrivez[- ]moi|contactez|contacte[- ]moi|en prive|escribeme|contactame|contactanos|por privado|scrivimi|contattami|contattaci|in privato)\b|私信|私聊|联系我|加我/;
  const STAFF =
    /\b(admins?|support|moderators?|moderateurs?|official|officiel|help ?desk|customer (care|service|support)|fort ?wallet|fort ?guard|team|equipe|soporte|atencion al cliente|supporto|assistenza|moderador|moderatore|ufficiale|oficial)\b|客服|官方|管理员/;
  const I_AM =
    /\b(i am|i'm|im|we are|we're|this is|je suis|nous sommes|soy|somos|sono|siamo|qui (il|e il) )\b.{0,28}\b(fort ?wallet|fort ?guard|(from |the |an? |de l'|du |el |il |del |lo )*(support|admin|moderator|moderateur|official|staff|soporte|supporto|assistenza|helpdesk|customer service))\b|我是.{0,6}(客服|官方|管理员)|我们是.{0,6}(客服|官方)/;
  const HELPING =
    /\b(dm|pm|mp|inbox)\b.{0,30}\b(support|help|aide|ayuda|aiuto|airdrop|giveaway|recover|refund|rembourse\w*|reembolso|rimborso)/;
  const PLACE =
    /\b(telegram|telegrm|whats ?app|wsp|discord|skype|wechat|weixin|viber|instagram|insta|snapchat|messenger|signal app|line id|e-?mail|gmail|tg)\b|微信|电报|電報|qq群|加群/;
  const JOIN =
    /\b(join|add|writ\w+|text|message|contact\w*|contatt\w+|reach|find|come|go to|rejoi\w+|ajoute\w*|ecri\w+|un[ei]\w+|agreg\w+|escrib\w+|aggiung\w+|scriv\w+|dm|pm|mp|hit)\b|加|联系|找我/;
  const AT = /(^|[\s:(])@[a-z0-9_]{4,}/;
  const PHONE = /(^|[^\w.])(\+|00)\s?\d{1,3}[\s().-]*\d(?:[\s().-]*\d){6,12}(?!\w)/;
  const MAIL = /[a-z0-9._%+-]{2,}\s*(@|\(at\)|\[at\])\s*[a-z0-9-]{2,}\s*(\.|\(dot\)|\[dot\])\s*[a-z]{2,}/;
  const COIN = '(eth|btc|sol|usdc|usdt|usdg|bnb|crypto|coins?|tokens?|bitcoin|solana|ether|usd|dollars?|euros?)';
  const GIFT = [
    /\bsend\b[^?!]{0,30}\d[^?!]{0,40}\b(get|receive)\b[^?!]{0,20}\d/,
    /\b(send|give|deposit|transfer|pay)\b.{0,12}\b(me|us)\b.{0,40}\b(send|give|return|pay)s?\b.{0,16}\b(back|double|twice)\b/,
    /\b(send|give|deposit|transfer|pay)\b.{0,20}\d.{0,40}\b(i|we)\b.{0,10}\b(send|give|return|pay)\b.{0,16}(\d|\b(back|double|twice|more)\b)/,
    /\b(envoie|envoyez|donne|donnez|depose|deposez)\b.{0,20}\d.{0,40}\b(je|on|nous)\b.{0,12}\b(renvoie|renvoyons|rends|rend|rembourse|donne|envoie)\b.{0,16}(\d|\b(double|plus)\b)/,
    /\b(envia|enviame|manda|mandame|deposita|transfiere)\b.{0,20}\d.{0,40}\b(te|os|les)\b.{0,6}\b(devuelvo|regreso|mando|envio|doy|devolvere|enviare)\b.{0,16}(\d|\b(doble|mas)\b)/,
    /\b(manda|mandami|invia|inviami|deposita|trasferisci)\b.{0,20}\d.{0,40}\b(ti|vi)\b.{0,6}\b(rimando|restituisco|rendo|mando|invio|do|rimandero|restituiro)\b.{0,16}(\d|\b(doppio|piu)\b)/,
    /\b(send|deposit|transfer)\b.{0,40}\b(get|receive|return)\b.{0,24}\b(double|twice|x ?2|2 ?x|back)\b/,
    /\b(envoie|envoyez|envoi|deposez)\b.{0,40}\b(recois|recevez|recevoir)\b.{0,24}(\d|\b(double|deux fois)\b)/,
    /\b(envia|enviame|deposita|manda|invia)\b.{0,40}\b(recibe|recibes|recibiras|ricevi|riceverai)\b.{0,24}(\d|\b(doble|doppio|dobla)\b)/,
    new RegExp(
      `\\b(double|triple|duplica|raddoppia|doublez|x2|2x)\\b.{0,14}\\b(your|my|tes|votre|vos|tu|tus|il tuo|i tuoi|le tue)\\b.{0,14}\\b${COIN}\\b`
    ),
    new RegExp(`\\bfree\\b.{0,14}\\b${COIN}\\b.{0,30}\\b(claim|here|now|first|link|connect)\\b`),
    /\bclaim\b.{0,30}\b(airdrop|reward|bonus|prize)s?\b.{0,40}\b(now|here|connect|before|link|wallet)\b/,
    /\bgive ?away\b.{0,60}\b(send|connect|claim|first|link|dm)\b/,
    /\b(first|premiers|primeros|primi)\s+\d+\b.{0,30}\b(people|wallets?|personnes|personas|persone)\b.{0,40}\b(send|connect|dm|get|recoivent|reciben|ricevono)\b/,
    /空投.{0,12}(领取|领|连接)|翻倍.{0,8}(返|送)|(转|发).{0,10}返.{0,6}倍|充.{0,4}送/,
  ];
  const SURE =
    '(guarantee[ds]?|guaranteed|garanti[es]*|garantizad[oa]s?|garantit[oaei]|risk ?free|sans risques?|sin riesgos?|senza rischi[o]?)';
  const GAIN =
    '(profits?|returns?|gains?|earnings?|income|benefices?|beneficios?|ganancias?|guadagn[oi]|rendements?|rendimientos?|rendiment[oi]|roi)';
  const PROFIT = [
    new RegExp(`\\b${SURE}\\b.{0,30}\\b${GAIN}\\b`),
    new RegExp(`\\b${GAIN}\\b.{0,30}\\b${SURE}\\b`),
    /\b(account|fund|investment|trading|portfolio|crypto) managers?\b/,
    /\b(invest|trade|earn)\b.{0,16}\b(with|through|under) (me|us|my|mr|mrs|miss)\b/,
    /\b(recover|recovery|recuperer|recuperar|recuperare)\b.{0,40}\b(lost|stolen|hacked|scammed|funds?|fonds|fondos|fondi|crypto)\b.{0,60}\b(contact|dm|expert|hacker|agent|agency|service|experto|esperto)\b/,
    /\b(contact|dm|write to|ecrivez a|contacta a|contatta)\b.{0,40}\b(hacker|recovery expert|recovery agent|expert trader)\b/,
    /保证.{0,6}(盈利|收益|赚)|稳赚|带单|包赚|日赚/,
  ];
  const TLD =
    '(com|net|org|io|xyz|app|co|me|link|site|online|finance|exchange|top|info|biz|ru|cn|tk|gg|ly|to|cc|vip|pro|live|club|fun|shop|store|website|space|tech|world|wallet|claims|page|dev|ai|bot|click|digital|network|cash|money|trade|lat|bio|help|support|center|cloud|icu|buzz)';
  const LINK = new RegExp(
    `((?:https?|hxxps?):\\/\\/|www\\.)[^\\s]+|(?:^|[^a-z0-9@.-])([a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.${TLD})(?![a-z0-9-])(\\/[^\\s]*)?`,
    'gi'
  );
  /** "claim (dot) com", "claim . com", "claim dot xyz" */ const SPELT =
    /([a-z0-9-]{3,})\s*(?:[([{]\s*(?:dot|punto|point|\.)\s*[)\]}]|\s(?:dot|punto)\s|\s\.\s?|\.\s)\s*(com|net|org|io|xyz|app|link|site|online|finance|exchange|info|ru|cn|gg|ly|cc|vip|shop|store|website|claims)(?![a-z0-9-])/;
  const ALLOWED_HOSTS = [
    'fortwallet.app',
    'www.fortwallet.app',
    'robinhood.com',
    'chain.robinhood.com',
    'explorer.testnet.chain.robinhood.com',
    'robinhoodchain.blockscout.com',
    'etherscan.io',
    'basescan.org',
    'arbiscan.io',
    'solscan.io',
  ];
  function badLink(text) {
    const t = flat(text);
    LINK.lastIndex = 0;
    let m;
    while ((m = LINK.exec(t))) {
      const host = (m[1] ? m[0].replace(/^(?:https?|hxxps?):\/\//i, '') : m[2])
        .split(/[/?#:]/)[0]
        .replace(/^www\.(?=fortwallet\.app$)/, '');
      if (!ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
    }
    const s = t.match(SPELT);
    return !!s && !(s[1] === 'fortwallet' && s[2] === 'app');
  }

  const REASONS = {
    key: 'This looks like a private key: anyone who sees it can take your money, so your message was NOT published. For a transaction, share its block explorer link instead.',
    secret:
      'Never post your 12 words or a private key: anyone who sees them can take your money. Your message was NOT published. If you posted them anywhere else, move your funds to a new wallet now.',
    askSecret: 'asking for secret words or private keys. Nobody from Fort Wallet will ever ask for them.',
    impersonation: 'pretending to be support or offering help in private messages, a common scam.',
    contact: 'asking people to continue on Telegram, WhatsApp, by email or by phone. That is how thieves work.',
    gift: 'promising to send back more than one gives, or free money. That is always a scam.',
    profit: 'promising sure gains, or to get stolen money back. Nobody can.',
    link: 'links to outside websites are not allowed (scam protection). Links to fortwallet.app and block explorers are fine.',
    insult: 'insults and hateful words are not allowed.',
    spam: 'the same message was posted again and again.',
    flood: 'too many characters repeated.',
  };
  /**
   * ctx: { recentSame: how many identical messages by this sender in the last 10 min (before this one), more: other forbidden words }
   * -> { action: 'publish' | 'remove' | 'block', code, reason }
   */
  function check(text, ctx = {}) {
    const t = String(text || '');
    const no = (action, code) => ({ action, code, reason: REASONS[code] });
    if (looksLikeSecretWords(t)) return no('block', 'secret');
    if (isKey(t)) return no('block', 'key');
    const p = flat(t);
    const warning = NEVER.test(p); // no undoing of the figures here: "12 words" must stay "12 words"
    if (!warning && ASK_SECRET.some((r) => r.test(p)) && (ASK_VERB.test(p) || /[?？]/.test(t))) return no('remove', 'askSecret');
    if (!warning && (I_AM.test(p) || HELPING.test(p) || (STAFF.test(p) && WRITE.test(p)))) return no('remove', 'impersonation');
    if (badLink(t)) return no('remove', 'link');
    if (MAIL.test(p) || PHONE.test(p) || (PLACE.test(p) && (AT.test(p) || JOIN.test(p)) && !warning)) return no('remove', 'contact');
    if (!warning && GIFT.some((r) => r.test(p))) return no('remove', 'gift');
    if (!warning && PROFIT.some((r) => r.test(p))) return no('remove', 'profit');
    if (hasInsult(t, ctx.more)) return no('remove', 'insult');
    if ((ctx.recentSame || 0) >= 2) return no('remove', 'spam');
    {
      const f = t.replace(/So1{40}2/g, '');
      /* the address of wrapped SOL is made of forty 1 */ if (/(.)\1{29,}/s.test(f) || /(\S{2,8})\1{14,}/.test(f))
        return no('remove', 'flood');
    }
    return { action: 'publish' };
  }
  /** somebody asks for help with their wallet: thieves read the chat to find them, so the guard says at once where the real help is */
  const LOST =
    /\b(lost|forgot|lose|perdu|oublie|perdi|olvide|perso|dimenticat[oa])\b.{0,40}\b(words?|phrase|keys?|password|wallet|funds?|money|mots|cle|mot de passe|palabras|clave|contrasena|parole|chiave|billetera|portafoglio|soldi|dinero|argent)\b|\b(hacked|stolen|scammed|drained|phished|pirate|vole|arnaque|hackeado|robado|estafado|hackerato|rubat[oaie]|truffat[oaie])\b|\b(help|support|aide|aidez|ayuda|ayudenme|aiuto|aiutatemi)\b.{0,24}\b(please|pls|me|urgent|someone|anyone|admin|svp|stp|moi|por favor|alguien|per favore|qualcuno)\b|\b(please|pls|svp|stp|someone|anyone|alguien|qualcuno)\b.{0,24}\b(help|aide|aider|ayuda|ayudar|aiuto|aiutarmi)\b|被盗|被骗|丢失|求助|怎么找回/;
  const asksHelp = (text) => LOST.test(flat(text));

  /** Key used to spot the same message posted again (case, accents, spaces and punctuation ignored). */
  const sameKey = (text) => {
    const t = flat(text);
    const k = t.replace(/[^a-z0-9]/g, '');
    return (k.length >= 3 ? k : t.replace(/\s+/g, '')).slice(0, 300);
  };
  // Nicknames: what other members see. Never an email, an address, a staff-looking or an abusive name.
  const NICK = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,18}[A-Za-z0-9]$/;
  const RESERVED_NICK =
    /(fort ?wallet|fort ?guard|fort ?city|admin|support|moderat|official|staff|team|robinhood|security|helpdesk|soporte|supporto|assistenza)/;
  function checkNickname(nick, more = []) {
    const v = String(nick || '').trim();
    if (!NICK.test(v))
      return 'Choose 3 to 20 characters: letters, numbers, spaces, dots, dashes or underscores (start and end with a letter or a number).';
    if (!/[a-z]/i.test(v)) return 'Your chat name needs at least one letter.';
    if (/ {2,}/.test(v)) return 'Use single spaces only.';
    if (/^0x[0-9a-f]{6,}/i.test(v)) return 'A chat name cannot look like a wallet address.';
    const n = normalize(v);
    if (RESERVED_NICK.test(n) || RESERVED_NICK.test(squash(n))) return 'This name could pass for the Fort Wallet team. Choose another one.';
    if (hasInsult(v, more) || badLink(v)) return 'This name is not allowed. Choose another one.';
    return null;
  }
  return { check, checkNickname, normalize, flat, sameKey, hasInsult, looksLikeSecretWords, isKey, badLink, asksHelp, REASONS };
});
