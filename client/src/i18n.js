/* Dclean i18n: svenska (standard) + engelska.
   Språket sparas i localStorage ('dclean-lang'). UI-texter i koden är
   svenska; vid engelska översätts textnoder/attribut via ordboken nedan
   (exakta fraser + mönster för dynamiska texter med namn/belopp/datum).
   Servertexter (fel, notiser, tjänstenamn) översätts när de matchar. */

export const LANG_KEY = 'dclean-lang';
export const getLang = () => {
  try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'sv'; } catch { return 'sv'; }
};
export const setLang = (lang) => {
  try { localStorage.setItem(LANG_KEY, lang === 'en' ? 'en' : 'sv'); } catch { /* privat läge */ }
};
export const locale = () => (getLang() === 'en' ? 'en-GB' : 'sv-SE');
export const t = (sv, en) => (getLang() === 'en' ? en : sv);

const EN = {
  // Nav / allmänt
  'Hem': 'Home', 'Våra städare': 'Our cleaners', 'Jobba hos oss': 'Work with us',
  'Jobba hos Dclean': 'Work at Dclean', 'Om oss': 'About us', 'Logga in': 'Log in',
  'Logga ut': 'Log out', 'Skapa konto': 'Create account', 'Boka städning': 'Book cleaning',
  'Skapa kundkonto': 'Create customer account', 'Skapa arbetarkonto': 'Create worker account',
  'Städare': 'Cleaners', 'Jobba': 'Work', 'Bokningar': 'Bookings', 'Notiser': 'Notifications',
  'Konto': 'Account', 'Meddelanden': 'Messages', 'Skriv meddelande': 'Write a message',
  'Ring i appen': 'Call in the app', 'Öppna i Google Maps': 'Open in Google Maps',
  'Karta i Dclean': 'Map in Dclean', 'Hitta adressen': 'Find the address',
  'Vad vill du göra idag?': 'What would you like to do today?',
  'Dina uppdrag och din dag.': 'Your jobs and your day.',
  'Nästa bokning': 'Next booking', 'Nästa uppdrag': 'Next job',
  'Profil': 'Profile', 'Adress': 'Address', 'Betalning': 'Payment',
  'Säkerhet / BankID': 'Security / BankID', 'Inställningar': 'Settings',
  'Pris & material': 'Price & supplies', 'Dokument & galleri': 'Documents & gallery',
  'Sparade adresser': 'Saved addresses', 'Favoriter': 'Favourites',
  'Återkommande': 'Recurring', 'Lediga uppdrag': 'Available jobs',
  'Schema': 'Schedule', 'Mitt schema': 'My schedule', 'Dag': 'Day', 'Vecka': 'Week', 'Månad': 'Month',
  'Idag': 'Today', 'Föregående': 'Previous', 'Nästa': 'Next', 'Laddar schema…': 'Loading schedule…',
  'Inkomst före skatt': 'Income before tax', 'Bokad tid': 'Booked time',
  'Inkomst per vecka': 'Income per week', 'Inga uppdrag.': 'No jobs.',
  'Bokade timmar': 'Booked hours',
  'Denna vecka': 'This week', 'Denna månad': 'This month',
  'Kommande': 'Upcoming', 'Klart': 'Completed',
  'Beräknat arvode kommande': 'Estimated upcoming fee',
  'Arvode i saldo': 'Fee in balance',
  'Klart, väntar släppning': 'Completed, awaiting release',
  'Arvodet kommer in i saldot först när uppdraget är klart och släppt.':
    'The fee enters your balance only when the job is completed and released.',
  'Timmar och beräknat arvode per vecka': 'Hours and estimated fee per week',
  'Lediga luckor:': 'Free gaps:', 'Ledig dag': 'Day off',
  'Ändra arbetsdagar och blockerade dagar': 'Change work days and blocked days',
  'Uppdrag, lediga luckor och inkomst per dag, vecka och månad.': 'Jobs, free gaps and income per day, week and month.',
  'Uppdrag, luckor och inkomst': 'Jobs, gaps and income',
  'Dag, vecka och månad med inkomst': 'Day, week and month with income',
  'Nytt städuppdrag nära dig!': 'New cleaning job near you!',
  'Nytt städuppdrag': 'New cleaning job',
  'Exakt adress visas för granskade arbetare i erbjudandet. Kontaktuppgifter visas aldrig – all kontakt sker i appen.':
    'The exact address is shown to vetted workers in the offer. Contact details are never shown – all contact happens in the app.',
  'Hinner du till nästa adress?': 'Can you make it to the next address?',
  'Reseplan': 'Travel plan',
  'Ja, jag hinner': 'Yes, I can make it',
  'Ja, jag hinner – acceptera': 'Yes, I can make it – accept',
  'Nej, jag hinner inte – skippa': 'No, I cannot make it – skip',
  'Nej/skippa': 'No/skip',
  'Du skippade erbjudandet utan påföljd.': 'You skipped the offer with no penalty.',
  'Exakt adress och restid visas direkt. Tight övergång kräver ditt Ja, jag hinner.':
    'Exact address and travel time are shown right away. A tight transition requires your Yes, I can make it.',
  'Du får efter slutfört arbete': 'You receive after completed work',
  'Först att acceptera får uppdraget. Att läsa erbjudandet reserverar ingenting.':
    'The first to accept gets the job. Reading the offer reserves nothing.',
  'Acceptera uppdraget': 'Accept the job',
  'Jag hinner – acceptera': 'I can make it – accept',
  'För tight – skicka vidare': 'Too tight – pass it on',
  'Restidskort': 'Travel card', 'Restiden räcker': 'Travel time is enough',
  'Tight restid – kontrollera': 'Tight travel time – check',
  'Tight restid': 'Tight travel time',
  'Överlappar annat uppdrag': 'Overlaps another job',
  'Avstånd': 'Distance', 'Restid': 'Travel time', 'Buffert': 'Buffer',
  'Ledig lucka': 'Free gap', 'Åk senast': 'Leave by',
  'Du får före skatt': 'You receive before tax',
  'Kunden betalar': 'Customer pays', 'Dclean serviceavgift': 'Dclean service fee',
  'Materialtillägg till dig': 'Supplies supplement to you',
  'Beräknat kvar efter skatt': 'Estimated left after tax',
  'Skatten är en uppskattning och dras inte av Dclean.': 'Tax is an estimate and is not deducted by Dclean.',
  'Smart dagsplanering': 'Smart day planner',
  'Rutt, lediga luckor och förslag som fyller dagen.': 'Route, free gaps and suggestions that fill your day.',
  'Rutt, luckor och förslag nära dig': 'Route, gaps and suggestions near you',
  'Rutt, luckor och förslag': 'Route, gaps and suggestions',
  'Dagens rutt': "Today's route", 'Lediga luckor': 'Free gaps',
  'Förslag nära dig': 'Suggestions near you',
  'Inkomstmål': 'Income goal',
  'Ditt mål per månad och hur det går.': 'Your monthly goal and your progress.',
  'Se hur mycket som saknas den här månaden': 'See how much is left this month',
  'Mitt inkomstmål': 'My income goal',
  'Mål per månad (kr före skatt)': 'Monthly goal (SEK before tax)',
  'Spara mål': 'Save goal', 'Klart den här månaden': 'Done this month',
  'Accepterat, kommer': 'Accepted, upcoming', 'Totalt planerat': 'Total planned',
  'Problemcenter': 'Problem centre', 'Problem': 'Problems',
  'Att åtgärda': 'To fix', 'Reklamationer': 'Complaints',
  'Utan städare': 'Without a cleaner', 'Uppdrag utan städare': 'Jobs without a cleaner',
  'Sena skip': 'Late skips', 'Inget här. Allt lugnt.': 'Nothing here. All calm.',
  'Boka samma städare igen': 'Book the same cleaner again',
  'Jag är sjuk – hitta ersättare': 'I am ill – find a replacement',
  'Jag är sjuk': 'I am ill',
  'Exakt adress, restidskort och arvode. Ett tryck för att acceptera.': 'Exact address, travel card and pay. One tap to accept.',
  'Först att acceptera får uppdraget. Att läsa sidan reserverar ingenting.': 'The first to accept gets the job. Reading this page reserves nothing.',

  'Visa senare under Lediga uppdrag': 'View later under Available jobs',
  'Uppdraget är ditt! Det ligger nu i ditt schema.': 'The job is yours! It is now in your schedule.',
  'Uppdraget accepterades av en annan arbetare.': 'The job was accepted by another worker.',
  'Kan du inte arbeta den här tiden?': 'Can you not work at this time?',
  'Släpp / omfördela uppdrag': 'Release / reassign job',
  'Skippa uppdraget gratis': 'Skip the job for free',
  'Skippa uppdraget (med varning)': 'Skip the job (with warning)',
  'Ja, skippa uppdraget': 'Yes, skip the job',
  'Anledning (valfritt)': 'Reason (optional)',
  'T.ex. sjuk, familjeskäl, annat arbete': 'E.g. ill, family reasons, other work',
  'Släpp uppdraget till andra arbetare': 'Release the job to other workers',
  'Erbjudanden & skip': 'Offers & skips',
  'Erbjudanden (snabbokning)': 'Offers (quick booking)',
  'Skip och omfördelning': 'Skips and reassignment',
  'E-postkö': 'Email queue', 'Bearbeta e-postkö': 'Process email queue',
  'Uppdatera': 'Refresh', 'Inga erbjudanden ännu': 'No offers yet',
  'Inga skip ännu.': 'No skips yet.', 'Ingen e-post i kön.': 'No email in the queue.',

  'Mina uppdrag': 'My jobs', 'Uppdrag': 'Jobs', 'Bokning': 'Booking',
  'Skriv eller ring direkt i appen.': 'Message or call directly in the app.',
  'Skriv eller ring kunden direkt i appen.': 'Message or call the customer directly in the app.',
  'Inga meddelanden ännu': 'No messages yet', 'Snabbmeddelanden': 'Quick messages',
  'Hej! Jag är på väg.': 'Hi! I am on my way.', 'Jag är framme nu.': 'I have arrived now.',
  'Jag blir lite sen.': 'I will be a little late.', 'Välkommen!': 'Welcome!',
  'Jag är hemma.': 'I am at home.', 'Tack så mycket!': 'Thank you very much!',
  'Språk': 'Language',
  'Hjälp – så fungerar Dclean': 'Help – how Dclean works',
  'Öppna': 'Open', 'Visa': 'View', 'Ny': 'New', 'Spara': 'Save', 'Admin': 'Admin', 'Adminpanel': 'Admin panel', 'Arbetarpanel': 'Worker panel',
  'Mina bokningar': 'My bookings', 'Notifikationer': 'Notifications',
  'Inga notifikationer ännu.': 'No notifications yet.', 'Mobilmeny': 'Mobile menu',
  'Dclean – startsida': 'Dclean – home', 'Tillbaka': 'Back', 'Avbryt': 'Cancel',
  'Spara': 'Save', 'Spara ändringar': 'Save changes', 'Stäng': 'Close', 'Ta bort': 'Delete',
  'Redigera': 'Edit', 'Sök': 'Search', 'Rensa': 'Clear', 'Vänta…': 'Please wait…',
  'Ladda om sidan': 'Reload page', 'Till startsidan': 'Go to homepage',
  'Något gick fel på den här sidan': 'Something went wrong on this page',
  'Dina uppgifter är sparade. Gå tillbaka till startsidan eller ladda om sidan och försök igen.':
    'Your details are saved. Go back to the homepage or reload the page and try again.',
  'Något gick fel. Försök igen.': 'Something went wrong. Please try again.',
  'Uppladdningen misslyckades': 'Upload failed',
  '– snabb och smidig städning för hem, kontor och lokal.': '– fast, easy cleaning for homes, offices and premises.',
  'Grundat av Omid Nikzad, systemutvecklare. Betalningen släpps först när arbetet är slutfört.':
    'Founded by Omid Nikzad, system developer. Payment is released only when the work is completed.',
  // Startsida
  'Dclean · Hem · Kontor · Lokal': 'Dclean · Home · Office · Premises',
  'Snabb & billig städning,': 'Fast & affordable cleaning,',
  'bokad på en minut': 'booked in a minute',
  'Dclean kopplar dig med granskade städare nära dig. Välj din egen favorit bland profiler med betyg och recensioner – eller låt oss skicka den närmaste lediga direkt. Du betalar tryggt i appen och pengarna släpps först när jobbet är klart.':
    'Dclean connects you with vetted cleaners near you. Choose your own favourite from profiles with ratings and reviews – or let us send the nearest available cleaner right away. You pay securely in the app and the money is released only when the job is done.',
  'Postnummer': 'Postcode', 'T.ex. 211 45': 'E.g. 211 45', 'Sök städare': 'Search cleaners',
  'Namn, område, färdighet…': 'Name, area, skill…', 'Namn, område, språk…': 'Name, area, language…',
  'Välj städare själv': 'Choose a cleaner yourself',
  'Snabbokning – närmaste lediga': 'Quick booking – nearest available',
  'Hittar position…': 'Finding location…', 'Position aktiv': 'Location active',
  'Använd min position': 'Use my location',
  'Granskade & godkända städare': 'Vetted & approved cleaners',
  'Hem, kontor & lokal': 'Home, office & premises',
  'Betyg från riktiga kunder': 'Ratings from real customers',
  'Betalning släpps efter slutfört jobb': 'Payment released after completed job',
  'Våra tjänster': 'Our services',
  'Priserna gäller vid ”Snabbast möjligt”. Väljer du en egen städare gäller städarens timpris.':
    'Prices apply to “Fastest possible”. If you choose your own cleaner, the cleaner’s hourly rate applies.',
  '/ timme': '/ hour', 'Våra städare nära dig': 'Our cleaners near you', 'nära dig': 'near you',
  'Städarna har nivåer efter slutförda jobb och betyg:': 'Cleaners have levels based on completed jobs and ratings:',
  'Guld': 'Gold', 'Silver': 'Silver', 'Brons': 'Bronze',
  '(50+ jobb, betyg 4,7+) visas först, sedan': '(50+ jobs, rating 4.7+) are shown first, then',
  '(20+ jobb, betyg 4,5+) och': '(20+ jobs, rating 4.5+) and',
  'Alla städare är granskade och godkända av admin innan de får ta uppdrag. Klicka på ett kort för profil, jobbgalleri och recensioner – eller snabboka så skickas uppdraget automatiskt till närmaste lediga.':
    'All cleaners are vetted and approved by admin before they can take jobs. Click a card for profile, job gallery and reviews – or quick-book and the job is sent automatically to the nearest available cleaner.',
  'Postnummer (för avstånd)': 'Postcode (for distance)', 'Tjänst': 'Service',
  'Alla tjänster': 'All services', 'Datum (ledig i kalender)': 'Date (available in calendar)',
  'Tid': 'Time', 'Timmar': 'Hours', 'Sortera': 'Sort by',
  'Nivå – Guld först': 'Level – Gold first', 'Närmast först': 'Nearest first',
  'Bäst betyg': 'Best rating', 'Lägsta pris': 'Lowest price', 'Hittar…': 'Finding…',
  'Närmast mig': 'Nearest me', 'Visa lista': 'Show list', 'Visa karta': 'Show map',
  'Hämtar städare…': 'Loading cleaners…', 'Inga städare hittades': 'No cleaners found',
  'Prova ett annat postnummer eller rensa filtren.': 'Try another postcode or clear the filters.',
  'Så fungerar det': 'How it works', 'Boka på ditt sätt': 'Book your way',
  'bland profiler med betyg, galleri och recensioner – eller': 'from profiles with ratings, gallery and reviews – or',
  'snabboka': 'quick-book',
  'så går uppdraget automatiskt till närmaste lediga. Betalningen dras och hålls säkert.':
    'and the job goes automatically to the nearest available cleaner. Payment is taken and held securely.',
  'Städaren kommer': 'The cleaner arrives',
  'Din valda städare får uppdraget direkt – vid snabbokning accepterar första lediga städare nära dig. Varje städare har ett personligt Dclean-ID som du kontrollerar vid dörren, så du vet att rätt person kommer.':
    'Your chosen cleaner gets the job directly – with quick booking, the first available cleaner near you accepts. Every cleaner has a personal Dclean ID that you check at the door, so you know the right person is coming.',
  'Rent & klart': 'Clean & done',
  'Bekräfta att du är nöjd inom 48 timmar (eller reklamera) – sedan släpps betalningen. Lämna gärna feedback till din städare!':
    'Confirm you are satisfied within 48 hours (or complain) – then payment is released. Feel free to leave feedback for your cleaner!',
  'Jobba hos Dclean – tjäna pengar på dina villkor': 'Work at Dclean – earn money on your terms',
  'Så enkelt är det att börja: skapa konto, fyll i din profil och ladda upp CV. När admin har granskat och godkänt dig blir kontot aktivt och du kan ta emot uppdrag nära dig. Du bestämmer själv dina tider, sätter ditt timpris med hjälp av vårt prisförslag och får betalt efter varje slutfört jobb – direkt till ditt bankkonto.':
    'Getting started is easy: create an account, fill in your profile and upload your CV. Once admin has reviewed and approved you, your account becomes active and you can receive jobs near you. You decide your own hours, set your hourly rate with help from our price suggestion and get paid after every completed job – straight to your bank account.',
  'Bestäm själv när och var du jobbar': 'Decide yourself when and where you work',
  'Sätt ditt eget pris – vi föreslår ett rimligt spann': 'Set your own price – we suggest a reasonable range',
  'Följ saldo och utbetalningar i appen': 'Track balance and payouts in the app',
  'Ansök som städare': 'Apply as a cleaner', 'Om Dclean': 'About Dclean',
  'Dclean föddes ur en enkel idé: det ska vara snabbt, smidigt och tryggt att få professionell städning – och lika enkelt för duktiga städare att hitta uppdrag och tjäna pengar på egna villkor.':
    'Dclean was born from a simple idea: getting professional cleaning should be fast, easy and safe – and just as easy for skilled cleaners to find jobs and earn money on their own terms.',
  'Idén och plattformen skapades av': 'The idea and platform were created by',
  ', systemutvecklare, som byggde Dclean från grunden: bokning, profiler med recensioner, säker betalning och granskning av alla städare innan de får ta uppdrag.':
    ', a system developer who built Dclean from the ground up: booking, profiles with reviews, secure payment and vetting of all cleaners before they can take jobs.',
  'Vår vision är att bli det självklara valet för hem-, kontors- och lokalstädning – med kvalitet, transparens och nöjda kunder och städare i centrum.':
    'Our vision is to become the obvious choice for home, office and premises cleaning – with quality, transparency and happy customers and cleaners at the centre.',
  'Räkna ut ditt pris med RUT': 'Calculate your price with RUT',
  'Med': 'With', 'RUT-avdrag': 'RUT deduction', 'betalar du bara': 'you pay only',
  'hälften av arbetskostnaden': 'half the labour cost',
  'för hemstädning. Dra i reglagen och se vad städningen kostar före och efter RUT.':
    'for home cleaning. Move the sliders and see what cleaning costs before and after RUT.',
  'Uppskattning: RUT ger 50 % av arbetskostnaden om du har rätt till avdraget. Priserna i appen visas före RUT.':
    'Estimate: RUT covers 50% of the labour cost if you are eligible. Prices in the app are shown before RUT.',
  'Antal timmar:': 'Number of hours:', 'Timpris:': 'Hourly rate:',
  'Tillfällen per månad': 'Sessions per month',
  '1 gång (var fjärde vecka)': 'Once (every four weeks)',
  '2 gånger (varannan vecka)': 'Twice (every two weeks)',
  '4 gånger (varje vecka)': '4 times (every week)',
  'Pris före RUT': 'Price before RUT', 'RUT-avdrag (50 %)': 'RUT deduction (50%)',
  'Du betalar': 'You pay', 'Återkommande bokning ger dessutom 3–10 % rabatt.':
    'Recurring bookings also give a 3–10% discount.',
  'Karta över städare nära dig': 'Map of cleaners near you', 'Du är här': 'You are here',
  'Ingen positionsdata för städarna ännu – sortera med postnummer eller tryck på ”Använd min position”.':
    'No location data for the cleaners yet – sort by postcode or tap “Use my location”.',
  'Ungefärliga områden – exakt adress visas först vid bekräftad bokning.':
    'Approximate areas – the exact address is shown only after a confirmed booking.',
  'Din webbläsare stöder inte position – använd postnummer i stället.':
    'Your browser does not support location – use postcode instead.',
  'Position hittad – visar närmaste städare först.': 'Location found – showing nearest cleaners first.',
  'Kunde inte hämta position. Tillåt platsåtkomst eller använd postnummer.':
    'Could not get location. Allow location access or use postcode.',
  // Tjänster / badges / nivåer (servertexter)
  'Hemstädning': 'Home cleaning', 'Storstädning': 'Deep cleaning',
  'Flyttstädning': 'Move-out cleaning', 'Fönsterputs': 'Window cleaning',
  'Kontorsstädning': 'Office cleaning', 'Lokalstädning': 'Premises cleaning',
  'Topprankad': 'Top rated', 'Mycket omtyckt': 'Much liked', 'Erfaren proffs': 'Experienced pro',
  '5+ års erfarenhet': '5+ years of experience', 'Tillgänglig nu': 'Available now',
  'Ny städare': 'New cleaner', 'Högsta nivån': 'Highest level',
  'Pris enligt tjänst': 'Price by service', 'Pris enligt vald tjänst': 'Price by selected service',
  'Boka': 'Book', 'Vald': 'Selected', 'Spara som favorit': 'Save as favourite',
  'Logga in som kund för att spara favoriter': 'Log in as a customer to save favourites',
  'Sparad som favorit': 'Saved as favourite', 'Borttagen från favoriter': 'Removed from favourites',
  'Område ej angivet': 'Area not specified', 'år': 'years',
  'Tar med egna medel & utrustning': 'Brings own supplies & equipment',
  'Kunden tillhandahåller medel & utrustning': 'Customer provides supplies & equipment',
  'Egna medel eller kundens – du väljer': 'Own supplies or customer’s – you choose',
  'Städaren tar med egna medel & utrustning': 'The cleaner brings own supplies & equipment',
  'Jag tillhandahåller medel & utrustning': 'I provide supplies & equipment',
  'Material & utrustning': 'Supplies & equipment',
  // Registrering / inloggning / aktivering
  'Välkommen tillbaka': 'Welcome back',
  'Logga in med mobilnummer, e-post eller användarnamn.': 'Log in with mobile number, email or username.',
  'Boka städning – skapa kundkonto': 'Book cleaning – create customer account',
  'Jobba hos Dclean – skapa arbetarkonto': 'Work at Dclean – create worker account',
  'Enkelt att börja som kund: namn, mobilnummer, e-post och lösenord. Du får en aktiveringskod direkt via e-post eller SMS, och kompletterar adress och betalning efter inloggning (steg 2).':
    'Easy to start as a customer: name, mobile number, email and password. You get an activation code right away by email or SMS, and complete address and payment after logging in (step 2).',
  'Ansök som städare: namn, mobilnummer, e-post och lösenord. Du får en aktiveringskod direkt via e-post eller SMS. Efter inloggning kompletterar du profil, CV och uppgifter (steg 2) – admin granskar och godkänner ansökan innan du kan ta uppdrag.':
    'Apply as a cleaner: name, mobile number, email and password. You get an activation code right away by email or SMS. After logging in you complete your profile, CV and details (step 2) – admin reviews and approves your application before you can take jobs.',
  'Namn': 'Name', 'Mobilnummer': 'Mobile number', '(krävs i profilen)': '(required in profile)',
  'Mobilnummer, e-post eller användarnamn': 'Mobile number, email or username',
  'E-post (aktiveringskod skickas hit)': 'Email (activation code is sent here)',
  'E-post': 'Email', '(valfritt vid SMS-aktivering)': '(optional with SMS activation)',
  'namn@exempel.se': 'name@example.com', 'Lösenord': 'Password', 'Minst 6 tecken': 'At least 6 characters',
  'Aktivera kontot med…': 'Activate your account with…',
  'Kod via e-post': 'Code by email', 'Gratis och direkt': 'Free and instant',
  'Kod via SMS': 'Code by SMS', 'Till mobilnumret': 'To your mobile number',
  'Så funkar det:': 'How it works:',
  'vi skickar en aktiveringskod direkt – välj e-post eller SMS ovan. Mobilnumret sparas i profilen och kan SMS-verifieras senare.':
    'we send an activation code right away – choose email or SMS above. Your mobile number is saved in your profile and can be SMS-verified later.',
  'Efter inloggning kompletterar du profilen i': 'After logging in you complete your profile in',
  'steg 2': 'step 2',
  'med en checklista (adress, betalning/Swish och Mobilt BankID). Du kan boka städning först när profilen är 100 % komplett.':
    'with a checklist (address, payment/Swish and Mobile BankID). You can book cleaning once your profile is 100% complete.',
  'med en checklista (profilbild, CV, adress/område, erfarenhet, färdigheter, timpris, bank/Swish och Mobilt BankID). Du syns i katalogen och kan ta uppdrag först när profilen är 100 % komplett och admin godkänt ansökan.':
    'with a checklist (profile photo, CV, address/area, experience, skills, hourly rate, bank/Swish and Mobile BankID). You appear in the catalogue and can take jobs only when your profile is 100% complete and admin has approved your application.',
  'Jag godkänner användarvillkoren: bokningar via Dclean i 12 månader, ingen direktbetalning utanför plattformen.':
    'I accept the terms: bookings via Dclean for 12 months, no direct payment outside the platform.',
  'Dölj villkor': 'Hide terms', 'Läs villkoren': 'Read the terms',
  'Bokningar som inleds via Dclean ska genomföras och betalas via Dclean i 12 månader. Vid brott kan kontot stängas av och serviceavgiften krävas in.':
    'Bookings started via Dclean must be carried out and paid via Dclean for 12 months. Breaches may lead to account closure and the service fee being claimed.',
  'Skapa kundkonto & få kod via e-post': 'Create customer account & get email code',
  'Skapa kundkonto & få SMS-kod': 'Create customer account & get SMS code',
  'Skapa arbetarkonto & få kod via e-post': 'Create worker account & get email code',
  'Skapa arbetarkonto & få SMS-kod': 'Create worker account & get SMS code',
  'Vill du jobba som städare i stället?': 'Want to work as a cleaner instead?',
  'Vill du boka städning i stället?': 'Want to book cleaning instead?',
  'Ny här?': 'New here?', 'Har du redan konto?': 'Already have an account?',
  'Steg 1 är klart! Bekräfta koden som skickades till': 'Step 1 done! Confirm the code sent to',
  'din e-post': 'your email', 'ditt mobilnummer': 'your mobile number',
  'Sedan kompletterar du profilen i steg 2 med checklistan i din panel.':
    'Then complete your profile in step 2 with the checklist in your panel.',
  'Fortsätt utan att verifiera nu': 'Continue without verifying now',
  'Du kan börja komplettera profilen direkt, men': 'You can start completing your profile right away, but',
  'du syns inte i katalogen och kan inte ta uppdrag förrän kontot är aktiverat med kod, profilen är 100 % komplett och admin godkänt ansökan.':
    'you will not appear in the catalogue and cannot take jobs until your account is activated with a code, your profile is 100% complete and admin has approved your application.',
  'du kan inte boka städning förrän kontot är aktiverat med kod och profilen är 100 % komplett.':
    'you cannot book cleaning until your account is activated with a code and your profile is 100% complete.',
  'Aktivera kontot med kod': 'Activate your account with a code',
  'Aktivera ditt konto': 'Activate your account',
  'Kod från e-postmeddelandet': 'Code from the email', '6 siffror': '6 digits',
  'Aktivera konto': 'Activate account', 'Skicka ny kod': 'Send new code',
  '6-siffrig kod': '6-digit code', 'TESTLÄGE': 'TEST MODE', 'testläge': 'test mode',
  'Kod skickad till din e-post': 'Code sent to your email',
  'SMS-kod skickad till ditt mobilnummer': 'SMS code sent to your mobile number',
  'Kontot är aktiverat': 'Your account is activated',
  'Du måste aktivera kontot innan du kan ta städuppdrag.': 'You must activate your account before taking cleaning jobs.',
  'Du måste aktivera kontot innan du kan boka städning.': 'You must activate your account before booking cleaning.',
  'Verifiera och aktivera': 'Verify and activate',
  'E-post aktiverad': 'Email activated', 'SMS-verifierad': 'SMS verified',
  'SMS ej verifierad – kan göras senare': 'SMS not verified – can be done later',
  'SMS kan verifieras senare': 'SMS can be verified later',
  'BankID-verifierad': 'BankID verified', 'Ej BankID-verifierad': 'Not BankID verified',
  'Verifiera med Mobilt BankID (test)': 'Verify with Mobile BankID (test)',
  'BankID-verifiering klar (testläge)': 'BankID verification done (test mode)',
  'Startar…': 'Starting…', 'Verifierar…': 'Verifying…',
  'TESTLÄGE – Mobilt BankID': 'TEST MODE – Mobile BankID',
  'I skarp drift öppnas BankID-appen här för signering. Inget personnummer eller kod ska skrivas in i Dclean.':
    'In live operation, the BankID app opens here for signing. Never enter a personal number or code in Dclean.',
  'Simulerad QR-kod för test. Tryck på knappen nedan för att bekräfta signeringen.':
    'Simulated QR code for testing. Press the button below to confirm the signing.',
  'Bekräfta test-signering': 'Confirm test signing', 'Avbryt': 'Cancel',
  'Identiteten är verifierad': 'Your identity is verified',
  'Verifierad identitet ökar förtroendet hos kunder och admin. Signering sker alltid i BankID-appen – aldrig med kod i Dclean.':
    'A verified identity increases trust with customers and admin. Signing always happens in the BankID app – never with a code in Dclean.',
  'Bara kundkonton kan boka städning.': 'Only customer accounts can book cleaning.',
  // Profil / komplettering
  'Min profil': 'My profile', 'Profil': 'Profile', 'Byt profilbild': 'Change profile photo',
  'Adress': 'Address', 'Gatuadress': 'Street address', 'Gata och nummer': 'Street and number',
  'Stad': 'City', 'Ort': 'Town', 'Område': 'Area', 'Arbetsområde': 'Work area',
  'Språk': 'Languages', 'Färdigheter': 'Skills', 'Erfarenhet (år)': 'Experience (years)',
  'Erfarenhet': 'Experience', 'Rubrik': 'Headline', 'Rubrik på profilen': 'Profile headline',
  '(visas under ditt namn)': '(shown under your name)', 'Om mig': 'About me',
  '(minst 30 tecken, obligatoriskt)': '(at least 30 characters, required)',
  'Beskrivning / bio': 'Description / bio', 'Bildtext': 'Caption',
  '(aktivering & inloggning – ny adress kräver ny e-postkod)': '(activation & login – a new address requires a new email code)',
  '(obligatoriskt i steg 2)': '(required in step 2)', '(valfritt)': '(optional)',
  'Vad gäller för dina uppdrag?': 'What applies to your jobs?',
  'Jag tar med egna medel & utrustning': 'I bring my own supplies & equipment',
  'Båda – kunden väljer vid bokning': 'Both – the customer chooses when booking',
  'Materialtillägg per tillfälle (kr)': 'Supplies surcharge per session (SEK)',
  '(0–300, går oavkortat till dig)': '(0–300, goes to you in full)',
  'Vad ingår / vad behöver kunden ställa fram?': 'What is included / what should the customer provide?',
  '(visas i profilen)': '(shown in your profile)', 'Mobil & identitet': 'Mobile & identity',
  'Bank & Swish': 'Bank & Swish', 'Nuvarande konto:': 'Current account:',
  'Kontoinnehavare': 'Account holder', 'Clearingnummer': 'Clearing number',
  'Kontonummer': 'Account number', '(alternativ)': '(alternative)',
  'Nuvarande Swish:': 'Current Swish:', 'Swish-nummer': 'Swish number',
  'Utbetalningar körs i': 'Payouts run in',
  'tills Dclean kopplat riktigt bank-/betaltjänstavtal – inga riktiga överföringar görs ännu.':
    'until Dclean has a real bank/payment agreement – no real transfers are made yet.',
  'Spara profil': 'Save profile', 'Bilden är nu på din profil': 'The photo is now on your profile',
  'Komplettera nu': 'Complete now',
  'Du syns inte i katalogen och kan inte ta uppdrag förrän alla obligatoriska punkter är klara (och admin godkänt ansökan).':
    'You will not appear in the catalogue and cannot take jobs until all required items are done (and admin has approved your application).',
  'Du kan inte boka städning förrän alla obligatoriska punkter är klara.':
    'You cannot book cleaning until all required items are done.',
  'Ditt arbetsområde på kartan': 'Your work area on the map', 'Din position': 'Your location',
  'är sparad – kunder ser ungefärligt avstånd till dig.': 'is saved – customers see the approximate distance to you.',
  'är inte sparad ännu.': 'is not saved yet.',
  'Webbläsaren stöder inte position.': 'The browser does not support location.',
  'Kunde inte hämta position – tillåt platsåtkomst.': 'Could not get location – allow location access.',
  'bankkonto eller Swish krävs för utbetalning': 'bank account or Swish required for payout',
  'Swish krävs för betalning': 'Swish required for payment',
  'Hit betalas din ersättning ut efter slutfört arbete.': 'Your pay is paid out here after completed work.',
  'Används vid återbetalning.': 'Used for refunds.', 'Inget konto sparat ännu.': 'No account saved yet.',
  'Dokument (CV / ID)': 'Documents (CV / ID)',
  'Ladda upp CV, ID-handling eller F-skattsedel. PDF/JPG/PNG, max 5 MB. Dokumenten syns bara för admin.':
    'Upload CV, ID document or F-tax certificate. PDF/JPG/PNG, max 5 MB. Documents are visible only to admin.',
  'Dokumenttyp': 'Document type', 'ID-handling': 'ID document', 'Certifikat': 'Certificate',
  'Övrigt': 'Other', 'Fil': 'File', 'Inga dokument uppladdade ännu.': 'No documents uploaded yet.',
  'Ladda ner': 'Download', 'Kunde inte hämta dokumentet': 'Could not fetch the document',
  'Mitt jobbgalleri': 'My job gallery', 'Bild (JPG/PNG)': 'Photo (JPG/PNG)',
  'Inga galleribilder ännu.': 'No gallery photos yet.', 'Bild från utfört jobb': 'Photo from completed job',
  'Jobbgalleri': 'Job gallery', 'Förstorad bild': 'Enlarged photo',
  // Arbetarprofil
  'Hämtar profil…': 'Loading profile…', 'Alla städare': 'All cleaners', 'Betyg': 'Rating',
  'Slutförda jobb': 'Completed jobs', 'Recensioner': 'Reviews',
  'Inga recensioner ännu': 'No reviews yet',
  'Granskad och godkänd av admin': 'Vetted and approved by admin',
  'Lediga dagar': 'Available days', 'Godkänd städare': 'Approved cleaner',
  'Väntar på godkännande': 'Waiting for approval',
  // Kalender
  'Min kalender': 'My calendar', 'Laddar kalender…': 'Loading calendar…',
  'Hämtar kalender…': 'Loading calendar…', 'Ledig': 'Available', 'Blockerad': 'Blocked',
  'Bokad': 'Booked', 'Idag': 'Today', 'Föregående månad': 'Previous month',
  'Nästa månad': 'Next month', 'Blockera period': 'Block period', 'Öppna period': 'Open period',
  'Återställ': 'Reset', 'Snabbval för månaden': 'Quick choices for the month',
  'Blockera helger': 'Block weekends', 'Öppna vardagar': 'Open weekdays',
  'Rensa blockeringar': 'Clear blocks', 'Veckoschema': 'Weekly schedule',
  'Detta gäller varje vecka om du inte öppnar eller blockerar en enskild dag i kalendern.':
    'This applies every week unless you open or block a single day in the calendar.',
  'Spara veckoschema': 'Save weekly schedule', 'Veckoschemat är sparat': 'Weekly schedule saved',
  'Perioden är blockerad': 'The period is blocked', 'Perioden är öppen': 'The period is open',
  'Dagarna följer veckoschemat igen': 'The days follow the weekly schedule again',
  'Helgerna är blockerade': 'Weekends are blocked', 'Vardagarna är öppna': 'Weekdays are open',
  'Blockeringarna är borttagna': 'Blocks removed',
  'Ingen period vald – tryck på en dag för att växla den direkt.':
    'No period selected – tap a day to toggle it directly.',
  'Huvudströmbrytaren är avstängd: arbetaren tar inga nya uppdrag förrän den slås på igen.':
    'The master switch is off: the worker takes no new jobs until it is switched on again.',
  'Tillgänglig för nya uppdrag': 'Available for new jobs',
  'Tillgänglig för uppdrag': 'Available for jobs', 'Tillgänglig': 'Available',
  'Ej tillgänglig': 'Not available', 'Pausad – inga nya uppdrag': 'Paused – no new jobs',
  'Du är tillgänglig för uppdrag': 'You are available for jobs',
  'Du är pausad och får inga nya uppdrag': 'You are paused and receive no new jobs',
  'Måndag': 'Monday', 'Tisdag': 'Tuesday', 'Onsdag': 'Wednesday', 'Torsdag': 'Thursday',
  'Fredag': 'Friday', 'Lördag': 'Saturday', 'Söndag': 'Sunday',
  'Mån': 'Mon', 'Tis': 'Tue', 'Ons': 'Wed', 'Tor': 'Thu', 'Fre': 'Fri', 'Lör': 'Sat', 'Sön': 'Sun',
  // Bokning / kundpanel
  'Boka städning, följ dina bokningar och hantera favoriter och adresser.':
    'Book cleaning, track your bookings and manage favourites and addresses.',
  'Hur vill du boka?': 'How do you want to book?',
  'Bläddra bland städare nära dig, jämför betyg och timpris och välj din favorit. Pris = städarens timpris.':
    'Browse cleaners near you, compare ratings and hourly rates and choose your favourite. Price = the cleaner’s hourly rate.',
  'Snabbokning – automatiskt': 'Quick booking – automatic', 'Detaljer': 'Details',
  'Antal timmar': 'Number of hours', 'Datum': 'Date', 'Ny adress…': 'New address…',
  'Önskemål': 'Wishes', 'Jag tillåter före/efter-bilder': 'I allow before/after photos',
  'Städaren tar med eget': 'The cleaner brings their own', 'Jag tillhandahåller': 'I provide them',
  'Du ställer fram medel, trasor/mopp och dammsugare. Inget tillägg.':
    'You provide supplies, cloths/mop and a vacuum. No surcharge.',
  'Din förberedelse-checklista före städningen': 'Your preparation checklist before cleaning',
  'Checklistan följer med bokningen så du kan bocka av punkterna i appen.':
    'The checklist follows the booking so you can tick off items in the app.',
  'Förberedelse-checklista före städningen': 'Preparation checklist before cleaning',
  'Hur kommer städaren in?': 'How does the cleaner get in?', 'Jag är hemma': 'I am home',
  'Nyckel / kodlåda': 'Key / code box', 'Fjärrverifiering': 'Remote verification',
  'Jag är inte hemma – fjärrverifiering': 'I am not home – remote verification',
  'Instruktioner för nyckel/kodlåda': 'Instructions for key/code box',
  'Gör till återkommande bokning': 'Make it a recurring booking', 'Hur ofta?': 'How often?',
  'Pris': 'Price', 'Materialtillägg (städaren tar med eget)': 'Supplies surcharge (cleaner brings their own)',
  'Med RUT-avdrag (50 % på arbetet) betalar du ca': 'With RUT deduction (50% on labour) you pay approx.',
  'Totalt att betala': 'Total to pay', 'Så funkar betalningen:': 'How payment works:',
  'beloppet dras vid bokning och': 'the amount is taken at booking and',
  'hålls säkert': 'held securely', 'Testläge:': 'Test mode:',
  'betalningen simuleras – inga riktiga pengar dras.': 'payment is simulated – no real money is taken.',
  'Betalningssätt': 'Payment method', 'Snabbt & enkelt (testläge)': 'Fast & easy (test mode)',
  'Kort': 'Card', 'Kortbetalning (testläge)': 'Card payment (test mode)',
  'I skarp drift bekräftar du betalningen i Swish-appen.': 'In live operation you confirm payment in the Swish app.',
  'Välj en städare nedan för att fortsätta.': 'Choose a cleaner below to continue.',
  'Välj din städare': 'Choose your cleaner', 'Vald:': 'Selected:',
  'Vald städare': 'Selected cleaner', 'Avboka': 'Cancel booking', 'Boka igen': 'Book again',
  'Dricks (valfritt)': 'Tip (optional)', 'Allt bra (valfritt)': 'All good (optional)', 'Feedback (valfritt)': 'Feedback (optional)',
  'Reklamera': 'Complain',
  'Städningen är klar. Du behöver inte göra något. Reklamera inom 48h om något är fel.': 'Cleaning is complete. You do not need to do anything. Complain within 48h if something is wrong.',
  'Du behöver inte göra något. Betalningen släpps automatiskt efter 48 timmar om du inte reklamerar.': 'You do not need to do anything. Payment is released automatically after 48 hours unless you complain.',
  'Automatisk utbetalning': 'Automatic payout',
  'Enkel 1–5. Feedback påverkar aldrig betalningen.': 'Simple 1–5. Feedback never affects payment.',
  'Helt valfritt. Hela dricksen går oavkortat till städaren och påverkar inte den ordinarie utbetalningen.':
    'Completely optional. The whole tip goes to the cleaner and does not affect the ordinary payout.',
  'Eller eget belopp (10–2 000 kr)': 'Or your own amount (SEK 10–2,000)',
  'Recension': 'Review', 'Skicka recension': 'Send review',
  'Vad var du inte nöjd med?': 'What were you not satisfied with?',
  'Bild': 'Photo', '(valfritt, JPG/PNG)': '(optional, JPG/PNG)',
  'Skicka reklamation': 'Send complaint', 'Kommande tillfällen:': 'Upcoming sessions:',
  'Hoppa över nästa': 'Skip next', 'Pausa': 'Pause', 'Återuppta': 'Resume',
  'Serien är avslutad.': 'The series has ended.', 'Standard': 'Default',
  'Standardadress': 'Default address', 'Redigera adress': 'Edit address',
  'Ny adress': 'New address', 'Lägg till adress': 'Add address',
  'Inga bokningar ännu': 'No bookings yet',
  'Din första städning är bara några klick bort.': 'Your first cleaning is just a few clicks away.',
  'Inga återkommande bokningar': 'No recurring bookings',
  'Välj en städare under Boka och kryssa i ”Gör till återkommande bokning” – varje vecka ger 10 % rabatt, varannan 5 % och var fjärde 3 %.':
    'Choose a cleaner under Book and tick “Make it a recurring booking” – weekly gives 10% off, every two weeks 5% and every four weeks 3%.',
  'Inga favoriter ännu': 'No favourites yet',
  'Tryck på hjärtat på en städare så sparas hen här för snabb bokning.':
    'Tap the heart on a cleaner to save them here for quick booking.',
  'Lägg till hemmet, sommarstugan eller kontoret för snabbare bokning.':
    'Add your home, summer house or office for faster booking.',
  'Portkod, våning…': 'Door code, floor…',
  'Städaren är inte ledig den dagen/tiden. Välj en annan dag i kalendern.':
    'The cleaner is not available that day/time. Choose another day in the calendar.',
  'Välj en städare först, eller byt till ”Snabbast möjligt”.':
    'Choose a cleaner first, or switch to “Fastest possible”.',
  'Bokning skapad!': 'Booking created!',
  'Bokning skapad! Testläge: betalningen simulerades och hålls tills arbetet är klart.':
    'Booking created! Test mode: payment was simulated and is held until the work is done.',
  'Bokning skapad! Betalningen hålls säkert och släpps efter slutfört arbete.':
    'Booking created! Payment is held securely and released after completed work.',
  'Avbokat utan avgift – hela beloppet återbetalas.': 'Cancelled free of charge – the full amount is refunded.',
  'Tack för din recension!': 'Thank you for your review!',
  'Tack! Betalningen har släppts till städaren.': 'Thank you! Payment has been released to the cleaner.',
  'Reklamationen är skickad. Utbetalningen är fryst tills admin beslutat.':
    'Your complaint has been sent. Payout is frozen until admin decides.',
  'Vid snabbokning skickas uppdraget bara till städare som erbjuder ditt val.':
    'With quick booking, the job is sent only to cleaners offering your choice.',
  'Varje vecka': 'Every week', 'Varannan vecka': 'Every two weeks',
  'Var fjärde vecka': 'Every four weeks', 'Välj en ledig dag i kalendern': 'Choose an available day in the calendar',
  'Nästa tillfälle hoppas över.': 'The next session will be skipped.',
  'Serien är pausad.': 'The series is paused.', 'Serien är aktiv igen.': 'The series is active again.',
  'Avsluta den återkommande bokningen?': 'End the recurring booking?',
  'Avsluta den återkommande bokningen? Kommande tillfällen avbokas utan avgift.':
    'End the recurring booking? Upcoming sessions are cancelled free of charge.',
  // Bokningskort / status / betalning
  'Bokning': 'Booking', 'Städare:': 'Cleaner:', 'Kund': 'Customer', 'kund': 'customer',
  'Arbetare': 'Worker', 'arbetare': 'worker', 'Material:': 'Supplies:', 'Insläpp:': 'Entry:',
  'Identitet verifierad vid dörren': 'Identity verified at the door',
  'Kontrolleras vid dörren': 'Checked at the door',
  'Instruktionerna visas för städaren först när uppdraget accepterats och betalningen hålls.':
    'Instructions are shown to the cleaner only once the job is accepted and payment is held.',
  'Fjärrverifiering väntar på godkännande': 'Remote verification waiting for approval',
  'Kommer inte in – timer igång': 'Cannot get in – timer running',
  'Fototillstånd givet': 'Photo permission given',
  'Kunden har nekat fototillstånd': 'The customer has refused photo permission',
  'Exakt adress och kontaktuppgifter visas när bokningen är bekräftad och betald.':
    'Exact address and contact details are shown once the booking is confirmed and paid.',
  'Chatten är stängd.': 'The chat is closed.',
  'Reklamation öppen – utbetalningen är fryst': 'Complaint open – payout is frozen',
  'Väntar på städare': 'Waiting for a cleaner', 'Accepterad': 'Accepted',
  'Pågår': 'In progress', 'Slutförd': 'Completed', 'Slutförd & betygsatt': 'Completed & rated',
  'Avbokad': 'Cancelled', 'På väg': 'On the way', 'På plats': 'On site', 'Pausad': 'Paused',
  'Godkänd': 'Approved', 'Nekad': 'Rejected', 'Väntar': 'Waiting',
  'Hållen av Dclean': 'Held by Dclean',
  'Släpps automatiskt efter 48h': 'Released automatically after 48h', 'Automatisk utbetalning efter 48h': 'Automatic payout after 48h', 'Automatisk utbetalning (48h)': 'Automatic payout (48h)',
  'Fryst – reklamation granskas': 'Frozen – complaint under review',
  'Prisavdrag beslutat – resten släppt': 'Price deduction decided – rest released',
  'Släppt – redo för utbetalning': 'Released – ready for payout', 'Utbetald': 'Paid out',
  'Väntar på utbetalning': 'Waiting for payout', 'Att betala ut': 'To pay out',
  'Ej utbetald': 'Not paid out', 'Simulerad (test)': 'Simulated (test)',
  'Genomförd': 'Completed', 'Återbetald': 'Refunded', 'Misslyckad': 'Failed',
  'Ingen städare ännu – vi letar!': 'No cleaner yet – we are looking!',
  'Du tillhandahåller materialet – ställ fram allt innan städaren kommer. Dclean levererar inget material.':
    'You provide the supplies – put everything out before the cleaner arrives. Dclean delivers no supplies.',
  'Städaren är självständig och tar med eget material – Dclean levererar inget material.':
    'The cleaner is independent and brings their own supplies – Dclean delivers no supplies.',
  'Klart tidigare väntar på bekräftelse': 'Finished early waiting for confirmation',
  // Live-uppdrag / ID / insläpp
  'Kontrollera städaren vid dörren': 'Check the cleaner at the door',
  'Arbetar-ID': 'Worker ID', 'Engångskod (6 siffror)': 'One-time code (6 digits)',
  'Eller QR-kodens innehåll': 'Or the QR code content', '(om du skannat den)': '(if you scanned it)',
  'Verifiera identitet': 'Verify identity', 'QR-kod för ID-verifiering': 'QR code for ID verification',
  'QR-koden kunde inte visas – använd engångskoden nedan.': 'The QR code could not be shown – use the one-time code below.',
  'Hämtar ditt ID-kort…': 'Loading your ID card…', 'Engångskod till kunden:': 'One-time code for the customer:',
  'Vänd ID-kortet': 'Flip the ID card',
  'Tryck på kortet för att se baksidan': 'Tap the card to see the back',
  'Tryck på kortet för att se framsidan': 'Tap the card to see the front',
  'Nivå': 'Level', 'Medlem sedan': 'Member since', 'Giltighet': 'Validity',
  'Identitet': 'Identity', 'Inga betyg ännu': 'No ratings yet',
  'Ny på Dclean': 'New to Dclean', 'Aktivt – gäller tills vidare': 'Active – valid until further notice',
  'Spärrat': 'Blocked', 'Ej BankID-verifierad ännu': 'Not BankID-verified yet',
  'Ny kod': 'New code', 'Identitet verifierad – rätt städare är på plats!':
    'Identity verified – the right cleaner is here!',
  'Städaren har inte checkat in ännu': 'The cleaner has not checked in yet',
  'Ungefärlig position (delas frivilligt av städaren, stoppas vid ankomst).':
    'Approximate location (shared voluntarily by the cleaner, stops on arrival).',
  'Live-karta: städaren på väg till dig': 'Live map: the cleaner is on the way to you',
  'Kunden har 48h att bekräfta eller reklamera': 'The customer has 48h to confirm or complain',
  'Pausad:': 'Paused:', 'Kunden och admin har fått notis. Tiden räknas inte under pausen.':
    'The customer and admin have been notified. Time does not count during the pause.',
  'Instruktionerna visas när uppdraget accepterats och betalningen hålls.':
    'Instructions are shown once the job is accepted and payment is held.',
  'Checka in på plats först, bekräfta sedan insläppet.': 'Check in on site first, then confirm entry.',
  'Jag är inne med nyckel/kod': 'I am inside with key/code',
  'Foto vid dörren för fjärrverifiering': 'Photo at the door for remote verification',
  'Checka in med position + foto': 'Check in with location + photo',
  'Ändra insläpp (t.ex. du blir sen)': 'Change entry (e.g. you will be late)',
  'Jag är hemma – släpper in': 'I am home – letting them in',
  'Spara insläpp': 'Save entry', 'Städaren kommer inte in!': 'The cleaner cannot get in!',
  'Timer:': 'Timer:', 'Jag är framme – släpper in': 'I have arrived – letting them in',
  'Jag kom in nu': 'I got in now', 'Försening & framme': 'Delay & arrived',
  'Jag är framme': 'I have arrived', 'Kommer inte in': 'Cannot get in',
  'Vad händer vid dörren?': 'What is happening at the door?',
  'Starta 20-minuterstimern': 'Start the 20-minute timer',
  'Allt sker i appen – chatta eller ring med knapparna nedan. Privata nummer byts aldrig.':
    'Everything happens in the app – chat or call with the buttons below. Private numbers are never exchanged.',
  'Väntar på motpartens svar': 'Waiting for the other party’s reply',
  'Avbryt förfrågan': 'Cancel request', 'Tid & pris': 'Time & price',
  'Klart tidigare': 'Finished early', 'Begär extra tid': 'Request extra time',
  'Dela min ungefärliga position med kunden under resan':
    'Share my approximate location with the customer during the trip',
  'Jag är på väg': 'I am on my way', 'Checka in – jag är på plats': 'Check in – I am on site',
  'Stoppa positionsdelning': 'Stop location sharing', 'Dela position': 'Share location',
  'Visa ID-kortet – kunden verifierar vid dörren': 'Show the ID card – the customer verifies at the door',
  'Väntar på kundens godkännande (admin efter 15 min)': 'Waiting for customer approval (admin after 15 min)',
  'Starta städningen': 'Start cleaning', 'Pausa – hinder på plats': 'Pause – obstacle on site',
  'Avsluta uppdraget': 'Complete the job', 'Återuppta städningen': 'Resume cleaning',
  'Vad är hindret?': 'What is the obstacle?', 'Beskriv kort': 'Describe briefly',
  '(kunden och admin ser detta)': '(the customer and admin see this)',
  'Pausa uppdraget': 'Pause the job', 'Till kunden': 'To the customer',
  'Till arbetaren': 'To the worker', 'Meddelande till admin': 'Message to admin',
  'Skicka': 'Send', 'Städning pågår': 'Cleaning in progress', 'Städning': 'Cleaning',
  'Kommer inte in (låst port/dörr, kod saknas)': 'Cannot get in (locked gate/door, code missing)',
  'Kunden är inte hemma / svarar inte': 'The customer is not home / does not answer',
  'Städmaterial eller utrustning saknas på plats': 'Cleaning supplies or equipment missing on site',
  'Utrustning fungerar inte (t.ex. dammsugare)': 'Equipment does not work (e.g. vacuum)',
  'Säkerhetsproblem på plats': 'Safety problem on site',
  'Position krävs för fjärrverifiering – tillåt platsåtkomst.':
    'Location is required for remote verification – allow location access.',
  'Ta ett foto vid dörren först.': 'Take a photo at the door first.',
  'Skickat! Kunden godkänner insläppet i appen (admin efter 15 min utan svar).':
    'Sent! The customer approves entry in the app (admin after 15 min without a reply).',
  'Timern har startat – kund och admin är notifierade. Chatta eller ring i appen.':
    'The timer has started – customer and admin are notified. Chat or call in the app.',
  'Motparten har fått besked att du är framme': 'The other party has been told you have arrived',
  'Position kunde inte hämtas – kunden ser ETA utan karta.':
    'Location could not be fetched – the customer sees ETA without a map.',
  'Kunden har fått notis om att du är på väg!': 'The customer has been notified that you are on your way!',
  'Incheckad! Visa ditt ID-kort för kunden vid dörren.': 'Checked in! Show your ID card to the customer at the door.',
  'Meddelande skickat till admin': 'Message sent to admin',
  'Identitet verifierad – redo att starta': 'Identity verified – ready to start',
  'Kontrollera ID-kortet vid dörren': 'Check the ID card at the door',
  'Kontrollera fotot och godkänn insläppet.': 'Check the photo and approve entry.',
  'Insläppet godkänt – städaren kan starta': 'Entry approved – the cleaner can start',
  'Fotot/positionen stämmer inte – kontrollera adressen': 'The photo/location does not match – check the address',
  'Fjärrverifieringen avvisad': 'Remote verification rejected',
  'Kontrollera adressen och skicka en ny incheckning med foto.':
    'Check the address and send a new check-in with photo.',
  'Insläpp bekräftat – du kan starta städningen': 'Entry confirmed – you can start cleaning',
  'Insläppet uppdaterat – städaren har fått notis': 'Entry updated – the cleaner has been notified',
  'Städaren har fått besked att du är framme': 'The cleaner has been told you have arrived',
  'Timern stoppad – du kom in': 'Timer stopped – you got in',
  'Uppdraget avbrutet – ersättning enligt villkoren': 'Job cancelled – compensation per the terms',
  'Avbryt uppdraget (ersättning enligt villkor)': 'Cancel the job (compensation per terms)',
  'Klart tidigare – bekräfta prisjusteringen': 'Finished early – confirm the price adjustment',
  'Bekräftat – priset justerat och uppdraget avslutat': 'Confirmed – price adjusted and job completed',
  'Extra tid godkänd': 'Extra time approved', 'Bekräfta klart tidigare': 'Confirm finished early',
  'Godkänn extra tid': 'Approve extra time',
  'Förfrågan avvisad – ordinarie tid/pris gäller': 'Request rejected – ordinary time/price applies',
  'Förfrågan avbruten': 'Request cancelled',
  'Kunden har fått förfrågan om klart tidigare med prisjustering':
    'The customer has received the finished-early request with price adjustment',
  'Motparten har fått förslag om extra tid': 'The other party has received an extra-time proposal',
  'Uppdraget påbörjat – kunden följer live': 'Job started – the customer follows live',
  'Klart! Kunden har 48h att bekräfta eller reklamera.': 'Done! The customer has 48h to confirm or complain.',
  'Uppdraget återupptaget': 'Job resumed',
  'Pausad – kund och admin har fått notis': 'Paused – customer and admin have been notified',
  'Problem på plats? Skriv direkt till admin här.': 'Problem on site? Write directly to admin here.',
  'Skriv till admin… (inga telefonnummer/e-post)': 'Write to admin… (no phone numbers/email)',
  // Före/efter-bilder
  'Före': 'Before', 'Efter': 'After', 'före': 'before', 'efter': 'after', 'Kök': 'Kitchen',
  'Badrum': 'Bathroom', 'Vardagsrum': 'Living room', 'Rum': 'Room',
  'Inga bilder ännu.': 'No photos yet.', 'Fototillstånd: ja': 'Photo permission: yes',
  'Fototillstånd: nej': 'Photo permission: no',
  'Kunden har nekat fototillstånd – inga före/efter-bilder får tas eller laddas upp för denna bokning.':
    'The customer has refused photo permission – no before/after photos may be taken or uploaded for this booking.',
  'Jag tillåter att städaren tar före/efter-bilder (kök, badrum, vardagsrum)':
    'I allow the cleaner to take before/after photos (kitchen, bathroom, living room)',
  'Ladda upp bild': 'Upload photo',
  'På plats, efter ID-verifiering, innan start': 'On site, after ID verification, before start',
  'När arbetet är klart, innan eller efter Avsluta': 'When the work is done, before or after Complete',
  'Bild (JPG/PNG/WEBP)': 'Photo (JPG/PNG/WEBP)',
  'Fotografera bara rummet – inga personer, dokument eller värdesaker.':
    'Photograph only the room – no people, documents or valuables.',
  'Bilden är borttagen': 'The photo has been removed',
  'Fototillstånd givet – städaren kan ta före/efter-bilder':
    'Photo permission given – the cleaner can take before/after photos',
  'Fototillstånd återkallat – inga fler bilder får laddas upp':
    'Photo permission revoked – no more photos may be uploaded',
  'Före städning': 'Before cleaning', 'Efter städning': 'After cleaning',
  'Före-bilder kan laddas upp när du checkat in och kunden verifierat ditt ID-kort, innan du startar.':
    'Before photos can be uploaded once you have checked in and the customer has verified your ID card, before you start.',
  'Efter-bilder kan laddas upp när städningen pågår eller är avslutad.':
    'After photos can be uploaded while cleaning is in progress or completed.',
  // Arbetarpanel / saldo / pris
  'Översikt': 'Overview', 'Uppdrag': 'Jobs', 'Mitt pris': 'My price',
  'Dokument, galleri & profil': 'Documents, gallery & profile',
  'Din ansökan granskas av admin': 'Your application is being reviewed by admin',
  'Din ansökan nekades': 'Your application was rejected',
  'Kontakta admin om du tror att detta är ett misstag. Du kan fortfarande komplettera profilen och ladda upp dokument nedan.':
    'Contact admin if you think this is a mistake. You can still complete your profile and upload documents below.',
  'Admin begär komplettering': 'Admin requests more information',
  'Din ansökan avslogs': 'Your application was rejected',
  'Kompletterad ansökan inskickad – väntar på ny granskning':
    'Completed application submitted – waiting for new review',
  'Kompletteringsbegäran': 'Request for more information',
  'Skicka in igen för granskning': 'Resubmit for review',
  'Ansökan inskickad igen – admin granskar den på nytt.':
    'Application resubmitted – admin will review it again.',
  'Tillgängligt saldo': 'Available balance', 'Väntande (hålls tills klart)': 'Pending (held until done)',
  'Totalt intjänat': 'Total earned', 'Så funkar utbetalning:': 'How payout works:',
  'väntar på kundbekräftelse.': 'waiting for customer confirmation.',
  'är fryst på grund av reklamation.': 'is frozen due to a complaint.',
  'Dricks totalt:': 'Tips total:', '(går oavkortat till dig).': '(goes to you in full).',
  'Sen avbokningsersättning totalt:': 'Late cancellation compensation total:',
  'Utbetalningskonto:': 'Payout account:', 'Swish:': 'Swish:',
  'Du har varken bankkonto eller Swish sparat – lägg till under Dokument & profil.':
    'You have neither a bank account nor Swish saved – add one under Documents & profile.',
  'Kommande utbetalningar': 'Upcoming payouts',
  'Inga kommande utbetalningar just nu.': 'No upcoming payouts right now.',
  'Utbetalningsdatum': 'Payout date', 'Belopp': 'Amount',
  'Slutförda uppdrag': 'Completed jobs', 'Inga slutförda uppdrag ännu.': 'No completed jobs yet.',
  'Sätt ditt timpris': 'Set your hourly rate', 'Mitt timpris (kr)': 'My hourly rate (SEK)',
  'Rekommenderat pris för dig': 'Recommended price for you',
  'Typiskt spann i ditt område': 'Typical range in your area',
  'Ditt nuvarande pris': 'Your current price', 'Det här påverkar förslaget': 'This affects the suggestion',
  'Hämtar prisförslag…': 'Loading price suggestion…', 'Prisförslag används': 'Price suggestion used',
  'Inga lediga uppdrag just nu': 'No available jobs right now',
  'Nya uppdrag dyker upp här direkt och du får en notifikation. Se till att du är markerad som tillgänglig!':
    'New jobs appear here right away and you get a notification. Make sure you are marked as available!',
  'Inga uppdrag ännu': 'No jobs yet',
  'Acceptera ett ledigt uppdrag eller vänta på att en kund väljer dig.':
    'Accept an available job or wait for a customer to choose you.',
  'Efter ditt första slutförda uppdrag kan kunden betygsätta dig.':
    'After your first completed job, the customer can rate you.',
  'Uppdraget är ditt!': 'The job is yours!',
  'Silver: 20+ jobb, betyg 4,5+, 10+ recensioner ·': 'Silver: 20+ jobs, rating 4.5+, 10+ reviews ·',
  'Guld: 50+ jobb, betyg 4,7+, 25+ recensioner (visas först)':
    'Gold: 50+ jobs, rating 4.7+, 25+ reviews (shown first)',
  // Admin
  'Granska ansökningar med AI-stöd, följ betalningar och sköt utbetalningar till arbetare.':
    'Review applications with AI support, track payments and handle payouts to workers.',
  'Kunder': 'Customers', 'Arbetare': 'Workers', 'Ansökningar': 'Applications',
  'Live-uppdrag': 'Live jobs', 'Reklamationer': 'Complaints', 'Betalningar': 'Payments',
  'Inställningar & tjänster': 'Settings & services',
  'Kunder – visa lista': 'Customers – show list',
  'Arbetaransökningar att granska': 'Worker applications to review',
  'Kundansökningar att granska': 'Customer applications to review',
  'Väntar på komplettering från personen': 'Waiting for more information from the person',
  'Kompletterade – granska igen': 'Completed – review again',
  'Konton ej aktiverade (e-post/SMS)': 'Accounts not activated (email/SMS)',
  'Ofullständiga profiler (steg 2 ej klart)': 'Incomplete profiles (step 2 not done)',
  'Profiler 100 % kompletta': 'Profiles 100% complete', 'Bokningar totalt': 'Bookings total',
  'Slutförda bokningar': 'Completed bookings', 'Omsättning': 'Turnover',
  'Hålls just nu (pågående jobb)': 'Held right now (ongoing jobs)',
  'Att betala ut till arbetare': 'To pay out to workers',
  'Stoppade kontaktförsök utanför plattformen': 'Blocked contact attempts outside the platform',
  'Spärrade arbetar-ID': 'Blocked worker IDs',
  'ID-verifieringar vid dörren': 'ID verifications at the door',
  'Nekade ID-verifieringar (fel person/kod)': 'Rejected ID verifications (wrong person/code)',
  'Snittbetyg': 'Average rating', 'Dricks till städare totalt': 'Tips to cleaners total',
  'Granska med AI-analys': 'Review with AI analysis', 'Hämtar statistik…': 'Loading statistics…',
  'På plats (ID-kontroll)': 'On site (ID check)', 'Pausade – hinder på plats': 'Paused – obstacle on site',
  'Olästa meddelanden': 'Unread messages', 'Olästa meddelanden:': 'Unread messages:',
  'Markera läst': 'Mark as read', 'Svara i uppdragets kort nedan.': 'Reply in the job card below.',
  'Hämtar live-uppdrag…': 'Loading live jobs…',
  'Inga pågående uppdrag just nu': 'No ongoing jobs right now',
  'När en arbetare markerar ”På väg” dyker uppdraget upp här live.':
    'When a worker marks “On the way”, the job appears here live.',
  'Inga väntande ansökningar': 'No pending applications',
  'Nya arbetar- och kundansökningar dyker upp här med AI-analys.':
    'New worker and customer applications appear here with AI analysis.',
  'När en kund reklamerar inom 48 timmar fryses utbetalningen och ärendet dyker upp här för beslut.':
    'When a customer complains within 48 hours, payout is frozen and the case appears here for a decision.',
  'Inga betalningar ännu': 'No payments yet', 'Flöde:': 'Flow:', 'Hållen': 'Held',
  'under uppdraget': 'during the job', 'Släppt': 'Released',
  'vid nöjd kund eller efter 48h utan reklamation': 'when the customer is satisfied or after 48h without complaint',
  'när du betalat arbetaren. Utbetalningar körs i': 'once you have paid the worker. Payouts run in',
  '(banköverföring simuleras) tills riktigt bank-/betaltjänstavtal kopplats.':
    '(bank transfer simulated) until a real bank/payment agreement is connected.',
  'Kund / Städare': 'Customer / Cleaner', 'Serviceavgift': 'Service fee',
  'Bankkonto': 'Bank account', 'Metod': 'Method', 'Åtgärd': 'Action', 'Saknas': 'Missing',
  'Betala via Swish': 'Pay via Swish', 'Betala via bank': 'Pay via bank',
  'Arbetaren saknar utbetalningsuppgifter': 'The worker has no payout details',
  'Serviceavgift (provision)': 'Service fee (commission)',
  'Andel av varje bokning som plattformen behåller. Ingår i priset kunden ser.':
    'Share of each booking the platform keeps. Included in the price the customer sees.',
  'Serviceavgift (%)': 'Service fee (%)', 'Spara serviceavgift': 'Save service fee',
  'Tjänstens timpris gäller vid ”Snabbast möjligt”-bokningar.':
    'The service hourly rate applies to “Fastest possible” bookings.',
  'Beskrivning': 'Description', 'Pris per timme (kr)': 'Price per hour (SEK)',
  'Ikon': 'Icon', 'Kontor / lokal': 'Office / premises', 'Storstädning': 'Deep cleaning',
  'Fönster': 'Window', 'Företag': 'Business', 'Lägg till tjänst': 'Add service',
  'Tjänst tillagd': 'Service added',
  'Väntar på komplettering': 'Waiting for more information',
  'Kompletterad – granska igen': 'Completed – review again',
  'Väntar på beslut': 'Waiting for decision', 'SMS ej verifierad ännu': 'SMS not verified yet',
  'AI-analys – motiveringar': 'AI analysis – reasons', 'Checklista': 'Checklist',
  'Inga dokument uppladdade.': 'No documents uploaded.', 'Granska': 'Review',
  'Historik': 'History', 'Begär komplettering – vad saknas?': 'Request more information – what is missing?',
  '(snabbval, skickas till personen)': '(quick choices, sent to the person)',
  'Meddelande till personen': 'Message to the person',
  '(vid komplettering/avslag – personen ser detta)': '(for completion/rejection – the person sees this)',
  'Avslå med motivering': 'Reject with reason', 'Godkänn': 'Approve', 'Avvisa': 'Reject',
  'Neka': 'Deny', 'Begär komplettering': 'Request more information',
  'Rekommenderas: godkänn': 'Recommended: approve',
  'Rekommenderas: granska närmare': 'Recommended: review closer',
  'Rekommenderas: avslå': 'Recommended: reject',
  'Profiltexten är för kort': 'The profile text is too short',
  'Färdigheter/språk saknas': 'Skills/languages missing',
  'Adress/postnummer ofullständig': 'Address/postcode incomplete',
  'Timpriset behöver ses över': 'The hourly rate needs reviewing',
  '(befintligt konto – undantaget)': '(existing account – exempt)',
  'Komplettering begärd': 'More information requested',
  'Skriv en motivering först': 'Write a reason first',
  'Öppen – utbetalning fryst': 'Open – payout frozen', 'Omstädning': 'Re-cleaning',
  'Prisavdrag (%)': 'Price deduction (%)', 'vid prisavdrag': 'for price deduction',
  '(skickas till kund & städare)': '(sent to customer & cleaner)',
  'Full utbetalning': 'Full payout',
  'Arbetarens före/efter-bilder (privata, endast admin/kund/arbetare)':
    'The worker’s before/after photos (private, admin/customer/worker only)',
  'Ansökan godkänd – personen har fått notis': 'Application approved – the person has been notified',
  'Ansökan avslagen med motivering – personen har fått notis':
    'Application rejected with reason – the person has been notified',
  'Kompletteringsbegäran skickad – personen får notis och kan skicka in igen':
    'Request sent – the person is notified and can resubmit',
  'Skriv vad som behöver kompletteras': 'Write what needs to be completed',
  'Skriv en motivering till avslaget': 'Write a reason for the rejection',
  'Omstädning beslutad – jobbet görs om': 'Re-cleaning decided – the job will be redone',
  '+ Ny kund': '+ New customer', '+ Ny arbetare': '+ New worker',
  'Namn, telefon, ort eller DC-ID…': 'Name, phone, town or DC ID…',
  'Namn, telefon, adress eller ort…': 'Name, phone, address or town…',
  'Ingen träff': 'No matches', 'Prova ett annat namn, telefonnummer eller filter.':
    'Try another name, phone number or filter.',
  'Nya registreringar dyker upp här.': 'New registrations appear here.',
  'Adress saknas': 'Address missing', 'Stäng redigering': 'Close editing',
  'Stäng kalender': 'Close calendar', 'Aktivera ID': 'Activate ID', 'Spärra ID': 'Block ID',
  'ID spärrat': 'ID blocked', 'Ta bort helt': 'Delete completely', 'Skriv': 'Type',
  'TA BORT': 'DELETE', 'för att bekräfta': 'to confirm', 'Status': 'Status',
  'Alla statusar': 'All statuses', 'Godkända': 'Approved', 'Avslagna': 'Rejected',
  'Aktivering': 'Activation', 'Alla': 'All', 'Aktiverade': 'Activated',
  'Ej aktiverade': 'Not activated', 'Ej aktiverad': 'Not activated',
  'Alla profiler': 'All profiles', '100 % komplett': '100% complete',
  'Ofullständig': 'Incomplete', 'Namn A–Ö': 'Name A–Z', 'Nyast först': 'Newest first',
  'Namn *': 'Name *', 'Mobilnummer *': 'Mobile number *', 'E-post *': 'Email *',
  'Timpris (kr)': 'Hourly rate (SEK)', 'Material': 'Supplies',
  'Materialtillägg (kr/tillfälle)': 'Supplies surcharge (SEK/session)',
  'Materialnotering': 'Supplies note',
  'Admin-notering (syns bara för admin)': 'Admin note (visible only to admin)',
  'Anteckning': 'Note', '(lämna tomt för att behålla)': '(leave empty to keep)',
  'Om e-post eller mobilnummer ändras måste personen aktivera kontot med en ny kod. Personen får en notis om ändringen.':
    'If email or mobile number is changed, the person must activate the account with a new code. The person is notified of the change.',
  'Kontot aktiveras av admin. Ge personen det tillfälliga lösenordet på ett säkert sätt – det visas inte igen.':
    'The account is activated by admin. Give the person the temporary password securely – it will not be shown again.',
  'Tillfälligt lösenord *': 'Temporary password *',
  'Väntar / ej godkänd ännu': 'Waiting / not approved yet',
  'Personen har godkänt villkoren': 'The person has accepted the terms',
  // Chatt / samtal
  'Bild i chatten': 'Photo in chat', 'Bild…': 'Photo…', 'Svara': 'Answer',
  'Simulera svar (test)': 'Simulate answer (test)', 'Lägg på': 'Hang up',
  'Testläge: WebRTC/mikrofon saknas, samtalet simuleras':
    'Test mode: WebRTC/microphone missing, the call is simulated',
  'Mikrofonen nekades – samtalet körs i testläge i stället':
    'Microphone denied – the call runs in test mode instead',
  'Admin-vy vid tvist: du kan läsa chatten men inte skriva i den.':
    'Admin view in a dispute: you can read the chat but not write in it.',
  'Skriv, skicka bilder och ring här i appen. Telefonnummer, e-post och länkar stoppas – privata nummer visas aldrig.':
    'Write, send photos and call here in the app. Phone numbers, email and links are blocked – private numbers are never shown.',
  'Samtal körs i testläge (simulerad samtalsskärm).': 'Calls run in test mode (simulated call screen).',
  'Samtalet går genom appen (WebRTC), inte via telefonnätet.':
    'The call goes through the app (WebRTC), not the phone network.',
  'Din webbläsare saknar WebRTC/mikrofon – samtal körs i testläge.':
    'Your browser lacks WebRTC/microphone – calls run in test mode.',
  'Testläge: motparten svarade (simulerat)': 'Test mode: the other party answered (simulated)',
  'Motparten': 'The other party', 'Ring': 'Call', 'Tyst': 'Mute', 'Ljud på': 'Unmute',
  'Skriv ett meddelande…': 'Write a message…', 'Skicka bild': 'Send photo',
  // Vanliga serverfel / notiser
  'Ogiltig eller saknad inloggning': 'Invalid or missing login',
  'Ogiltig eller saknad inloggning. Logga in igen.': 'Invalid or missing login. Please log in again.',
  'Användaren finns inte': 'The user does not exist',
  'Du har inte behörighet för detta': 'You do not have permission for this',
  'Mobilnumret används redan – logga in med mobilnummer och lösenord i stället':
    'The mobile number is already in use – log in with mobile number and password instead',
  'E-postadressen används redan': 'The email address is already in use',
  'Fel mobilnummer/e-post eller lösenord': 'Wrong mobile number/email or password',
  'Fel kod. Försök igen.': 'Wrong code. Try again.',
  'Koden har gått ut. Skicka en ny kod.': 'The code has expired. Send a new code.',
  'E-postleverantören avvisade utskicket: Key not found': 'The email provider rejected the send: Key not found',
  'Fel mobilnummer/e-post/användarnamn eller lösenord': 'Wrong mobile number/email/username or password',
  'Ange en riktig e-postadress': 'Enter a valid email address',
  'Ange en riktig e-postadress för e-postaktivering, eller välj SMS-kod i stället':
    'Enter a valid email address for email activation, or choose SMS code instead',
  'Ange ett giltigt svenskt mobilnummer (07X…)': 'Enter a valid Swedish mobile number (07X…)',
  'E-postadressen används redan av ett annat konto': 'The email address is already used by another account',
  'E-postkoden har gått ut. Begär en ny kod.': 'The email code has expired. Request a new code.',
  'E-postkoden ska bestå av 6 siffror': 'The email code must be 6 digits',
  'Du måste godkänna användarvillkoren (bokningar via Dclean i 12 månader) för att skapa konto':
    'You must accept the terms (bookings via Dclean for 12 months) to create an account',
  'Bokningen finns inte': 'The booking does not exist',
  'Arbetaren finns inte': 'The worker does not exist',
  'Adressen finns inte': 'The address does not exist',
  'Dokumentet finns inte': 'The document does not exist',
  'Bilden finns inte': 'The photo does not exist',
  'Databasen svarar inte': 'The database is not responding',
  'Datum, tid och adress krävs': 'Date, time and address are required',
  'Datumet har redan passerat': 'The date has already passed',
  'Ditt konto är inte godkänt av admin ännu': 'Your account is not approved by admin yet',
  'Aktivera kontot med koden via e-post eller SMS innan du kan bli tillgänglig för uppdrag.':
    'Activate your account with the email or SMS code before you can become available for jobs.',
  'Betyget måste vara 1–5 stjärnor': 'The rating must be 1–5 stars',
  'Beskriv vad som inte blev bra (minst 10 tecken)': 'Describe what was not good (at least 10 characters)',
  'Dricksen måste vara mellan 10 och 2 000 kr': 'The tip must be between SEK 10 and 2,000',
  // Adminplanering, adressplats & live-plats
  'Live-karta': 'Live map', 'Live-karta – alla aktiva arbetare': 'Live map – all active workers',
  'Aktiva live': 'Active live', 'Lediga': 'Available', 'Gamla': 'Stale', 'Av': 'Off', 'Alla arbetare': 'All workers',
  'Aktiva live nu': 'Active live now', 'På väg / uppdrag / paus / SOS': 'On the way / on job / paused / SOS',
  'Gammal position': 'Stale position', 'Live-plats av': 'Live location off', 'Uppdatera nu': 'Refresh now',
  'Hämtar live-positioner…': 'Loading live positions…', 'Inga arbetare i detta filter just nu.': 'No workers in this filter right now.',
  'Inget aktuellt uppdrag': 'No current job', 'Delar inte live-plats – ingen exakt position visas.': 'Not sharing live location – no exact position is shown.',
  'Positionen är gammal och kan ha ändrats.': 'The position is stale and may have changed.',
  'OpenStreetMap – Google Maps kopplas med API-nyckel': 'OpenStreetMap – Google Maps connects with an API key',
  'Planering': 'Planning', 'Admin – planering': 'Admin – planning',
  'Planera bokningar med närmaste arbetare, granska ansökningar, följ live-uppdrag och betalningar.':
    'Plan bookings with the nearest workers, review applications, follow live jobs and payments.',
  'Bokningar, kunder och arbetare på kartan. Förslag sorteras på närmaste arbetare (live-plats först, annars sparad adress) som är ledig i kalendern.':
    'Bookings, customers and workers on the map. Suggestions are sorted by nearest worker (live location first, otherwise saved address) who is free in the calendar.',
  'Datum': 'Date', 'Visa kommande': 'Show upcoming',
  'Bokningar i planeringen': 'Bookings in planning',
  'Otilldelade – behöver arbetare': 'Unassigned – need a worker',
  'Arbetare med färsk live-plats': 'Workers with fresh live location',
  'Tillgängliga utan färsk live-plats': 'Available without fresh live location',
  'Live-plats av eller gammal:': 'Live location off or stale:',
  'De får en påminnelse i appen. Utan live-plats planeras de från sparad adress.':
    'They get a reminder in the app. Without live location they are planned from their saved address.',
  'Bokningar & närmaste arbetare': 'Bookings & nearest workers',
  'Inga bokningar att planera': 'No bookings to plan',
  'Kommande bokningar dyker upp här med förslag på närmaste lediga arbetare.':
    'Upcoming bookings appear here with suggestions for the nearest available workers.',
  'Otilldelad': 'Unassigned', 'Tilldela': 'Assign', 'Tilldelad': 'Assigned',
  'Ingen ledig arbetare i kalendern den tiden.': 'No worker is free in the calendar at that time.',
  'Arbetaren tilldelad bokningen.': 'Worker assigned to the booking.',
  'Hämtar planering…': 'Loading planning…',
  'Inga platser att visa ännu – när adresser sparas eller live-plats aktiveras syns nålar här.':
    'No places to show yet – pins appear here when addresses are saved or live location is activated.',
  'Inbyggd karta – koppla Google Maps för gatukarta (se README).':
    'Built-in map – connect Google Maps for a street map (see README).',
  'Planeringskarta': 'Planning map',
  'Hitta adressen / Navigera': 'Find the address / Navigate',
  'Hitta adressen': 'Find the address', 'Kundens adress': "Customer's address",
  'Karta och rutt direkt i Dclean – ingen ny sida behövs.': 'Map and route directly in Dclean – no new page needed.',
  'Tillbaka': 'Back', 'Uppdatera': 'Update', 'Färdsätt': 'Travel mode',
  'Till fots': 'Walking', 'Cykel': 'Bicycle', 'Bil': 'Car', 'Kollektivtrafik': 'Public transport',
  'Karta med rutt till kundens adress': 'Map with route to the customer address',
  'Google Maps med rutt till kundens adress': 'Google Maps with route to the customer address',
  'Din position': 'Your position', 'Min position': 'My position',
  'Visa hela rutten': 'Show whole route', 'Zooma in': 'Zoom in', 'Zooma ut': 'Zoom out',
  'Du är framme vid adressen': 'You have arrived at the address',
  'Adressens plats saknas ännu. Kontrollera adressen eller kontakta admin.':
    'The address location is missing. Check the address or contact admin.',
  'Avstånd': 'Distance', 'Restid': 'Travel time', 'Ankomst': 'Arrival', 'Hämtar…': 'Loading…',
  'Rutt och vägbeskrivning från Google Directions, direkt i Dclean.':
    'Route and directions from Google Directions, directly in Dclean.',
  'Ungefärlig rutt i Dclean (fågelväg med marginal). Koppla Google Directions för gatuvägbeskrivning steg för steg.':
    'Approximate route in Dclean (straight line with margin). Connect Google Directions for step-by-step street directions.',
  'Adressnålen är ungefärlig tills exakt plats bekräftas.':
    'The address pin is approximate until the exact place is confirmed.',
  'Tillåt platsåtkomst för att se din position och rutt härifrån.':
    'Allow location access to see your position and route from here.',
  'Jag är framme – checka in': 'I have arrived – check in',
  'Öppna i Google Maps (valfritt)': 'Open in Google Maps (optional)',
  'Navigation visas bara för accepterad arbetare eller admin':
    'Navigation is only shown to the accepted worker or admin',
  'Adressens plats saknas ännu – kontrollera adressen eller kontakta admin.':
    'The address location is missing – check the address or contact admin.',
  'Sparad plats': 'Saved place',
  'Sparad plats saknas ännu – spara adress/postnummer så sparas platsen samtidigt.':
    'No saved place yet – save address/postcode and the place is saved at the same time.',
  'på kartan': 'on the map', 'uppdaterad': 'updated',
  'Google Maps': 'Google Maps', 'postnummer (ungefärlig)': 'postcode (approximate)',
  'stad (ungefärlig)': 'city (approximate)', 'bekräftad med din position': 'confirmed with your position',
  'live-plats': 'live location', 'sparad adress': 'saved address',
  'När du sparar adress/postnummer/stad sparas platsen samtidigt för närmaste bokningar och planering. Exakt adress visas aldrig publikt, bara ungefärligt avstånd.':
    'When you save address/postcode/city, the place is saved at the same time for nearest bookings and planning. Exact address is never shown publicly, only approximate distance.',
  'Bekräfta plats': 'Confirm place', 'Platsen bekräftad med din position': 'Place confirmed with your position',
  'Live-plats': 'Live location', 'Aktivera live-plats': 'Activate live location',
  'Stoppa live-plats': 'Stop live location', 'Aktiverar…': 'Activating…',
  'Påminn mig senare': 'Remind me later', 'Påminnelsen pausad i 2 timmar.': 'Reminder paused for 2 hours.',
  'Live-plats aktiv – admin kan planera närmaste bokningar.':
    'Live location active – admin can plan the nearest bookings.',
  'Live-plats stoppad. Koordinaterna är raderade.': 'Live location stopped. Coordinates are deleted.',
  'Ny stad upptäckt – planeringen använder nu din nya live-plats.':
    'New city detected – planning now uses your new live location.',
  'Kunde inte hämta live-plats. Tillåt platsåtkomst i webbläsaren.':
    'Could not get live location. Allow location access in the browser.',
  'Kunde inte aktivera live-plats. Tillåt platsåtkomst.':
    'Could not activate live location. Allow location access.',
  'Appen behöver kolla din live-plats för att ge dig närmaste bokningar och för adminplanering. Det är frivilligt – utan live-plats används din sparade adress, och du kan stoppa när som helst.':
    'The app needs to check your live location to give you the nearest bookings and for admin planning. It is voluntary – without live location your saved address is used, and you can stop at any time.',
  'Dela live-plats endast under pågående bokning, så städaren hittar rätt. Du kan stoppa när som helst.':
    'Share live location only during an ongoing booking so the cleaner finds the right place. You can stop at any time.',
  'Din senaste live-plats är äldre än 30 minuter.': 'Your latest live location is older than 30 minutes.',
  'Live-plats på': 'Live location on', 'Live-plats av': 'Live location off',
  'Live-plats gammal (>30 min)': 'Live location stale (>30 min)',
  'senast': 'last seen', 'Tillgänglig': 'Available', 'Pausad': 'Paused',
  'avstånd okänt': 'distance unknown', 'min resa': 'min travel', 'ledig': 'free',
  'Kund delar liveposition endast under en pågående bokning':
    'Customers share live location only during an ongoing booking',
  'Position (lat/lng) krävs för att dela liveposition':
    'Position (lat/lng) is required to share live location',

  // BankID, garanti, SOS, rutt, tillgänglighet
  'Fortsätt med Mobilt BankID': 'Continue with Mobile BankID',
  'Fortsätt med Mobilt BankID som kund': 'Continue with Mobile BankID as a customer',
  'Fortsätt med Mobilt BankID som arbetare': 'Continue with Mobile BankID as a worker',
  'Enklast och säkrast. Du måste vara minst 18 år. Ett konto per person.':
    'Easiest and safest. You must be at least 18. One account per person.',
  'eller med e-post': 'or with email',
  'eller registrera med e-post': 'or register with email',
  'TESTLÄGE – Mobilt BankID': 'TEST MODE – Mobile BankID',
  'Namn från BankID (test)': 'Name from BankID (test)',
  'Födelsedatum från BankID (test)': 'Date of birth from BankID (test)',
  'Testidentitet': 'Test identity',
  '(simulerar unik person, valfritt)': '(simulates a unique person, optional)',
  'Bekräfta test-signering': 'Confirm test signing',
  'Väntar på BankID…': 'Waiting for BankID…',
  'Bekräfta din adress på kartan': 'Confirm your address on the map',
  'Bekräfta adress på kartan': 'Confirm address on the map',
  'Gör det senare i profilen': 'Do it later in my profile',
  'Dclean Trygghetsgaranti': 'Dclean Safety Guarantee',
  'Trygghetsgaranti': 'Safety Guarantee',
  'SOS – hjälp från admin': 'SOS – help from admin',
  'SOS-larm aktivt.': 'SOS alert active.',
  'Vid akut fara ring alltid 112.': 'In an emergency, always call 112.',
  'Smart ruttplanering per arbetare': 'Smart route planning per worker',
  'Inga tilldelade uppdrag den valda dagen ännu.': 'No assigned jobs on the selected day yet.',
  'Hjälp': 'Help',
  'Hjälp – så fungerar Dclean': 'Help – how Dclean works',
  'Språk och påminnelser': 'Language and reminders',
  'Byt språk med SV | EN. Du får påminnelser i appen före bokningen med tid och materialchecklista.':
    'Change language with SV | EN. You get reminders in the app before the booking with the time and material checklist.',
  'Säkerhet': 'Safety',
  'Du måste vara minst 18 år för att boka städning eller arbeta via Dclean.':
    'You must be at least 18 to book cleaning or work via Dclean.',
  'Denna BankID-identitet har redan ett Dclean-konto. Logga in med Mobilt BankID i stället – ett konto per person.':
    'This BankID identity already has a Dclean account. Log in with Mobile BankID instead – one account per person.',

  // Lösenord, AI-support, admin-detalj, audit, reklamation
  'AI-hjälp': 'AI help', 'AI-hjälp – dra för att flytta': 'AI help – drag to move', 'AI-hjälp – tryck för att öppna, dra för att flytta': 'AI help – tap to open, drag to move', 'Chatt': 'Chat', 'AI-assistent & hjälp': 'AI assistant & help',
  'AI-assistent & support': 'AI assistant & support', 'AI-assistent': 'AI assistant',
  'Mina ärenden': 'My tickets', 'Supportkö': 'Support queue', 'Auditlogg': 'Audit log',
  'Glömt lösenord?': 'Forgot password?', 'Byt lösenord': 'Change password',
  'Dölj byt lösenord': 'Hide change password', 'Nytt lösenord': 'New password',
  'Upprepa nytt lösenord': 'Repeat new password', 'Nuvarande lösenord': 'Current password',
  'Tillfälligt lösenord (det du loggade in med)': 'Temporary password (the one you logged in with)',
  'Logga ut i stället': 'Log out instead', 'Lösenordet är bytt': 'Password changed',
  'Det nya lösenordet måste vara minst 6 tecken.': 'The new password must be at least 6 characters.',
  'Lösenorden matchar inte. Kontrollera och försök igen.': 'The passwords do not match. Check and try again.',
  'Det nya lösenordet måste skilja sig från det tillfälliga/nuvarande.': 'The new password must differ from the temporary/current one.',
  'Ange e-postadressen för ditt konto så skickar vi en återställningskod dit.': 'Enter the email address for your account and we will send a reset code there.',
  'Skicka kod via e-post': 'Send code by email', 'Kod från e-post': 'Code from email',
  '6-siffrig kod': '6-digit code', 'Återställ lösenord': 'Reset password',
  'Fick du ingen kod? Skicka igen': 'No code? Send again',
  'Klart! Ditt lösenord är återställt.': 'Done! Your password has been reset.',
  'Logga in med nytt lösenord': 'Log in with the new password',
  'Lösenordet är återställt – logga in med det nya': 'Password reset – log in with the new one',
  'Fråga direkt eller skapa ett supportärende.': 'Ask directly or create a support ticket.',
  'Fråga direkt eller skapa supportärende': 'Ask directly or create a support ticket',
  'Frågor, supportärenden och svar': 'Questions, support tickets and replies',
  'Skriv din fråga…': 'Write your question…', 'Fråga': 'Ask', 'Assistenten skriver…': 'The assistant is typing…',
  'Dclean AI-assistent': 'Dclean AI assistant', 'Du': 'You', 'Förslag': 'Suggestions',
  'Skapa supportärende till en människa': 'Create a support ticket for a human',
  'Behöver du mänsklig hjälp? Skapa ärende': 'Need human help? Create a ticket',
  'Vid akut fara ring alltid 112. Dela aldrig lösenord eller BankID-koder i chatten.': 'In an emergency always call 112. Never share passwords or BankID codes in the chat.',
  'Inga supportärenden ännu': 'No support tickets yet',
  'Fråga AI-assistenten först – kan den inte hjälpa skapar du ett ärende där med ett tryck.': 'Ask the AI assistant first – if it cannot help, create a ticket there with one tap.',
  'Hämtar dina ärenden…': 'Loading your tickets…', 'Supportärende': 'Support ticket',
  'Skriv ett svar…': 'Write a reply…', 'Svar skickat': 'Reply sent', 'Kopierat': 'Copied',
  'Öppet': 'Open', 'Väntar': 'Waiting', 'Pågår': 'In progress', 'Besvarat': 'Answered',
  'Väntar på dig': 'Waiting for you', 'Väntar på admin': 'Waiting for admin',
  'Löst': 'Resolved', 'Stängt': 'Closed', 'Aktiva': 'Active', 'Öppna': 'Open',
  'Besvarade': 'Answered', 'Lösta': 'Resolved', 'Stängda': 'Closed', 'Alla': 'All',
  'Ärenden som eskalerats från AI-assistenten. Tryck på ett ärende för att svara.': 'Tickets escalated from the AI assistant. Tap a ticket to reply.',
  'Hämtar supportärenden…': 'Loading support tickets…', 'Inga ärenden här': 'No tickets here',
  'Nya eskaleringar från AI-assistenten dyker upp i kön direkt.': 'New escalations from the AI assistant appear in the queue right away.',
  'Svara användaren': 'Reply to the user', 'Skicka svar': 'Send reply',
  'Skriv svaret som användaren ser i appen…': 'Write the reply the user sees in the app…',
  'Svar skickat till användaren': 'Reply sent to the user', 'Ärendestatus': 'Ticket status',
  'Vem gjorde vad och när: lösenordsåtgärder, blockeringar, beslut och ändringar.': 'Who did what and when: password actions, blocks, decisions and changes.',
  'Sök i loggen': 'Search the log', 'Åtgärd, person, användar-ID…': 'Action, person, user ID…',
  'Hämtar auditlogg…': 'Loading audit log…', 'Inga loggposter': 'No log entries',
  'Adminåtgärder loggas här automatiskt.': 'Admin actions are logged here automatically.',
  'Visa detaljer': 'View details', 'Visa alla uppgifter': 'View all details',
  'Användardetaljer': 'User details', 'Hämtar alla uppgifter…': 'Loading all details…',
  'Internt ID': 'Internal ID', 'Dclean-ID': 'Dclean ID', 'Användarnamn': 'Username',
  'Alla uppgifter': 'All details', 'Roll': 'Role', 'Mobilnummer': 'Mobile number',
  'Rubrik': 'Headline', 'Beskrivning': 'Description', 'Timpris': 'Hourly rate',
  'Erfarenhet': 'Experience', 'Språk': 'Languages', 'Färdigheter': 'Skills',
  'Material': 'Supplies', 'Tillgänglig': 'Available', 'Betyg': 'Rating',
  'Profil komplett': 'Profile complete', 'Konto aktiverat': 'Account activated',
  'E-post verifierad': 'Email verified', 'SMS verifierad': 'SMS verified',
  'BankID-verifierad': 'BankID verified', 'Identitet kopplad': 'Identity linked',
  'Bankkonto': 'Bank account', 'Registrerad': 'Registered',
  'Senast uppdaterad': 'Last updated', 'Senaste inloggning': 'Last login',
  'Admin-notering': 'Admin note', 'Blockerad': 'Blocked', 'Ja': 'Yes', 'Nej': 'No',
  'Aktiverad': 'Activated', 'Ej aktiverad': 'Not activated',
  'Måste byta lösenord': 'Must change password', 'ID-kort spärrat': 'ID card blocked',
  'Lösenord & kontoåtgärder': 'Password & account actions',
  'Lösenordet visas aldrig': 'The password is never shown',
  'Skicka återställning av lösenord': 'Send password reset',
  'Skapa tillfälligt lösenord': 'Create temporary password',
  'Skicka aktiveringskod igen': 'Resend activation code',
  'Blockera konto': 'Block account', 'Avblockera konto': 'Unblock account',
  'Tillfälligt lösenord – visas bara en gång:': 'Temporary password – shown only once:',
  'Kopiera': 'Copy', 'Dölj nu': 'Hide now',
  'Ändra e-post / mobilnummer': 'Change email / mobile number',
  'Spara e-post / telefon': 'Save email / phone',
  'Inga bokningar ännu.': 'No bookings yet.', 'Inga dokument uppladdade.': 'No documents uploaded.',
  'Intäkter & utbetalningar': 'Earnings & payouts', 'Totalt intjänat': 'Total earned',
  'Totalt betalat': 'Total paid', 'Tillgängligt saldo': 'Available balance',
  'Väntar / fryst': 'Pending / frozen', 'Utbetalt totalt': 'Paid out in total',
  'Återbetalt totalt': 'Refunded in total', 'Slutförda bokningar': 'Completed bookings',
  'Återbetalning till kunden (%)': 'Refund to the customer (%)',
  'Förhandsvisning – exakt fördelning innan du bekräftar': 'Preview – exact split before you confirm',
  'Bokningens pris': 'Booking price', 'Till städaren': 'To the cleaner',
  'Serviceavgift till Dclean': 'Service fee to Dclean',
  'Kvar efter återbetalning': 'Remaining after refund',
  'Återbetalning till kunden (% av arbetarens del)': 'Refund to the customer (% of the worker share)',
  'Arbetarens del (procenten räknas på denna)': 'Worker share (the percentage is calculated on this)',
  'Serviceavgift till Dclean (behålls alltid helt)': 'Service fee to Dclean (always kept in full)',
  'Ange en procent mellan 1 och 100.': 'Enter a percentage between 1 and 100.',
  'Omstädning': 'Re-cleaning', 'Full utbetalning': 'Full payout',
  'Fråga AI-assistenten': 'Ask the AI assistant',
  'Sök, öppna detaljer, blockera, lösenord': 'Search, open details, block, passwords',
  'Sök, öppna detaljer, dokument och intäkter': 'Search, open details, documents and earnings',
  'Ärenden eskalerade från AI-assistenten': 'Tickets escalated from the AI assistant',
  'Vem gjorde vad och när': 'Who did what and when',
  'Serviceavgift och tjänster': 'Service fee and services',
  'Uppdatera': 'Refresh', 'Granska': 'Review', 'Skickar…': 'Sending…',
  'Skapar…': 'Creating…', 'Sparar…': 'Saving…', 'Byter…': 'Changing…',
  'Återställer…': 'Resetting…', 'Vänta…': 'Please wait…',
  'Tjänst': 'Service', 'Datum & tid': 'Date & time', 'Adress & insläpp': 'Address & entry',
  'Material': 'Supplies', 'Sammanfattning': 'Summary', 'Tid': 'Time', 'Klart': 'Done', 'Nästa': 'Next',
  'Vald städare': 'Selected cleaner', 'Låst val': 'Locked choice', 'Snabbmatchning': 'Quick match',
  'Närmaste lediga': 'Nearest available', 'Vilken tjänst behöver du?': 'Which service do you need?',
  'Välj en tjänst. Du kan ändra allt innan du bekräftar.': 'Choose a service. You can change everything before confirming.',
  'Hämtar tjänster…': 'Loading services…', 'Datum, tid och timmar': 'Date, time and hours',
  'Tryck på en ledig dag. Blockerade dagar går inte att välja.': 'Tap an available day. Blocked days cannot be selected.',
  'Antal timmar': 'Number of hours', 'Adress och insläpp': 'Address and entry', 'Sparad adress': 'Saved address',
  'Ny adress…': 'New address…', 'Gatuadress': 'Street address', 'Gata och nummer': 'Street and number',
  'Stad': 'City', 'Hur kommer städaren in?': 'How will the cleaner get in?', 'Jag är hemma': 'I am at home',
  'Nyckel / kodlåda': 'Key / lockbox', 'Jag är inte hemma – fjärrverifiering': 'I am not home – remote verification',
  'Du släpper in städaren och kontrollerar ID-kortet vid dörren.': 'You let the cleaner in and check their ID card at the door.',
  'Instruktionerna visas bara för den accepterade städaren.': 'The instructions are only shown to the accepted cleaner.',
  'Städaren checkar in med position och foto; du godkänner i appen.': 'The cleaner checks in with location and a photo; you approve in the app.',
  'Instruktioner för nyckel/kodlåda': 'Key/lockbox instructions',
  'T.ex. Kodlåda vid porten. Lägenhetsnyckeln ligger i lådan.': 'E.g. Lockbox by the entrance. The apartment key is inside.',
  'Visas bara för den accepterade städaren efter betalning. Byt gärna kod efter städningen.': 'Only shown to the accepted cleaner after payment. Consider changing the code after cleaning.',
  'Material och önskemål': 'Supplies and requests', 'Städaren tar med eget': 'Cleaner brings their own',
  'Jag tillhandahåller': 'I will provide them', 'Förberedelse-checklista': 'Preparation checklist',
  'Önskemål': 'Requests', '(valfritt)': '(optional)', 'Jag tillåter före/efter-bilder': 'I allow before/after photos',
  'Bilderna är privata – bara du, städaren och admin vid reklamation kan se dem.': 'The photos are private – only you, the cleaner and admin in a complaint can see them.',
  'Vald från profilen': 'Selected from profile',
  'Vi skickar uppdraget till lediga städare nära dig. Första som accepterar kommer.': 'We send the job to available cleaners near you. The first to accept will come.',
  'Jämför betyg, område och timpris.': 'Compare ratings, area and hourly rate.', 'Sortera städare': 'Sort cleaners',
  'Nivå – Guld först': 'Level – Gold first', 'Närmast först': 'Nearest first', 'Bäst betyg': 'Best rating',
  'Lägsta pris': 'Lowest price', 'Lista': 'List', 'Karta': 'Map', 'Inga städare hittades': 'No cleaners found',
  'Välj snabbmatchning så hittar vi en ledig städare åt dig.': 'Choose quick match and we will find an available cleaner.',
  'Gör till återkommande bokning': 'Make it a recurring booking', 'Varje vecka': 'Every week',
  'Varannan vecka': 'Every other week', 'Var fjärde vecka': 'Every fourth week',
  'Sammanfattning och pris': 'Summary and price', 'Datum och tid': 'Date and time', 'Insläpp': 'Entry',
  'Materialtillägg': 'Supplies fee', 'Betalningssätt': 'Payment method',
  'Snabbt och enkelt (testläge)': 'Fast and easy (test mode)', 'Kort': 'Card',
  'Kortbetalning (testläge)': 'Card payment (test mode)', 'Swish-nummer': 'Swish number',
  'Beloppet godkänns och reserveras vid bokning och hålls säkert av Dclean. Efter städningen behöver du inte göra något: betalningen släpps automatiskt efter 48 timmar om du inte reklamerar.': 'The amount is approved and reserved at booking and held securely by Dclean. After cleaning you do not need to do anything: payment is released automatically after 48 hours unless you complain.',
  'Bokning klar': 'Booking complete', 'Din bokning är skapad.': 'Your booking has been created.',
  'Bokningen är skapad!': 'Your booking is created!', 'Återkommande bokning skapad!': 'Recurring booking created!',
  'Se mina bokningar': 'View my bookings', 'Totalt': 'Total',
  'Betalningen godkänns och reserveras vid bokning. Efter städningen behöver du inte göra något – den släpps automatiskt efter 48 timmar om du inte reklamerar.': 'Payment is approved and reserved at booking. After cleaning you do not need to do anything – it is released automatically after 48 hours unless you complain.',
  'Välj en tjänst för att fortsätta.': 'Choose a service to continue.',
  'Välj datum för städningen.': 'Choose a date for the cleaning.',
  'Datumet har redan passerat. Välj ett nytt datum.': 'That date has passed. Choose a new date.',
  'Välj tid för städningen.': 'Choose a time for the cleaning.',
  'Välj mellan 1 och 12 timmar.': 'Choose between 1 and 12 hours.', 'Fyll i gatuadressen.': 'Enter the street address.',
  'Fyll i ett giltigt postnummer, till exempel 211 45.': 'Enter a valid postcode, for example 211 45.',
  'Fyll i stad.': 'Enter the city.', 'Skriv instruktioner för nyckel/kodlåda.': 'Enter key/lockbox instructions.',
  'Välj en städare, eller byt till snabbmatchning.': 'Choose a cleaner, or switch to quick match.',
  // Guidat uppdragsflöde steg för steg
  'Uppdrag accepterat': 'Job accepted', 'På väg': 'On the way',
  'Framme och insläpp': 'Arrived and entry', 'Före-bilder': 'Before photos',
  'Efter-bilder': 'After photos', 'Klart med städningen': 'Cleaning finished',
  'Alla steg': 'All steps', 'Uppdragets steg': 'Job steps',
  'Uppdraget är ditt. Kontrollera detaljerna och åk när det är dags.':
    'The job is yours. Check the details and head out when it is time.',
  'Uppdraget är accepterat och väntar på att städaren åker.':
    'The job is accepted and waiting for the cleaner to head out.',
  'Beräknad restid i minuter': 'Estimated travel time in minutes',
  'Jag är på väg': 'I am on my way', 'Framme – checka in': 'Arrived – check in',
  'Kunden ser att du är på väg. Öppna adressen i Google Maps eller kartan i Dclean.':
    'The customer can see you are on your way. Open the address in Google Maps or the Dclean map.',
  'Meddelad försening: ca': 'Reported delay: about',
  'Visa ditt ID-kort vid dörren. Kunden verifierar dig innan nästa steg låses upp.':
    'Show your ID card at the door. The customer verifies you before the next step unlocks.',
  'Kontrollera städarens foto, namn och engångskod vid dörren.':
    'Check the cleaner’s photo, name and one-time code at the door.',
  'Väntar på ID-verifiering vid dörren.': 'Waiting for ID verification at the door.',
  'Följ nyckel-/kodlådeinstruktionerna. De visas bara för accepterad städare och admin.':
    'Follow the key/lockbox instructions. They are only shown to the accepted cleaner and admin.',
  'Insläppet godkänns med position och dörrfoto.': 'Entry is approved with location and a door photo.',
  'Nyckel / kodlåda': 'Key / lockbox',
  'Instruktionerna visas för den accepterade städaren.': 'The instructions are shown to the accepted cleaner.',
  'Insläppet är bekräftat.': 'Entry is confirmed.',
  'Identiteten är verifierad.': 'Identity is verified.',
  'Jag är inne – bekräfta insläpp': 'I am inside – confirm entry',
  'Skicka för godkännande': 'Send for approval', 'Skicka igen för godkännande': 'Send again for approval',
  'Fjärrverifiering': 'Remote verification',
  'Städaren väntar vid dörren. Kontrollera foto och position och godkänn insläppet.':
    'The cleaner is waiting at the door. Check the photo and location and approve entry.',
  'Insläppet är godkänt.': 'Entry is approved.',
  'När städaren är framme skickas position och dörrfoto för godkännande.':
    'When the cleaner arrives, location and a door photo are sent for approval.',
  'Foto vid dörren': 'Photo at the door',
  'Position hämtas automatiskt när du skickar.': 'Location is fetched automatically when you send.',
  'Godkänn insläpp': 'Approve entry', 'Avvisa': 'Reject',
  'Admin kan godkänna efter 15 min utan kundens svar.':
    'Admin can approve after 15 min without a customer reply.',
  'Ta privata före-bilder av kök, badrum och vardagsrum. De visas bara för dig, kunden och admin vid reklamation.':
    'Take private before photos of the kitchen, bathroom and living room. They are only shown to you, the customer and admin in a complaint.',
  'Kunden har inte tillåtit bilder. Steget hoppas över automatiskt när du startar.':
    'The customer has not allowed photos. This step is skipped automatically when you start.',
  'Starta utan före-bilder?': 'Start without before photos?',
  'Bilder hjälper vid reklamation. Tryck på Starta städningen igen för att hoppa över.':
    'Photos help in a complaint. Tap Start cleaning again to skip.',
  'Städaren tar före-bilder och startar sedan städningen.':
    'The cleaner takes before photos and then starts cleaning.',
  'Starta städningen': 'Start cleaning', 'Pausad': 'Paused', 'Paus': 'Pause',
  'Återuppta': 'Resume', 'Extra tid': 'Extra time',
  'Blir du klar snabbt? Tryck på den stora knappen nedan direkt – tiden och priset räknas om och kunden bekräftar.':
    'Finished quickly? Tap the big button below right away – time and price are recalculated and the customer confirms.',
  'Städningen pågår. Du kan skriva eller ringa i appen.':
    'Cleaning is in progress. You can message or call in the app.',
  'Pausa städningen': 'Pause cleaning', 'Anledning': 'Reason',
  'Kunden är inte hemma': 'Customer is not home', 'Material saknas': 'Supplies are missing',
  'Hinder i bostaden': 'Obstacle in the home', 'Behöver instruktioner': 'Need instructions',
  'Annat': 'Other', 'Kommentar (valfritt)': 'Comment (optional)', 'Bekräfta paus': 'Confirm pause',
  'Begär extra tid': 'Request extra time',
  'Kunden godkänner prisökningen innan tiden läggs till.':
    'The customer approves the price increase before the time is added.',
  'Skicka förfrågan': 'Send request', 'Behöver du mer tid?': 'Do you need more time?',
  'Fortsätt till avslut': 'Continue to finish',
  'Fortsätta utan efter-bilder?': 'Continue without after photos?',
  'Tryck på Fortsätt till avslut igen för att hoppa över.': 'Tap Continue to finish again to skip.',
  'Fortsätt städa i stället': 'Continue cleaning instead',
  'Du blev klar tidigare. Kunden bekräftar den nya tiden och priset innan uppdraget avslutas.':
    'You finished early. The customer confirms the new time and price before the job is completed.',
  'Kontrollera tiden och avsluta uppdraget. Betalningen släpps automatiskt efter 48 timmar om kunden inte reklamerar.':
    'Check the time and complete the job. Payment is released automatically after 48 hours unless the customer complains.',
  'Planerad tid': 'Planned time', 'Arbetad tid': 'Worked time', 'Debiterad tid': 'Billed time',
  'Pris före': 'Price before', 'Nytt pris': 'New price',
  'Tillbaka till kunden': 'Back to the customer', 'Till städaren': 'To the cleaner',
  'Bilder': 'Photos', 'Skicka prisjustering till kunden': 'Send price adjustment to the customer',
  'Avsluta uppdraget': 'Complete the job',
  'Avsluta till ordinarie pris i stället': 'Complete at the ordinary price instead',
  'Kunden får då ingen prisjustering för den kortare tiden.':
    'The customer then gets no price adjustment for the shorter time.',
  'Ja, avsluta ordinarie': 'Yes, complete at ordinary price',
  'Fortsätt städa': 'Continue cleaning', 'Fortsätta städa?': 'Continue cleaning?',
  'Timern startar igen. Väntetiden här räknas inte som arbetstid.':
    'The timer starts again. Waiting time here does not count as worked time.',
  'Ja, fortsätt städa': 'Yes, continue cleaning',
  'Väntar på kundens bekräftelse. Du kan avbryta förfrågan ovan och fortsätta städa.':
    'Waiting for the customer to confirm. You can cancel the request above and continue cleaning.',
  'Bekräfta prisjusteringen ovan för att avsluta uppdraget.':
    'Confirm the price adjustment above to complete the job.',
  'Klart tidigare – kunden ska bekräfta prisjusteringen':
    'Finished early – the customer must confirm the price adjustment',
  'Bekräfta pris och avslut': 'Confirm price and completion',
  'Godkänn extra tid': 'Approve extra time', 'Avbryt förfrågan': 'Cancel request',
  'Admin ser förfrågan – kunden/arbetaren beslutar.': 'Admin can see the request – the customer/worker decides.',
  'Uppdraget är avbrutet.': 'The job is cancelled.',
  'Uppdraget är avslutat. Betalningen släpps när kunden bekräftar eller efter 48 timmar.':
    'The job is completed. Payment is released when the customer confirms or after 48 hours.',
  'Uppdraget är avslutat. Bekräfta att du är nöjd eller reklamera inom 48 timmar.':
    'The job is completed. Confirm you are satisfied or complain within 48 hours.',
  'Uppdraget är avslutat och betalningen följs upp här.':
    'The job is completed and payment is followed up here.',
  'Utbetald till städaren': 'Paid out to the cleaner', 'Släppt till städaren': 'Released to the cleaner',
  'Släpps automatiskt efter 48 timmar': 'Released automatically after 48 hours',
  'Fryst under reklamation': 'Frozen during complaint', 'Hålls säkert av Dclean': 'Held securely by Dclean',
  'Bekräfta senast': 'Confirm by', 'Efter städningen': 'After cleaning',
  'Problem eller hjälp': 'Problem or help', 'Kommer du inte in?': 'Can you not get in?',
  'Starta väntetiden. Kunden och admin får besked direkt.':
    'Start the waiting time. The customer and admin are notified right away.',
  'Jag kommer inte in': 'I cannot get in', 'Blir du sen?': 'Will you be late?',
  'Jag är framme': 'I have arrived', 'Ändra insläpp': 'Change entry',
  'Ändra insläppssätt': 'Change entry method', 'Spara insläpp': 'Save entry',
  'Kontakta admin': 'Contact admin', 'Skriv vad som har hänt…': 'Write what happened…',
  'Skicka till admin': 'Send to admin', 'Meddelanden till admin': 'Messages to admin',
  'Händelser': 'Events', 'SOS är aktivt': 'SOS is active', 'Bekräfta SOS': 'Acknowledge SOS',
  'Städaren kommer inte in': 'The cleaner cannot get in',
  'Problemet är löst': 'The problem is solved', 'Jag kom in': 'I got in',
  'Avbryt uppdraget': 'Cancel the job',
  'Städaren tar med eget material': 'The cleaner brings their own supplies',
  'Kunden tillhandahåller material': 'The customer provides supplies',
  'Material enligt överenskommelse': 'Supplies as agreed',
  'Adress visas för accepterad städare': 'Address is shown to the accepted cleaner',
  'Förberedelse': 'Preparation',

  'Priset kunde inte räknas ut. Kontrollera tjänst och timmar.': 'The price could not be calculated. Check the service and hours.',
  // Synlighet + saldo/inkomster
  'Rekommenderade': 'Recommended', 'Billigast': 'Cheapest', 'Närmast': 'Nearest',
  'Rekommenderade sorteras rättvist efter feedback, slutförda jobb, pålitlighet, svarstid, nivå, avstånd och tillgänglighet. Nya städare får introduktionspoäng och rotation så de kan få sina första jobb. Du kan också välja billigast, bäst betyg eller närmast.':
    'Recommended cleaners are ranked fairly by feedback, completed jobs, reliability, response time, level, distance and availability. New cleaners get introduction points and rotation so they can get their first jobs. You can also choose cheapest, best rated or nearest.',
  'Ny – introduktion': 'New – introduction',
  'Synlighet i Rekommenderade': 'Visibility in Recommended',
  'Poängen bygger på betyg, recensioner, slutförda jobb, pålitlighet, svarstid, nivå, avstånd och tillgänglighet. Nya arbetare får introduktionspoäng och daglig rotation.':
    'The score is based on rating, reviews, completed jobs, reliability, response time, level, distance and availability. New workers get introduction points and daily rotation.',
  'Ny arbetare: introduktionspoäng och daglig rotation hjälper dig få första jobben.':
    'New worker: introduction points and daily rotation help you get your first jobs.',
  'Tips: bra feedback, slutförda jobb, snabb accept, pålitlighet och att vara tillgänglig höjer poängen. Avståndet räknas per kund.':
    'Tip: good feedback, completed jobs, fast acceptance, reliability and being available raise your score. Distance is calculated per customer.',
  'Betyg (feedback)': 'Rating (feedback)', 'Antal recensioner': 'Number of reviews',
  'Pålitlighet': 'Reliability', 'Svarstid': 'Response time', 'Nivå': 'Level',
  'Avstånd till kunden': 'Distance to customer', 'Tillgänglighet': 'Availability',
  'Ny arbetare – introduktion & rotation': 'New worker – introduction & rotation',
  'Saldo & inkomster': 'Balance & income',
  'Tillgängligt, väntande och historik per uppdrag.': 'Available, pending and history per job.',
  'Lön den 27:e varje månad, brytdatum den 20:e.': 'Salary on the 27th every month, cutoff on the 20th.',
  'Lön den 27:e': 'Salary on the 27th', 'Lönespecifikationer': 'Payslips',
  'Lönespecifikation': 'Payslip',
  'En specifikation per månad med alla uppdrag.': 'One payslip per month with all jobs.',
  'Varje månad, alla uppdrag': 'Every month, all jobs',
  'Varje månad med alla detaljer': 'Every month with all details',
  'Samlas till lönedagen': 'Accumulating until payday', 'Lönespec klar': 'Payslip ready',
  'Nästa lön': 'Next salary', 'Löneperiod': 'Pay period', 'brytdatum 20:e': 'cutoff 20th',
  'Samlat till nästa lön, före skatt': 'Accumulated for next salary, before tax',
  'Uppdrag i perioden': 'Jobs in period', 'Beräknad skatt': 'Estimated tax',
  'Beräknat kvar efter skatt': 'Estimated remaining after tax',
  'Redan samlat till nästa period': 'Already accumulated for next period',
  'Se lönespecifikationer': 'View payslips',
  'Saldo till nästa lön': 'Balance for next salary', 'Nästa lönedag': 'Next payday',
  'Väntar lön/48h': 'Awaiting salary/48h', 'Väntar lönedagen': 'Awaiting payday',
  'Så funkar lönen:': 'How salary works:',
  'Hämtar lönespecifikationer…': 'Loading payslips…',
  'Hämtar lönespecifikation…': 'Loading payslip…',
  'Inga lönespecifikationer ännu': 'No payslips yet',
  'När ditt första uppdrag släppts till saldot dyker lönespecifikationen upp här.':
    'When your first job is released to your balance, the payslip appears here.',
  'Lönedag': 'Payday', 'uppdrag': 'jobs', 'kvar*': 'remaining*',
  'Väntar 48h/reklamation (ej med i lönen än)': 'Awaiting 48h/complaint (not in salary yet)',
  'Skriv ut / spara som PDF': 'Print / save as PDF',
  'Med i lönen': 'Included in salary', 'Inga uppdrag i den här löneperioden ännu.':
    'No jobs in this pay period yet.',
  'Kör förfallen lön': 'Run due payroll', 'Exportera CSV': 'Export CSV',
  'Markera betald': 'Mark paid', 'Brutto att betala': 'Gross to pay',
  'Väntar lönedagen': 'Awaiting payday', 'Ingen lön den här perioden': 'No salary this period',
  'Betalningar': 'Payments', 'Körs med lönen 27:e': 'Paid with salary on the 27th',
  'Väntar automatisk utbetalning': 'Pending automatic payout',
  'Totalt intjänat före skatt': 'Total earned before tax', 'Utbetalt totalt': 'Total paid out',
  'Kommande uppdrag': 'Upcoming jobs', 'Uppskattat kvar efter skatt': 'Estimated after tax',
  'Endast en uppskattning för din egen planering. Skatten dras inte av Dclean och den riktiga skatten beror på din företagsform och inkomst.':
    'Only an estimate for your own planning. Tax is not deducted by Dclean and actual tax depends on your business form and income.',
  'Så funkar utbetalning:': 'How payout works:',
  'kunden godkänner och reserverar betalningen vid bokning.': 'the customer approves and reserves payment at booking.',
  'När du markerat arbetet klart släpps pengarna automatiskt efter 48 timmars reklamationsfönster – kunden behöver inte bekräfta.':
    'When you mark the job finished, money is released automatically after the 48-hour complaint window – the customer does not need to confirm.',
  'Vid reklamation fryses utbetalningen tills admin beslutat.': 'If there is a complaint, payout is frozen until admin decides.',
  'är fryst på grund av reklamation.': 'is frozen due to a complaint.',
  'Utbetalningskonto:': 'Payout account:',
  'Du har varken bankkonto eller Swish sparat – lägg till under Konto → Betalning.':
    'You have neither a bank account nor Swish saved – add one under Account → Payment.',
  '(Testläge – inga riktiga överföringar ännu.)': '(Test mode – no real transfers yet.)',
  'Inga väntande utbetalningar just nu.': 'No pending payouts right now.',
  'före skatt': 'before tax', 'Bokning': 'Booking', 'automatiskt': 'automatically',
  'Inga accepterade kommande uppdrag just nu.': 'No accepted upcoming jobs right now.',
  'Månadssammanfattning': 'Monthly summary', 'Ingen inkomst att sammanfatta ännu.': 'No income to summarise yet.',
  'Kunder betalade': 'Customers paid', 'Dclean serviceavgift': 'Dclean service fee',
  'Återbetalt': 'Refunded', 'Din bruttoinkomst': 'Your gross income',
  'Uppskattad skatt': 'Estimated tax', 'Uppskattat kvar': 'Estimated remaining',
  'Utbetalt / väntar': 'Paid out / pending', 'Historik per uppdrag': 'History per job',
  'Du får före skatt': 'You receive before tax', 'Du får före skatt (beräknat)': 'You receive before tax (estimated)',
  'Kunden betalade': 'Customer paid', 'Arbetspris': 'Work price', 'Material': 'Supplies',
  'Återbetalt till kunden': 'Refunded to customer',
  'Dricks (oavkortat till dig)': 'Tip (paid to you in full)',
  'Uppskattat kvar efter skatt': 'Estimated after tax',
  'Skatten är bara en uppskattning för din planering och dras inte av Dclean.':
    'Tax is only an estimate for your planning and is not deducted by Dclean.',
  'Synlighet & rankning': 'Visibility & ranking',
};

/* Dynamiska texter: namn, belopp, datum, antal. */
const PATTERNS = [
  [/^Uppskattad skatt: (\d+) %$/, 'Estimated tax: $1%'],
  [/^Uppskattad skatt \((\d+) %\)$/, 'Estimated tax ($1%)'],
  [/^(\d+) % pålitlighet$/, '$1% reliability'],
  [/^Svarar ca (\d+) min$/, 'Responds in about $1 min'],
  [/^(\d+) uppdrag$/, '$1 jobs'],
  [/^Automatisk utbetalning (.+) om kunden inte reklamerar\.$/, 'Automatic payout $1 unless the customer complains.'],
  [/^Utbetalningsdatum (.+)\.$/, 'Payout date $1.'],
  [/^(\d+(?:,\d+)?) år$/, '$1 years'],
  [/^(Guld|Silver|Brons) · (\d+) jobb$/, (m, lvl, n) => `${{ Guld: 'Gold', Silver: 'Silver', Brons: 'Bronze' }[lvl]} · ${n} jobs`],
  [/^([\d,]+) av 5 \((\d+)\)$/, '$1 of 5 ($2)'],
  [/^Nästan klart, (.+)!$/, 'Almost done, $1!'],
  [/^Logga in eller skapa kundkonto för att boka (.+)$/, 'Log in or create a customer account to book $1'],
  [/^(.+) sparad som favorit$/, '$1 saved as favourite'],
  [/^(.+) borttagen från favoriter$/, '$1 removed from favourites'],
  [/^(.+) km bort$/, '$1 km away'],
  [/^(\d+) tim (\d+) min$/, '$1 h $2 min'],
  [/^(\d+) av 5 stjärnor$/, '$1 of 5 stars'],
  [/^Nästa nivå (.+): (.+)$/, 'Next level $1: $2'],
  [/^Vald period: (.+) till (.+)$/, 'Selected period: $1 to $2'],
  [/^Vald period: (.+)$/, 'Selected period: $1'],
  [/^(.+) är blockerad$/, '$1 is blocked'],
  [/^(.+) är öppen$/, '$1 is open'],
  [/^Kunde inte hämta städare: (.+)$/, 'Could not load cleaners: $1'],
  [/^Materialtillägget \((.+)\/tillfälle\) går oavkortat till städaren\.$/,
    'The supplies surcharge ($1/session) goes to the cleaner in full.'],
  [/^Skicka ny e-postkod$/, 'Send new email code'],
  [/^Skicka ny SMS-kod$/, 'Send new SMS code'],
  [/^Skicka e-postkod$/, 'Send email code'],
  [/^Skicka SMS-kod$/, 'Send SMS code'],
  [/^Skicka ny kod om (\d+) s$/, 'Send new code in $1 s'],
  [/^Max (\d+) försök per kod\. Dela aldrig koden med någon\.$/,
    'Max $1 attempts per code. Never share the code with anyone.'],
  [/^Välj kod via e-post eller SMS – koden har 6 siffror och gäller i (\d+) minuter\. Mobilnumret ska finnas i profilen och kan SMS-verifieras senare\.$/,
    'Choose code by email or SMS – the code has 6 digits and is valid for $1 minutes. Your mobile number must be in your profile and can be SMS-verified later.'],
  [/^Din testkod är$/, 'Your test code is'],
  [/^\(inget riktigt mejl skickades\)$/, '(no real email was sent)'],
  [/^\(inget riktigt SMS skickades\)$/, '(no real SMS was sent)'],
  [/^Testkod skapad – se koden nedan$/, 'Test code created – see the code below'],
  [/^Kontrollerar…$/, 'Checking…'],
  [/^Avbryt om (.+)$/, 'Cancel in $1'],
  [/^Motparten har fått besked: ca (\d+) min sen$/, 'The other party has been told: about $1 min late'],
  [/^Jag blir (\d+) min sen$/, 'I will be $1 min late'],
  [/^Extra tid (\d+) min – godkänn prisökningen$/, 'Extra time $1 min – approve the price increase'],
  [/^Extra tid (\d+) min väntar på godkännande$/, 'Extra time $1 min waiting for approval'],
  [/^Admin kan godkänna efter 15 min utan kundens svar \(kl (.+)\)\.$/,
    'Admin can approve after 15 min without a customer reply (at $1).'],
  [/^· ca (\d+) m från adressen$/, '· approx. $1 m from the address'],
  [/^\(ca (\d+) m från adressen\)$/, '(approx. $1 m from the address)'],
  [/^Före – (.+)$/, 'Before – $1'],
  [/^Efter – (.+)$/, 'After – $1'],
  [/^Ladda upp före-bild$/, 'Upload before photo'],
  [/^Ladda upp efter-bild$/, 'Upload after photo'],
  [/^Återkommande bokning skapad med (\d+) % rabatt! Nästa tillfälle: (.+)\.$/,
    'Recurring booking created with $1% discount! Next session: $2.'],
  [/^Avbokat\. Avgift (.+), (.+) återbetalas\.$/, 'Cancelled. Fee $1, $2 refunded.'],
  [/^Avboka bokningen\? Det är gratis \(mer än 24 timmar kvar eller uppdraget är inte accepterat ännu\) och hela beloppet återbetalas\.$/,
    'Cancel the booking? It is free (more than 24 hours left or the job is not accepted yet) and the full amount is refunded.'],
  [/^Bokat igen! (.+) kl (.+) med (.+) – (.+) hålls tills jobbet är klart\.$/,
    'Booked again! $1 at $2 with $3 – $4 held until the job is done.'],
  [/^Tack! (.+) i dricks går oavkortat till städaren\.$/, 'Thank you! $1 in tips goes to the cleaner in full.'],
  [/^Komplettera profilen först \((\d+) % klart\)$/, 'Complete your profile first ($1% done)'],
  [/^Starta återkommande – (.+)\/tillfälle$/, 'Start recurring – $1/session'],
  [/^Boka & betala (.+) med Swish$/, 'Book & pay $1 with Swish'],
  [/^Boka & betala (.+)$/, 'Book & pay $1'],
  [/^Sorterat för postnummer (.+)\.$/, 'Sorted for postcode $1.'],
  [/^Sorterat efter avstånd från din position\.$/, 'Sorted by distance from your location.'],
  [/^Fyll i postnummer eller använd din position för att se avstånd\.$/,
    'Enter a postcode or use your location to see distances.'],
  [/^Lediga uppdrag \((\d+)\)$/, 'Available jobs ($1)'],
  [/^Mina uppdrag \((\d+)\)$/, 'My jobs ($1)'],
  [/^Ditt timpris är nu (.+)\/tim$/, 'Your hourly rate is now $1/hour'],
  [/^Spara (.+)\/tim$/, 'Save $1/hour'],
  [/^· (\d+) års erfarenhet$/, '· $1 years of experience'],
  [/^Arbetare skapad: (.+)$/, 'Worker created: $1'],
  [/^Kund skapad: (.+)$/, 'Customer created: $1'],
  [/^Skapa arbetare$/, 'Create worker'],
  [/^Skapa kund$/, 'Create customer'],
  [/^Vad behöver (.+) komplettera\?$/, 'What does $1 need to complete?'],
  [/^Motivering till avslag för (.+):$/, 'Reason for rejecting $1:'],
  [/^(.+) borttagen och anonymiserad – bokningshistorik sparad utan personuppgifter$/,
    '$1 deleted and anonymised – booking history saved without personal data'],
  [/^Inga arbetare ännu$/, 'No workers yet'],
  [/^Inga kunder ännu$/, 'No customers yet'],
  [/^ID-kortet för (.+) är spärrat$/, 'The ID card for $1 is blocked'],
  [/^ID-kortet för (.+) är aktivt igen$/, 'The ID card for $1 is active again'],
  [/^Skriv en anledning till spärren$/, 'Write a reason for the block'],
  [/^Utbetalning för bokning #(\d+) gjord via (.+) \(test\)$/, 'Payout for booking #$1 made via $2 (test)'],
  [/^Prisavdrag beslutat: (.+) tillbaka till kunden$/, 'Price deduction decided: $1 back to the customer'],
  [/^Vänta (\d+) sekunder/, 'Wait $1 seconds'],
  [/^En 6-siffrig kod har skickats till (.+)\. Ange den för att aktivera kontot\.$/,
    'A 6-digit code has been sent to $1. Enter it to activate your account.'],
  [/^E-postleverantören avvisade utskicket: (.+)$/, 'The email provider rejected the send: $1'],
  [/^(\d+) jobb$/, '$1 jobs'],
  [/^(\d+) recensioner$/, '$1 reviews'],
  [/^(\d+) % komplett$/, '$1% complete'],
  [/^Steg (\d+) av (\d+)$/, 'Step $1 of $2'],
  [/^Steg (\d+) av 6$/, 'Step $1 of 6'],
  [/^Steg (\d+) av 8 · (.+)$/, 'Step $1 of 8 · $2'],
  [/^av (.+) · (\d+) %$/, 'of $1 · $2%'],
  [/^Meddelad försening: ca (\d+) min\.$/, 'Reported delay: about $1 min.'],
  [/^(\d+) före · (\d+) efter$/, '$1 before · $2 after'],
  [/^Städningen är markerad klar efter (.+)\. Ta privata efter-bilder innan avslutet\.$/,
    'Cleaning is marked finished after $1. Take private after photos before finishing.'],
  [/^Städningen är markerad klar efter (.+)\. Kunden har inte tillåtit bilder\.$/,
    'Cleaning is marked finished after $1. The customer has not allowed photos.'],
  [/^Avsluta till ordinarie pris (.+)\?$/, 'Complete at the ordinary price $1?'],
  [/^Bekräfta bokning – (.+)$/, 'Confirm booking – $1'],
  [/^Bekräfta återkommande – (.+)\/tillfälle$/, 'Confirm recurring – $1/visit'],
  [/^(.+)s kalender$/, "$1's calendar"],
  [/^Du bokar direkt med (.+)\. Bokningen skickas bara till den här städaren\.$/, 'You are booking directly with $1. The booking is only sent to this cleaner.'],
  [/^(.+) får din bokning för (.+) kl (.+)\.$/, '$1 will receive your booking for $2 at $3.'],
  [/^Vi skickar bokningen till lediga städare nära dig för (.+) kl (.+)\.$/, 'We will send the booking to available cleaners near you for $1 at $2.'],
  [/^Komplettera profilen först \((\d+) % klart\) för att kunna boka\.$/, 'Complete your profile first ($1% done) to book.'],
  [/^bokning #(\d+)$/, 'booking #$1'],
  [/^· bokning #(\d+)$/, '· booking #$1'],
];

export function translateText(value) {
  if (getLang() !== 'en' || value == null) return value;
  const raw = String(value);
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  let out = EN[trimmed];
  if (!out) {
    for (const [re, rep] of PATTERNS) {
      if (re.test(trimmed)) { out = trimmed.replace(re, rep); break; }
    }
  }
  if (!out) return raw;
  const lead = raw.match(/^\s*/)[0];
  const tail = raw.match(/\s*$/)[0];
  return lead + out + tail;
}

/* DOM-översättare: översätter textnoder + placeholder/title/aria-label.
   Originaltext sparas så växling tillbaka till svenska återställer exakt.
   Inmatade värden (input value) rörs aldrig. */
const originals = new WeakMap();
const attrOriginals = new WeakMap();
const ATTRS = ['placeholder', 'title', 'aria-label'];
let observer = null;
let applying = false;

function translateNode(node, lang) {
  if (node.nodeType === 3) {
    const parent = node.parentElement;
    if (!parent || ['SCRIPT', 'STYLE', 'TEXTAREA'].includes(parent.tagName)) return;
    if (lang === 'en') {
      const current = node.nodeValue;
      const known = originals.get(node);
      // Ny svensk text från React ersätter originalet; redan översatt behålls.
      if (known === undefined || (current !== known && current !== translateText(known))) {
        originals.set(node, current);
      }
      const next = translateText(originals.get(node));
      if (next !== current) node.nodeValue = next;
    } else if (originals.has(node)) {
      if (node.nodeValue !== originals.get(node)) node.nodeValue = originals.get(node);
    }
    return;
  }
  if (node.nodeType !== 1) return;
  for (const attr of ATTRS) {
    const val = node.getAttribute?.(attr);
    if (val == null) continue;
    let store = attrOriginals.get(node);
    if (!store) { store = {}; attrOriginals.set(node, store); }
    if (lang === 'en') {
      if (store[attr] === undefined || (val !== store[attr] && val !== translateText(store[attr]))) {
        store[attr] = val;
      }
      const next = translateText(store[attr]);
      if (next !== val) node.setAttribute(attr, next);
    } else if (store[attr] !== undefined && val !== store[attr]) {
      node.setAttribute(attr, store[attr]);
    }
  }
  node.childNodes?.forEach(child => translateNode(child, lang));
}

export function applyLanguage(lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang === 'en' ? 'en' : 'sv';
  applying = true;
  try { translateNode(document.body, lang); } finally { applying = false; }
}

export function installLanguageObserver() {
  if (typeof document === 'undefined' || observer) return;
  observer = new MutationObserver((mutations) => {
    if (applying) return;
    applying = true;
    try {
      const lang = getLang();
      for (const m of mutations) {
        if (m.type === 'characterData') translateNode(m.target, lang);
        else if (m.type === 'attributes') translateNode(m.target, lang);
        else m.addedNodes.forEach(n => translateNode(n, lang));
      }
    } finally { applying = false; }
  });
  observer.observe(document.body, {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ATTRS,
  });
  applyLanguage(getLang());
}
