'use strict';
// Words that may stand beside a complete order without changing it (lib/xpay/read.js). Everything that is not here makes the site ask its author
// before paying: a forgotten word costs one tap, a wrong one could cost money. So, when in doubt, leave a word out.
//   KIND    courtesy, compliments and small notes: "great work my friend", "pizza"
//   HEAD    after one of these, one name may follow: "thanks Sarah"
//   WHY     begins a reason: "for the pizza". Two of its words at most may be unknown ("for the guitar strings"), and none of STOPS or TWIST (read.js)
//   GLUE    what else a reason is made of: "for all your help last night"
//   WISHES  whole sentences, removed before the post is read: "happy new year 2027", "no rush"
//   STOPS   a condition, an approval, a doubt, a repetition, several people: with one of them, nothing pays without a question
const words = (s) => {
  const out = new Set();
  for (const w of s.split(/[\s,]+/))
    if (w) {
      out.add(w);
      out.add(w.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC'));
    }
  return out;
};

const KIND =
  words(`thank thanks thx tysm tks thnx cheers appreciate appreciated grateful much very really truly many lot lots of a an the and my our your ur friend friends team buddy bro brother sis sister mate pal fam homie man dude girl boy guys folks mom mum mama dad papa love loved loves lovely hug hugs kiss kisses xoxo xo
  good great nice amazing awesome fantastic wonderful brilliant excellent perfect cool super superb incredible beautiful gorgeous sweet kind generous best luck congrats congratulations congratz gratz bravo kudos respect props welcome enjoy bless blessings peace health success joy warm regards care you you're youre are rock deserve earned proud legend king queen hero star champ champion goat smile small little share asap gm gn lfg wagmi fren frens ser
  work job effort trip party show today
  dinner lunch breakfast brunch coffee coffees tea beer beers drink drinks wine pizza pizzas burger burgers taco tacos sushi cake food meal snack snacks taxi cab ride uber fuel petrol parking ticket tickets movie cinema concert gift gifts present tip rent bill bills groceries shopping hotel flight book books art music song songs album video videos thread threads article articles content stream donation charity drawing painting photo photos design logo
  merci beaucoup top génial géniale excellente parfait parfaite magnifique félicitations chapeau petit petite bien bon bonne joli jolie beau belle trop très tellement vraiment et un une des le la les de du mon ma mes ton ta tes notre nos votre vos ami amie amis amies pote poto copain copine frère frérot sœur soeur maman chéri chérie bisous bisou bises bise câlin amour travail boulot voyage fête aujourd'hui
  resto restaurant dîner déjeuner repas café cafés bière bières verre verres apéro gâteau courses essence billet billets cinéma cadeau cadeaux pourboire loyer facture factures livre livres musique chanson vidéo dessin
  gracias muchas muchísimas excelente perfecto perfecta increíble buen bueno buena buenas buenos muy tan y el los las del mi mis tu tus nuestro nuestra vuestro vuestra amigo amiga amigos amigas hermano hermana mamá papá cariño abrazo abrazos beso besos trabajo esfuerzo fiesta viaje felicidades felicitaciones enhorabuena hoy
  cena comida almuerzo desayuno cerveza cervezas copa copas tarta pastel gasolina entrada entradas cine concierto regalo propina alquiler pequeño pequeña compra compras libro música canción dibujo foto fotos
  grazie tante molte infinite ottimo ottima brava bravi bella bello bellissimo bellissima perfetto perfetta fantastico fantastica buono buone molto tanto e uno il lo i gli di della mio mia miei mie tuo tua nostro nostra vostro vostra amico amica amici fratello sorella mamma amore abbraccio abbracci bacio baci lavoro festa viaggio auguri complimenti congratulazioni oggi
  pranzo colazione caffè birra birre aperitivo piccolo piccola pizze torta benzina biglietto biglietti concerto regalo mancia affitto bolletta spesa canzone disegno
  danke dankeschön vielen dank herzlichen herzliche toll tolle toller klasse prima perfekt wunderbar ausgezeichnet gut gute guter gutes sehr wirklich und ein eine einen der die das den dem mein meine meinen dein deine deinen unser unsere freund freundin freunde bruder schwester liebe lieber schatz umarmung kuss küsse arbeit mühe feier reise glückwunsch heute
  essen abendessen mittagessen frühstück kaffee bier biere kuchen benzin karte karten kino konzert geschenk kleines kleine kleiner trinkgeld miete rechnung einkauf buch musik lied zeichnung
  obrigado obrigada muito muita valeu perfeito perfeita ótimo ótima incrível bom boa um uma os as da meu minha teu tua seu sua nosso nossa irmão irmã mãe pai abraço abraços beijo beijos trabalho viagem parabéns hoje
  jantar almoço cerveja cervejas bolo táxi ingresso ingressos presente gorjeta aluguel livro
  спасибо большое огромное друг подруга брат сестра супер отлично молодец класс круто обед ужин завтрак кофе пиво пицца подарок такси
  bedankt dankjewel dzięki dziękuję teşekkürler makasih salamat mulțumesc hvala`);
KIND.delete('tres'); // "très" without its accent is "three" in Spanish
const HEAD = words(
  `thanks thank thx tysm cheers congrats congratulations bravo kudos love dear hey hi hello yo merci félicitations salut bonjour coucou cher chère gracias hola felicidades querido querida grazie ciao complimenti auguri caro cara danke hallo liebe lieber obrigado obrigada valeu oi parabéns спасибо привет birthday anniversaire cumpleaños compleanno geburtstag aniversário`
);
const COUNT = words(
  'two three four five six seven eight nine ten deux trois quatre cinq dix dos tres cuatro cinco diez due quattro cinque dieci zwei drei vier fünf zehn dois duas três quatro dez'
);
const LINK = words(
  'a an the and of my our your ur un une des le la les de du et y e und mon ma mes ton ta tes el los las del mi mis tu tus il lo i gli di della der die das den dem mein meine dein deine um uma os as da very so muy très molto sehr'
); // a sentence does not end with these: something is missing
const WHY = words("for pour para por per für fuer voor за на для pelo pela pelos pelas because cuz coz 'cause parce porque perché weil");
const GLUE =
  words(`of from with at in on to by last past yesterday yesterday's morning night evening afternoon weekend this that these those it all everything being having helping making me us her his their its you we what there here some old new whole big special extra own first second third help support birthday anniversary wedding christmas xmas holidays kids family house home moment fun purpose purposes
  d'hier hier soir soirée matin midi dernier dernière passé passée nuit avec chez à a au aux en dans tout toute ce cet cette ces ça son sa ses leur leurs que tu vous nous être avoir gros nouveau nouvelle aide coup main vacances anniversaire noël enfants famille maison moment reste
  de ayer anoche noche tarde pasada pasado con al todo toda que este esta ese esa su sus ayuda ayudarme ser cumpleaños navidad niños casa resto
  ieri sera scorsa scorso notte in alla tutto tutta questo questa quello quella suo sua aiuto essere compleanno natale bambini
  di du gestern abend nacht letzte letzten mit bei im am beim zum zur alles dies diese dieses sein ihr hilfe geburtstag weihnachten kinder familie haus rest
  ontem noite com em no na do tudo seu ajuda ter aniversário natal crianças
  вчера в с помощь всё`);
const YEAR = words('year année año anno ano jahr jahre 2026 happy new bonne feliz buon');
const PEOPLE = words(
  'people persons person persones personnes personne personas persona persone pessoas pessoa personen leute guys friends amis amigos amici freunde winners winner gagnants ganadores vincitori gewinner followers follower abonnés seguidores accounts users wallets others autres otros altri andere more plus más altri mehr'
);

const STOPS =
  words(`once then provided providing assuming upon subject ask asks asked asking tell tells call calls dm ping message approve approves approved approval confirm confirms confirmed confirmation verify verifies verified verification check checks checked checking review reviewed reviews permission consent validate validates validated validation authorize authorized authorization condition conditions conditional conditionally pending awaiting
  abort aborted void null error errors fail fails failed failing refused rejected declined scam scammer fraud fraudulent hack hacked hacker stolen theft typo correction corrected nvm nah nope lol lmao lmfao rofl haha hahaha hehe kek sike psych sarcasm sarcastic irony ironic ironically parody satire hypothetical theory theoretically tutorial howto how-to simulation simulated simulate dry sandbox testnet devnet
  only almost nearly approximately approx roughly around circa ish about another anyone anybody someone somebody whoever whomever whichever whatever any none nothing nobody neither nor both forever always constantly continuously regularly periodically everyday nightly hourly fortnightly biweekly bimonthly recurring recurrent repeat repeated repeatedly loop schedule scheduled scheduling postpone postponed delay delayed eventual future would could should might must shall otherwise else rather unless provided instance long chance chances win wins prize giveaway raffle lottery contest
  may can works worked broke broken crashed crash stuck refund refunds refunded cancelled canceled cancels cancellation xd skip skipped invalid unavailable deprecated reverse reversed revert opposite edit edited agree agreed disagree meant mean eod eom noon midnight pm am whether case need needs want wants sometime know lets let unsure guess fix fixed leave strike scratch yeah dream dreams dreamed dreamt a.m p.m a.m. p.m. enter enters entry
  ensuite puis alors fois dès lorsque lorsqu'il lorsqu'elle lorsqu'on tant s'il s'ils condition valider valide validé confirmer confirme confirmé confirmes approuver approuve approuvé approbation vérifie vérifier vérifié vérifies vérification accord réserve annulé annulée annulation arnaque arnaqueur fraude piraté volé erreurs ironie parodie théorie simulation seulement uniquement environ presque toujours constamment régulièrement souvent futur quelqu'un quelconque quiconque aucun aucune rien tous toutes récurrent répète répéter pourrait devrait faudrait
  vez entonces cuanto aprobar aprueba aprobado aprobación confirmar confirma confirmado confirmación verificar verifica verificado verificación condición condiciones cancelado estafa fraude hackeado robado ironía teoría simulación solamente casi aproximadamente siempre constantemente regularmente cualquiera cualquier alguien nadie ninguno ninguna nada ambos todos todas futuro
  volta appena allora poi conferma confermare confermato approva approvare approvato approvazione verificare verificato condizione condizioni annullato truffa frode rubato ironia simulazione soltanto quasi sempre costantemente qualcuno chiunque nessuno nessuna niente entrambi tutti tutte
  sobald sofern solange dann bestätige bestätigen bestätigt bestätigung genehmige genehmigen genehmigt genehmigung prüfe prüfen geprüft bedingung storniert betrug gestohlen ironie theorie immer fast ungefähr etwa ständig regelmäßig jemand niemand nichts beide alle zukunft
  então assim confirmação aprovar aprovado aprovação verificação condição golpe roubado ironia somente apenas quase alguém ninguém qualquer nenhum nenhuma ambos
  после перед до пока только всегда кто-то никто подтвердить подтверди подтверждение проверь проверить условие`);
STOPS.delete('des'); // "dès" without its accent is an article

// sentences that change nothing, some with a "no" or an "if" in them. Each one is a fixed form: no free word inside, so no sentence can hide in it
const list = (s) =>
  s
    .trim()
    .split(/\s*\n\s*/)
    .join('|');
const WISHES = new RegExp(
  `(?<![\\p{L}\\p{N}@#])(?:${list(`
  (?:love|loving) (?:this|it)(?: so much)?
  (?:thanks|thank you|ty)(?: again| so (?:much|very much)| very much| a (?:lot|million|bunch|ton))
  no (?:rush|worries|worry|problem|problems|stress|pressure|hurry|cap|doubt)
  don['’]?t worry(?: about (?:it|that))?
  (?:if|when|whenever) (?:possible|you can)
  as (?:promised|agreed|discussed)
  as (?:a |an |my |your )?(?:small |little |birthday |christmas |wedding |welcome )?(?:gift|present|thank you|thanks|tip)
  to (?:say (?:thanks|thank you|hi|hello)|celebrate|thank (?:you|her|him|them))
  (?:with |much |lots of |all my |sending ){1,3}love
  (?:have|enjoy) (?:a |an |your |the )?(?:very )?(?:nice|great|good|lovely|wonderful|safe|happy|sweet)? ?(?:day|evening|night|weekend|trip|flight|meal|dinner|lunch|time|fun|one|holidays|vacation|coffee|life)
  well (?:done|deserved)
  (?:this is |it['’]s |ceci est |c['’]est |esto es |questo è |das ist |isto é )(?:just |juste )?(?:an? |une? |una |ein |uma |my |mon |mi |il mio )?(?:first |little |small |quick |premier |petit )?(?:test|essai|prueba|prova|teste)(?: payment| transfer)?
  (?:just|juste) (?:testing|(?:a |un )?(?:little |small |quick |petit )?test)
  (?:my |our |a )?(?:very )?first (?:payment|tip|transfer|try|crypto)
  let['’]?s go+
  right now
  (?:have |grab |enjoy )?(?:a |some |your |the )?(?:beer|beers|coffee|coffees|drink|drinks|lunch|dinner|pizza|round) (?:is |are )?on me
  from (?:me|us|(?:your|a|an old) (?:friend|fan|brother|sister|mom|mum|dad|family|team))(?: with love)?
  for (?:the|your|my|our|a) (?:new )?logo(?: design)?
  sorry (?:for the (?:delay|wait)|(?:for being |i['’]?m )?(?:so |a (?:bit|little) )?late)
  (?:good|great) (?:morning|afternoon|evening|night|day|luck|job|work)
  (?:(?:this|that|it|you) )?(?:really |totally )?made my (?:day|night|evening|week|weekend|year)
  (?:you )?(?:deserve|earned|deserved) (?:it|this|that|every bit(?: of it)?)
  keep (?:it up|up the (?:good|great|amazing) work|building|shining|going)
  welcome(?: to (?:crypto|web3|fort wallet|the (?:team|club|family|community)))?
  (?:love|miss|proud of) (?:you|u)(?: (?:so much|all|guys))?
  take care
  see (?:you|ya)(?: (?:soon|later|there|around))?
  (?:very |a (?:very )?)?(?:happy|merry) (?:belated )?(?:birthday|bday|anniversary|christmas|xmas|holidays|new year(?:['’]?s)?(?: eve)?(?: 20\\d\\d)?|20\\d\\d|easter|hanukkah|diwali|eid(?: mubarak)?|thanksgiving|halloween|(?:valentine|mother|father)['’]?s day|weekend|wedding|friday)(?: to you)?
  season['’]?s greetings
  s['’]il (?:te|vous) pla[iî]t
  (?:un (?:grand|immense|énorme) merci|mille mercis?|merci mille fois|merci pour tout)
  pas de (?:souci|soucis|quoi|problème|probleme|stress)
  sans souci
  (?:ne )?t['’]inquiète(?: pas)?
  si possible
  (?:si|quand) tu peux
  si c['’]est possible
  comme (?:promis|convenu|prévu)
  (?:je )?t['’]aime(?: fort| très fort)?
  (?:tu es|t['’]es) (?:le|la) (?:meilleure?|plus (?:beau|belle|gentille?))
  (?:avec plaisir|de ma part|prends soin de toi|profite(?:s[- ]en)?(?: bien)?|régale[- ]toi(?: bien)?|amuse[- ]toi bien|bonne continuation|bon courage|bon app(?:étit)?|gros bisous|à la tienne)
  (?:très )?(?:joyeux|joyeuse|joyeuses|bon|bonne|bonnes|belle|belles) (?:anniversaire|noël|noel|fêtes(?: de fin d['’]année)?|fetes|année(?: 20\\d\\d)?|annee(?: 20\\d\\d)?|pâques|journée|journee|soirée|soiree|nuit|chance|semaine|vacances|voyage|route|week[- ]?end|dimanche|retour|appétit)
  (?:meilleurs vœux|meilleurs voeux)(?: 20\\d\\d)?
  (?:à bientôt|bien joué|désolée? pour le retard|pardon pour le retard)
  ma (?:part|sœur|soeur|mère|mere|maman|chérie|cherie|copine|femme|fille|nièce|niece|tante|cousine|belle|puce|meilleure)
  de nada
  (?:hasta (?:luego|pronto)|perdón por (?:la demora|el retraso))
  (?:mil|muchas|muchísimas) gracias
  no hay (?:prisa|problema)
  no te preocupes
  si puedes
  cuando puedas
  por favor
  como (?:prometí|prometido|acordado|quedamos)
  te (?:quiero|amo)(?: mucho)?
  eres (?:el|la) mejor
  (?:con (?:mucho )?(?:cariño|amor)|cuídate|un (?:fuerte |gran )?abrazo|que (?:lo|la) disfrutes|disfrútalo|disfruta)
  (?:muy )?(?:feliz|felices) (?:cumpleaños|cumple|navidad|año(?: nuevo)?(?: 20\\d\\d)?|fiestas|día|dia|aniversario|semana|fin de semana)
  buen(?:a|os|as)? (?:días?|dias?|tardes?|noches?|suerte|provecho|viaje|fin de semana|trabajo)
  nessun problema
  (?:grazie mille|mille grazie|grazie di (?:tutto|cuore)|a presto|scusa il ritardo)
  non ti preoccupare
  se (?:puoi|possibile)
  quando puoi
  per favore
  come (?:promesso|concordato|d['’]accordo)
  ti (?:amo|voglio bene)(?: tanto)?
  sei (?:il|la) migliore
  (?:con (?:tanto )?(?:affetto|amore)|un (?:forte |grande )?abbraccio|buon divertimento|tanti (?:cari )?auguri(?: di (?:buon )?(?:compleanno|natale|buon anno|buone feste))?)
  buon(?:a|e|i|o)? (?:compleanno|natale|anno(?: nuovo)?(?: 20\\d\\d)?|feste|appetito|giorno|giornata|sera|serata|notte|fortuna|viaggio|weekend|fine settimana|lavoro|anniversario|pasqua|vacanze)
  (?:tausend dank|danke schön|bis bald)
  kein (?:problem|stress|ding)
  wenn (?:möglich|du kannst)
  wie (?:versprochen|besprochen|vereinbart)
  ich liebe dich
  du bist (?:der|die) beste
  (?:mit liebe|liebe grüße|viele grüße|alles liebe|viel (?:glück|spaß|spass|erfolg)|pass auf dich auf)
  (?:alles gute|herzlichen glückwunsch)(?: zum (?:geburtstag|jubiläum))?
  (?:froh|schön|gut)e?[nsr]? (?:weihnachten|neues(?: jahr)?(?: 20\\d\\d)?|feiertage|ostern|tag(?: noch)?|abend(?: noch)?|wochenende|appetit|reise|nacht|morgen|rutsch)
  se (?:puder|possível)
  quando puder
  sem (?:pressa|problema)
  até (?:logo|breve)
  como (?:prometido|combinado)
  te amo(?: muito)?
  você é (?:o|a) melhor
  feliz (?:aniversário|natal|ano novo(?: 20\\d\\d)?|páscoa)
  bo(?:m|a|ns|as) (?:dia|tarde|noite|sorte|apetite|viagem|festas|fim de semana|trabalho)
  с (?:днём|днем) рождения
  с (?:новым годом|рождеством)(?: 20\\d\\d)?
  (?:удачи|приятного аппетита|хорошего (?:дня|вечера))
`)})(?![\\p{L}\\p{N}])`,
  'giu'
);

module.exports = { KIND, HEAD, COUNT, LINK, WHY, GLUE, YEAR, PEOPLE, STOPS, WISHES };
