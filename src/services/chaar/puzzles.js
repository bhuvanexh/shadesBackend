// The daily puzzle's boards (Phase 55, spec §7.8). Written by us: plain words and facts, no provider
// data. One board = four groups of four, easiest first. The third entry lists tiles that would also
// fit a group but belong to another one; puzzles.test.js uses it to prove every board has exactly
// one solution. Add new boards at the end: the order is the calendar.

const b = (...groups) =>
  Object.freeze(
    groups.map(([title, words, decoys]) =>
      Object.freeze({
        title,
        words: Object.freeze(words.split('|')),
        decoys: Object.freeze(decoys ? decoys.split('|') : []),
      }),
    ),
  );

export const PUZZLES = Object.freeze([
  b(
    ['Indian cars', 'NANO|SUMO|SAFARI|AMBASSADOR'],
    ['Web browsers', 'CHROME|FIREFOX|EDGE|OPERA', 'SAFARI'],
    ['Combat sports', 'JUDO|KARATE|KUSHTI|BOXING', 'SUMO'],
    ['iPods', 'SHUFFLE|CLASSIC|TOUCH|MINI', 'NANO'],
  ),
  b(
    ['At the tapri', 'CHAI|SAMOSA|BUN MASKA|MATHRI'],
    ['Yellow Line stations', 'HAUZ KHAS|SAKET|RAJIV CHOWK|CHANDNI CHOWK'],
    ['Imtiaz Ali films', 'TAMASHA|ROCKSTAR|HIGHWAY|JAB WE MET'],
    ['Delhi ___, on screen', 'BELLY|CRIME|HEIGHTS|6'],
  ),
  b(
    ['Said to an auto driver', 'BHAIYA|METER SE|KITNA LOGE|YAHIN ROKO'],
    ['Indian languages', 'TAMIL|URDU|BANGLA|ODIA', 'MALAYALAM'],
    ['Nolan films', 'INCEPTION|DUNKIRK|MEMENTO|TENET'],
    ['Same backwards', 'MALAYALAM|NITIN|KAYAK|MADAM', 'TENET'],
  ),
  b(
    ['Mithai', 'LADDOO|PEDA|RASGULLA|SOAN PAPDI', 'BARFI'],
    ['Colours in Hindi', 'LAAL|NEELA|PEELA|HARA'],
    ['Taylor Swift albums', 'RED|LOVER|FOLKLORE|MIDNIGHTS'],
    ['Ranbir Kapoor films', 'BARFI|SAAWARIYA|WAKE UP SID|SANJU'],
  ),
  b(
    ['Birds you might spot', 'MYNA|BULBUL|HORNBILL|KOEL', 'KINGFISHER'],
    ['Deserts', 'THAR|GOBI|KALAHARI|ATACAMA', 'SAHARA'],
    ['Airlines that stopped flying', 'JET|KINGFISHER|SAHARA|DECCAN'],
    ['Vikramaditya Motwane films', 'UDAAN|LOOTERA|TRAPPED|BHAVESH JOSHI'],
  ),
  b(
    ['Hindi numbers', 'EK|DO|TEEN|CHAAR'],
    ['Growing up', 'BABY|TODDLER|ADULT|SENIOR', 'TEEN'],
    ['Musical notes', 'RE|MI|FA|LA', 'DO'],
    ['Justin Bieber songs', 'SORRY|PEACHES|YUMMY|GHOST', 'BABY'],
  ),
  b(
    ['Firecrackers', 'ANAR|CHAKRI|PHULJHARI|SUTLI BOMB'],
    ['Fruit in Hindi', 'SEB|KELA|PAPITA|AMROOD', 'ANAR'],
    ['Aam ___', 'AADMI|PANNA|RAS|PAPAD'],
    ['Wes Anderson films', 'RUSHMORE|ASTEROID CITY|ISLE OF DOGS|BOTTLE ROCKET'],
  ),
  b(
    ['Holi essentials', 'PICHKARI|GUJIYA|THANDAI|BHANG', 'GULAAL'],
    ['On the breakfast plate', 'POHA|IDLI|UPMA|PARATHA'],
    ['Anurag Kashyap films', 'DEV D|GULAAL|UGLY|BLACK FRIDAY'],
    ['Pink Floyd albums', 'ANIMALS|THE WALL|MEDDLE|WISH YOU WERE HERE'],
  ),
  b(
    ['Metro line colours', 'YELLOW|VIOLET|MAGENTA|PINK'],
    ['Hindi for friend', 'YAAR|DOST|MITRA|SAATHI'],
    ['Amitabh Bachchan films', 'SHOLAY|DEEWAAR|PIKU|DON', 'PINK'],
    ['Coldplay songs', 'CLOCKS|FIX YOU|PARADISE|SPARKS', 'YELLOW'],
  ),
  b(
    ['Board games', 'LUDO|CARROM|CHESS|VYAPAR'],
    ['On a Delhi terrace', 'WATER TANK|DISH ANTENNA|CLOTHESLINE|PIGEONS', 'KITES'],
    ['Detectives', 'BYOMKESH|FELUDA|POIROT|SHERLOCK'],
    ['Anurag Basu films', 'BARFI|GANGSTER|MURDER|KITES', 'LUDO'],
  ),
  b(
    ['Paratha fillings', 'ALOO|GOBHI|MOOLI|PYAAZ'],
    ['James Bond films', 'SKYFALL|GOLDFINGER|MOONRAKER|DR NO'],
    ['Adele songs', 'HELLO|EASY ON ME|SOMEONE LIKE YOU|ROLLING IN THE DEEP', 'SKYFALL'],
    ['Ruskin Bond books', 'THE ROOM ON THE ROOF|THE BLUE UMBRELLA|ANGRY RIVER|A FLIGHT OF PIGEONS'],
  ),
  b(
    ['Cricket shots', 'PULL|SWEEP|HOOK|GLANCE', 'CUT'],
    ['Cleaning day', 'MOP|DUST|SCRUB|RINSE', 'SWEEP'],
    ['Shouted on a film set', 'ACTION|CUT|ROLLING|PACK UP'],
    ['Parts of a song', 'VERSE|CHORUS|BRIDGE|OUTRO', 'HOOK'],
  ),
  b(
    ['Winds and storms', 'LOO|AANDHI|TOOFAN|PURVAI'],
    ['Polite words for the toilet', 'WASHROOM|RESTROOM|LAVATORY|POWDER ROOM', 'LOO'],
    ['Songs from Rockstar', 'SADDA HAQ|KUN FAYA KUN|NADAAN PARINDEY|HAWAA HAWAA'],
    ['Films directed by Gulzar', 'MAUSAM|ANGOOR|IJAAZAT|KOSHISH', 'AANDHI'],
  ),
  b(
    ['North Campus colleges', 'HINDU|RAMJAS|HANSRAJ|KIRORI MAL'],
    ['Chutneys', 'TAMARIND|COCONUT|GARLIC|TOMATO', 'MINT'],
    ['Newspapers', 'MINT|TELEGRAPH|STATESMAN|TRIBUNE', 'HINDU'],
    ['Messages before WhatsApp', 'PAGER|FAX|INLAND LETTER|LANDLINE', 'TELEGRAPH'],
  ),
  b(
    ['When, in Hindi', 'KAL|AAJ|PARSON|ABHI'],
    ['Beatles songs', 'YESTERDAY|HELP!|LET IT BE|MICHELLE', 'NORWEGIAN WOOD'],
    ['Old Delhi lanes', 'BALLIMARAN|KINARI BAZAAR|KHARI BAOLI|DARIBA KALAN'],
    ['Haruki Murakami novels', '1Q84|AFTER DARK|NORWEGIAN WOOD|KAFKA ON THE SHORE'],
  ),
  b(
    ['Spices', 'HALDI|JEERA|HING|AMCHUR'],
    ['Wedding week', 'MEHENDI|ROKA|SANGEET|RECEPTION', 'HALDI'],
    ['No bars on your phone', 'NETWORK|BARS|TOWER|SIGNAL', 'RECEPTION'],
    ['Mira Nair films', 'MONSOON WEDDING|SALAAM BOMBAY!|THE NAMESAKE|MISSISSIPPI MASALA'],
  ),
  b(
    ['Card games', 'RUMMY|TEEN PATTI|BLUFF|UNO', 'WAR'],
    ['Operating systems', 'LINUX|WINDOWS|ANDROID|IOS', 'DOS'],
    ['Counting in Spanish', 'DOS|TRES|CUATRO|CINCO', 'UNO'],
    ['Hrithik Roshan films', 'KRRISH|LAKSHYA|WAR|DHOOM 2'],
  ),
  b(
    ['Classical instruments', 'SITAR|TABLA|SANTOOR|SAROD'],
    ['Soap brands', 'LUX|LIRIL|HAMAM|CINTHOL', 'SANTOOR'],
    ['Things with strings', 'KITE|PUPPET|TEABAG|HOODIE', 'SITAR|SAROD|SANTOOR'],
    ['Radiohead albums', 'KID A|AMNESIAC|OK COMPUTER|IN RAINBOWS'],
  ),
  b(
    ['3 Idiots characters', 'RANCHO|FARHAN|RAJU|CHATUR'],
    ['Names of Krishna', 'GOPAL|KANHA|MURARI|MADHAV', 'SHYAM'],
    ['Hera Pheri characters', 'SHYAM|BABURAO|KHADAK SINGH|KABIRA', 'RAJU'],
    ['Dostoevsky titles', 'THE IDIOT|WHITE NIGHTS|DEMONS|CRIME AND PUNISHMENT'],
  ),
  b(
    ['Monsoon in Delhi', 'PAKORA|PUDDLES|FROGS|WATERLOGGING', 'UMBRELLA'],
    ['Card suits', 'HEARTS|SPADES|CLUBS|DIAMONDS'],
    ['___ Garden, Delhi', 'LODHI|RAJOURI|DILSHAD|MUGHAL'],
    ['Rihanna songs', 'UMBRELLA|WORK|STAY|SOS', 'DIAMONDS'],
  ),
  b(
    ['Indian cricketers', 'VIRAT|ROHIT|BUMRAH|DHONI', 'RAHUL'],
    ['Spacecraft', 'CHANDRAYAAN|MANGALYAAN|VOYAGER|APOLLO', 'MIR'],
    ['Poets', 'GHALIB|MIR|FAIZ|RUMI', 'KABIR'],
    ['Shah Rukh Khan characters', 'RAHUL|RAJ|VEER|KABIR'],
  ),
  b(
    ['At Majnu ka Tilla', 'MOMO|THUKPA|PRAYER FLAGS|BUTTER TEA', 'MONASTERY'],
    ['Cheap clothes, Delhi', 'JANPATH|SAROJINI NAGAR|LAJPAT NAGAR|MONASTERY'],
    ['Lovers in legends', 'MAJNU|RANJHA|MAHIWAL|ROMEO'],
    ['Dua Lipa songs', 'LEVITATING|NEW RULES|HOUDINI|PHYSICAL'],
  ),
  b(
    ['Sitcoms', 'FRIENDS|SEINFELD|THE OFFICE|NEW GIRL'],
    ['Words on sheet music', 'ALLEGRO|ADAGIO|CRESCENDO|STACCATO', 'INTERMEZZO'],
    [
      'Sally Rooney novels',
      'NORMAL PEOPLE|INTERMEZZO|CONVERSATIONS WITH FRIENDS|BEAUTIFUL WORLD, WHERE ARE YOU',
    ],
    ['Raagas', 'YAMAN|BHAIRAVI|DARBARI|MALKAUNS'],
  ),
  b(
    ['Kinds of coffee', 'FILTER|INSTANT|IRISH|BLACK'],
    ['Heard in a Hindi courtroom', 'JURM|SAZAA|GAWAAH|VAKEEL', 'KASOOR'],
    ['Sanjay Leela Bhansali films', 'DEVDAS|KHAMOSHI|PADMAAVAT|GUZAARISH', 'BLACK'],
    ['Prateek Kuhad songs', 'KASOOR|COLD/MESS|TUNE KAHA|KHO GAYE HUM KAHAN'],
  ),
  b(
    ['Wedding moments', 'BARAAT|VARMALA|SANGEET|PHERE', 'HENNA'],
    ['Dals', 'MASOOR|ARHAR|URAD|MOONG'],
    ['At a gig', 'MOSH PIT|ENCORE|SETLIST|OPENING ACT', 'CROWD'],
    ['A bird is hiding inside', 'CROWD|SWANKY|HENNA|TEALIGHT'],
  ),
  b(
    ['A weekend out of Delhi', 'MUSSOORIE|NAINITAL|SHIMLA|KASAULI'],
    ['Indian superheroes', 'KRRISH|SHAKTIMAAN|NAGRAJ|MINNAL MURALI'],
    ['___ light', 'FAIRY|TUBE|STREET|TRAFFIC'],
    ['The Weeknd songs', 'STARBOY|BLINDING LIGHTS|SAVE YOUR TEARS|THE HILLS'],
  ),
  b(
    ['Indian two-wheelers', 'ACTIVA|SPLENDOR|BULLET|CHETAK', 'LUNA'],
    ['Moon words', 'CHAND|LUNA|CRESCENT|ECLIPSE'],
    ['Delhi bookshops', 'BAHRISONS|MIDLAND|KUNZUM|FAQIR CHAND'],
    ['Short-story masters', 'MANTO|ISMAT CHUGHTAI|PREMCHAND|KRISHAN CHANDER'],
  ),
  b(
    ['Where Delhi gets ice cream', 'NIRULA’S|GIANI’S|KWALITY|MOTHER DAIRY'],
    ['Total chaos', 'SHOR|HALLA|KHALBALI|AFRA-TAFRI', 'HUNGAMA|HULCHUL'],
    ['Priyadarshan comedies', 'HERA PHERI|HUNGAMA|HULCHUL|BHOOL BHULAIYAA'],
    ['Billie Eilish songs', 'BAD GUY|LOVELY|OCEAN EYES|BIRDS OF A FEATHER'],
  ),
  b(
    ['Delhi in November', 'SMOG|AQI|N95|PURIFIER', 'TOXIC'],
    ['Delhi Sultanate dynasties', 'KHILJI|TUGHLAQ|SAYYID|LODI'],
    ['Britney Spears songs', 'TOXIC|LUCKY|CIRCUS|WOMANIZER'],
    ['Films directed by Raj Kapoor', 'AWAARA|SHREE 420|BARSAAT|SANGAM'],
  ),
  b(
    ['Dosas', 'MASALA|MYSORE|RAVA|PAPER'],
    ['In a pencil box', 'COMPASS|ERASER|SHARPENER|PENCIL', 'PAPER'],
    ['Silk saris', 'KANJEEVARAM|BANARASI|CHANDERI|PATOLA', 'MYSORE'],
    ['Dev Anand films', 'GUIDE|TAXI DRIVER|JEWEL THIEF|CID'],
  ),
  b(
    ['A Goa trip', 'SHACKS|FENI|BEACH|VINDALOO', 'CASINO'],
    ['In the sky, in Hindi', 'AASMAN|BADAL|SURAJ|DHOOP', 'TARA|AKASH'],
    ['Dil Chahta Hai characters', 'AKASH|SAMEER|SID|TARA'],
    ['Martin Scorsese films', 'CASINO|TAXI DRIVER|GOODFELLAS|THE IRISHMAN'],
  ),
  b(
    ['Dhaba order', 'TANDOORI ROTI|DAL MAKHANI|BUTTER CHICKEN|LASSI'],
    ['Booking a train', 'BERTH|TATKAL|WAITLIST|PANTRY', 'THE CHAIN'],
    ['Bedtime, in Hindi', 'NEEND|SAPNA|RAAT|TAKIYA'],
    ['Fleetwood Mac songs', 'DREAMS|LANDSLIDE|THE CHAIN|EVERYWHERE'],
  ),
  b(
    ['Ways to say okay', 'THEEK HAI|ACCHA|CHALO|DONE', 'ALRIGHT'],
    ['Where Delhi goes to sit on grass', 'LODHI GARDEN|SUNDER NURSERY|DEER PARK|NEHRU PARK'],
    ['Science class', 'CELL|ATOM|ENZYME|PRISM', 'DNA'],
    ['Kendrick Lamar songs', 'DNA|HUMBLE|ALRIGHT|NOT LIKE US'],
  ),
  b(
    ['Sholay characters', 'BASANTI|GABBAR|JAI|VEERU'],
    ['Punjabi hitmakers', 'AP DHILLON|KARAN AUJLA|DILJIT DOSANJH|SHUBH'],
    ['Shubh ___', 'LABH|MUHURAT|VIVAH|RATRI'],
    ['Films set in Delhi', 'RANG DE BASANTI|FUKREY|VICKY DONOR|BAND BAAJA BAARAAT'],
  ),
  b(
    ['Stranger Things kids', 'ELEVEN|DUSTIN|LUCAS|WILL', 'MAX'],
    ['Rivers', 'YAMUNA|NARMADA|KAVERI|GODAVARI'],
    ['Delhi hospitals', 'AIIMS|SAFDARJUNG|MAX|GANGA RAM'],
    ['Buried in Delhi', 'HUMAYUN|ISA KHAN|ADHAM KHAN|SIKANDAR LODI', 'SAFDARJUNG'],
  ),
  b(
    ['Lucky charms', 'HORSESHOE|NIMBU MIRCHI|LADYBIRD|FOUR-LEAF CLOVER'],
    ['Daft Punk songs', 'GET LUCKY|ONE MORE TIME|AROUND THE WORLD|DA FUNK'],
    ['Lucky Ali songs', 'O SANAM|NA TUM JAANO NA HUM|EK PAL KA JEENA|AAHISTA AAHISTA'],
    ['___ Ali', 'IMTIAZ|MUHAMMAD|SALIM|MAHERSHALA'],
  ),
  b(
    ['On a pool table', 'POCKET|CHALK|TRIANGLE|CUE'],
    ['Delhi slang', 'VELLA|JUGAAD|FAADU|SCENE'],
    ['Backstage', 'SCRIPT|CURTAIN|ACT|PROPS', 'CUE|SCENE'],
    ['Namkeen', 'BHUJIA|SEV|MIXTURE|CHIVDA'],
  ),
  b(
    ['Phones we once had', 'NOKIA|MOTOROLA|MICROMAX|BLACKBERRY'],
    ['Summer fruit', 'LITCHI|JAMUN|FALSA|AAM', 'BLACKBERRY'],
    ['Out for a walk', 'TREK|STROLL|RAMBLE|SAUNTER', 'HIKE'],
    ['Apps that are gone', 'ORKUT|VINE|HIKE|KOO'],
  ),
  b(
    ['Street food', 'MOMOS|GOLGAPPA|KULFI|JALEBI'],
    ['Old city names', 'BOMBAY|MADRAS|CALCUTTA|BANGALORE'],
    ['Flowers in Hindi', 'GULAB|GENDA|KAMAL|CHAMELI'],
    ['A. R. Rahman soundtracks', 'ROJA|TAAL|DIL SE|LAGAAN', 'BOMBAY'],
  ),
  b(
    ['Delhi winter', 'FOG|MOONGPHALI|GAJAK|RAZAI'],
    ['___ Nagar', 'SAROJINI|LAJPAT|KAMLA|RAJINDER'],
    ['Satyajit Ray films', 'PATHER PANCHALI|NAYAK|CHARULATA|MAHANAGAR'],
    ['Arctic Monkeys albums', 'AM|HUMBUG|THE CAR|SUCK IT AND SEE'],
  ),
  b(
    ['Fielding positions', 'GULLY|SLIP|POINT|COVER'],
    ['Parts of a book', 'SPINE|INDEX|PREFACE|CHAPTER', 'COVER'],
    ['Indian comics', 'TINKLE|NAGRAJ|CHACHA CHAUDHARY|AMAR CHITRA KATHA'],
    ['Zoya Akhtar films', 'GULLY BOY|LUCK BY CHANCE|THE ARCHIES|DIL DHADAKNE DO'],
  ),
  b(
    ['___ mode', 'SILENT|FLIGHT|DARK|BEAST'],
    ['Planets in Hindi', 'SHANI|BUDH|SHUKRA|MANGAL'],
    ['Tarantino films', 'KILL BILL|PULP FICTION|JACKIE BROWN|DEATH PROOF'],
    ['SZA songs', 'SNOOZE|GOOD DAYS|SATURN|LOW', 'KILL BILL'],
  ),
  b(
    ['___ FM', 'RED|FEVER|BIG|ISHQ'],
    ['Small settlements', 'GAON|PIND|DHANI|BASTI', 'HAMLET'],
    ['Shakespeare plays', 'OTHELLO|MACBETH|HAMLET|KING LEAR'],
    ['Vishal Bhardwaj films', 'MAQBOOL|OMKARA|HAIDER|KAMINEY'],
  ),
  b(
    ['Khans in the movies', 'SHAH RUKH|SALMAN|AAMIR|IRRFAN'],
    ['Delhi food legends', 'KARIM’S|MOTI MAHAL|GULATI|BIKANERVALA'],
    ['Lutyens’ Delhi roads', 'AKBAR|HUMAYUN|ASHOKA|PRITHVIRAJ'],
    ['Booker Prize winners', 'ARUNDHATI ROY|KIRAN DESAI|ARAVIND ADIGA|SALMAN RUSHDIE'],
  ),
]);
