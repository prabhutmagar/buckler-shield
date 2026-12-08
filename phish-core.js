// Phishing heuristics shared by the background (importScripts) and guard.js (content script).
// check(url) → { score, reasons[], brand } — score ≥ 60 means "show the warning page".
var PhishCore = (() => {
  const SLDS = ['co', 'com', 'net', 'org', 'gov', 'edu', 'ac'];
  function siteOf(host) {
    const p = host.replace(/^www\./, '').split('.');
    if (p.length <= 2) return p.join('.');
    const tld = p[p.length - 1], sld = p[p.length - 2];
    if (tld.length === 2 && SLDS.includes(sld)) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }

  // Brand keyword → its official domains. Country versions (amazon.de, google.fr…) are
  // treated as official when the name matches exactly and the ending isn't a risky one.
  const BRANDS = {
    paypal: ['paypal.com', 'paypal.me', 'paypalobjects.com'],
    apple: ['apple.com', 'icloud.com', 'me.com'],
    icloud: ['icloud.com', 'apple.com'],
    google: ['google.com', 'gmail.com', 'youtube.com', 'googleusercontent.com', 'gstatic.com', 'googleapis.com'],
    gmail: ['gmail.com', 'google.com'],
    youtube: ['youtube.com', 'youtu.be', 'ytimg.com', 'googlevideo.com', 'youtube-nocookie.com'],
    microsoft: ['microsoft.com', 'microsoftonline.com', 'live.com', 'office.com', 'outlook.com', 'azure.com', 'msn.com', 'bing.com', 'windows.com', 'xbox.com', 'skype.com'],
    outlook: ['outlook.com', 'live.com', 'office.com', 'microsoft.com'],
    hotmail: ['hotmail.com', 'live.com', 'outlook.com'],
    office365: ['office.com', 'office365.com', 'microsoft.com'],
    amazon: ['amazon.com', 'amazonaws.com', 'a2z.com', 'amazon.in', 'amazon.co.uk'],
    facebook: ['facebook.com', 'fb.com', 'fbcdn.net', 'messenger.com', 'meta.com'],
    instagram: ['instagram.com', 'cdninstagram.com'],
    whatsapp: ['whatsapp.com', 'whatsapp.net', 'wa.me'],
    netflix: ['netflix.com', 'netflix.net'],
    binance: ['binance.com', 'binance.us'],
    coinbase: ['coinbase.com'],
    metamask: ['metamask.io'],
    kraken: ['kraken.com'],
    trustwallet: ['trustwallet.com'],
    steamcommunity: ['steamcommunity.com', 'steampowered.com'],
    steampowered: ['steampowered.com', 'steamcommunity.com'],
    discord: ['discord.com', 'discord.gg', 'discordapp.com', 'discord.media'],
    roblox: ['roblox.com', 'rbxcdn.com'],
    epicgames: ['epicgames.com', 'unrealengine.com'],
    dropbox: ['dropbox.com', 'dropboxusercontent.com'],
    linkedin: ['linkedin.com', 'licdn.com'],
    twitter: ['twitter.com', 'x.com', 'twimg.com', 't.co'],
    tiktok: ['tiktok.com', 'tiktokcdn.com'],
    spotify: ['spotify.com', 'scdn.co'],
    adobe: ['adobe.com', 'adobelogin.com', 'typekit.net'],
    docusign: ['docusign.com', 'docusign.net'],
    dhl: ['dhl.com'],
    fedex: ['fedex.com'],
    usps: ['usps.com'],
    chase: ['chase.com'],
    wellsfargo: ['wellsfargo.com', 'wf.com'],
    bankofamerica: ['bankofamerica.com', 'bofa.com'],
    citibank: ['citibank.com', 'citi.com'],
    hsbc: ['hsbc.com'],
    barclays: ['barclays.co.uk', 'barclays.com'],
    santander: ['santander.com'],
    revolut: ['revolut.com'],
    venmo: ['venmo.com'],
    cashapp: ['cash.app'],
    yahoo: ['yahoo.com', 'yimg.com'],
    ebay: ['ebay.com'],
    walmart: ['walmart.com'],
    telegram: ['telegram.org', 't.me', 'telegram.me'],
    snapchat: ['snapchat.com', 'snap.com'],
    chatgpt: ['chatgpt.com', 'openai.com'],
    openai: ['openai.com', 'chatgpt.com'],
  };
  // Nepal banks, wallets and payment networks — strict mode: anything using these names
  // that isn't on the official domain list is blocked without a "continue" option.
  // key: [display name, official domains, weak] — weak keys are common words/short, so they
  // only count as an exact word in the address and add less on their own.
  const NEPAL = {
    nrb: ['Nepal Rastra Bank', ['nrb.org.np'], true],
    nepalrastrabank: ['Nepal Rastra Bank', ['nrb.org.np']],
    nepalbank: ['Nepal Bank', ['nepalbank.com.np']],
    rbb: ['Rastriya Banijya Bank', ['rbb.com.np'], true],
    rastriyabanijya: ['Rastriya Banijya Bank', ['rbb.com.np']],
    adbl: ['Agricultural Development Bank', ['adbl.gov.np'], true],
    nabil: ['Nabil Bank', ['nabilbank.com'], true],
    nabilbank: ['Nabil Bank', ['nabilbank.com']],
    nimb: ['Nepal Investment Mega Bank', ['nimb.com.np'], true],
    himalayanbank: ['Himalayan Bank', ['himalayanbank.com']],
    nepalsbi: ['Nepal SBI Bank', ['nepalsbi.com.np']],
    everestbank: ['Everest Bank', ['everestbankltd.com']],
    nicasia: ['NIC Asia Bank', ['nicasiabank.com']],
    machbank: ['Machhapuchchhre Bank', ['machbank.com']],
    kumaribank: ['Kumari Bank', ['kumaribank.com']],
    laxmisunrise: ['Laxmi Sunrise Bank', ['laxmisunrise.com']],
    laxmibank: ['Laxmi Sunrise Bank', ['laxmisunrise.com']],
    siddharthabank: ['Siddhartha Bank', ['siddharthabank.com']],
    globalime: ['Global IME Bank', ['globalimebank.com']],
    ctznbank: ['Citizens Bank International', ['ctznbank.com']],
    primebank: ['Prime Commercial Bank', ['primebank.com.np', 'primebank.com.bd']],
    nmb: ['NMB Bank', ['nmb.com.np'], true],
    nmbbank: ['NMB Bank', ['nmb.com.np']],
    prabhubank: ['Prabhu Bank', ['prabhubank.com']],
    prabhupay: ['Prabhu Pay', ['prabhupay.com']],
    sanimabank: ['Sanima Bank', ['sanimabank.com']],
    standardchartered: ['Standard Chartered', ['sc.com', 'standardchartered.com']],
    esewa: ['eSewa', ['esewa.com.np']],
    khalti: ['Khalti', ['khalti.com']],
    imepay: ['IME Pay', ['imepay.com.np']],
    connectips: ['connectIPS', ['connectips.com', 'nchl.com.np']],
    nchl: ['Nepal Clearing House', ['nchl.com.np', 'connectips.com'], true],
    fonepay: ['Fonepay', ['fonepay.com']],
    namastepay: ['Namaste Pay', ['namastepay.com']],
  };
  const NEPAL_OFFICIAL = new Map(); // site → display name
  for (const [name, domains] of Object.values(NEPAL)) for (const d of domains) NEPAL_OFFICIAL.set(d, name);
  // Names as they appear in page titles/logos, for spotting fake login pages on any site.
  const NEPAL_TEXT = new RegExp('\\b(' + [
    'nepal rastra bank', 'nepal bank', 'rastriya banijya', 'agricultural development bank', 'nabil', 'nepal investment mega',
    'himalayan bank', 'nepal sbi', 'everest bank', 'nic asia', 'machhapuchchhre', 'kumari bank', 'laxmi sunrise',
    'siddhartha bank', 'global ime', 'citizens bank international', 'prime commercial bank', 'nmb bank',
    'prabhu bank', 'prabhu pay', 'sanima bank', 'e-?sewa', 'khalti', 'ime pay', 'connect ?ips', 'fonepay', 'namaste pay',
  ].join('|') + ')\\b', 'i');
  const NEPAL_NAME_BY_TEXT = (m) => {
    const t = m.toLowerCase().replace(/[\s-]/g, '');
    for (const [key, [name]] of Object.entries(NEPAL)) {
      const n = name.toLowerCase().replace(/[\s-]/g, '');
      if (n.startsWith(t) || t.startsWith(key) || n.includes(t)) return name;
    }
    return m;
  };

  const OFFICIAL = new Set([...Object.values(BRANDS).flat(), ...NEPAL_OFFICIAL.keys()]);
  const NAMES = { bankofamerica: 'Bank of America', wellsfargo: 'Wells Fargo', steamcommunity: 'Steam', steampowered: 'Steam', trustwallet: 'Trust Wallet', cashapp: 'Cash App', epicgames: 'Epic Games', office365: 'Microsoft 365', paypal: 'PayPal', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', icloud: 'iCloud', whatsapp: 'WhatsApp', metamask: 'MetaMask', chatgpt: 'ChatGPT', openai: 'OpenAI', docusign: 'DocuSign', dhl: 'DHL', usps: 'USPS', hsbc: 'HSBC' };
  const nameOf = (b) => NAMES[b] || b[0].toUpperCase() + b.slice(1);

  const RISKY_TLDS = new Set(['zip', 'mov', 'top', 'xyz', 'tk', 'ml', 'ga', 'cf', 'gq', 'click', 'country', 'kim', 'work', 'rest', 'loan', 'men', 'date', 'racing', 'win', 'review', 'bid', 'stream', 'download', 'cam', 'monster', 'cyou', 'icu', 'buzz', 'sbs', 'cfd', 'qpon', 'lol', 'mom', 'beauty', 'hair', 'quest']);
  const BAIT_WORDS = ['login', 'signin', 'logon', 'verify', 'verification', 'secure', 'security', 'account', 'update', 'wallet', 'recover', 'recovery', 'unlock', 'billing', 'confirm', 'auth', 'validate', 'suspended', 'support', 'helpdesk', 'refund', 'claim', 'reward', 'airdrop', 'bonus', 'gift'];

  // Look-alike characters used to fake brand names: paypa1, g00gle, rnicrosoft, arnazon…
  const unconfuse = (s) => s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd')
    .replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/-/g, '');

  function distance(a, b) { // Damerau–Levenshtein (optimal string alignment)
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const c = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  const isIP = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[');
  const isPrivate = (h) => h === 'localhost' || h.endsWith('.local') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === '[::1]';

  function isOfficial(site) {
    if (OFFICIAL.has(site)) return true;
    const label = site.split('.')[0];
    const tld = site.split('.').pop();
    return label in BRANDS && !RISKY_TLDS.has(tld) && !site.includes('.com.');
  }

  // Fake bank pages hosted on shared sites: sites.google.com/view/esewa-login
  function nepalPath(u, out, add) {
    const pathTokens = (u.pathname + ' ' + u.search).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const hit = Object.entries(NEPAL).find(([key, [, , weak]]) => !weak && pathTokens.some((t) => t.includes(key)));
    if (!hit) return;
    const [name, domains] = hit[1];
    out.nepal = name;
    add(40, `The page address uses the name "${name}" but is not on ${name}'s official site (${domains[0]}).`);
    const pathBait = BAIT_WORDS.filter((w) => pathTokens.some((t) => t.includes(w)));
    if (pathBait.length) add(20, `The page address contains bait words: ${pathBait.slice(0, 3).join(', ')}.`);
  }
  // Official domains where anyone can publish pages.
  const SHARED_PUBLISHING = /^(sites|docs|drive|forms)\.google\.com$|^(firebase)?storage\.googleapis\.com$|\.googleusercontent\.com$/;

  function check(rawUrl) {
    const out = { score: 0, reasons: [], brand: null };
    let u;
    try { u = new URL(rawUrl); } catch { return out; }
    if (!/^https?:$/.test(u.protocol)) return out;
    const host = u.hostname.toLowerCase();
    if (isPrivate(host)) return out;
    const add = (n, why) => { out.score += n; out.reasons.push(why); };

    if (u.username || u.password) add(60, 'The address hides its real destination behind an "@" sign.');
    if (isIP(host)) { add(35, 'The site uses a raw IP address instead of a name.'); return out; }

    const site = siteOf(host);
    if (isOfficial(site)) {
      if (SHARED_PUBLISHING.test(host) && !NEPAL_OFFICIAL.has(site)) nepalPath(u, out, add);
      return out;
    }

    const labels = host.split('.');
    const tld = labels[labels.length - 1];
    const siteLabel = site.split('.')[0];
    const tokens = labels.slice(0, -1).flatMap((l) => l.split('-')).filter(Boolean);

    if (labels.some((l) => l.startsWith('xn--'))) add(50, 'The address uses disguised international letters that can imitate a real site.');

    // Nepal banking (strict)
    for (const [key, [name, domains, weak]] of Object.entries(NEPAL)) {
      const official = domains[0];
      const squashed = siteLabel.replace(/-/g, '');
      const lookalike = !weak && siteLabel !== key && (
        unconfuse(siteLabel) === key ||
        (key.length >= 5 && distance(squashed, key) === 1) ||
        (key.length >= 10 && distance(squashed, key) === 2));
      const named = tokens.some((t) => t === key) || (!weak && (tokens.some((t) => t.includes(key)) || squashed.includes(key)));
      if (lookalike) {
        out.nepal = name;
        add(75, `"${site}" is made to look like ${name}'s real site (${official}).`);
        break;
      }
      if (named) {
        out.nepal = name;
        add(weak ? 45 : 70, `Uses the name "${name}" but is not ${name}'s official site (${official}).`);
        break;
      }
    }
    if (!out.nepal) nepalPath(u, out, add);
    if (out.nepal) {
      if (tokens.some((t) => BAIT_WORDS.some((w) => t.includes(w)))) out.score += 10;
      if (out.score >= 60) return out; // strict: already blocked, skip generic checks
    }

    // Faked brand names
    for (const brand of Object.keys(BRANDS)) {
      const official = BRANDS[brand][0];
      if (brand.length >= 4 && siteLabel !== brand && unconfuse(siteLabel) === brand) {
        out.brand = brand;
        add(70, `"${site}" is made to look like ${official} using look-alike letters.`);
        break;
      }
      if (brand.length >= 6 && siteLabel !== brand && distance(siteLabel, brand) === 1) {
        out.brand = brand;
        add(60, `"${site}" is one letter away from ${official}.`);
        break;
      }
      if (tokens.some((t) => t === brand || (brand.length >= 6 && t.includes(brand)))) {
        out.brand = brand;
        add(45, `Uses the name "${nameOf(brand)}" but is not an official ${nameOf(brand)} site.`);
        break;
      }
    }

    const bait = BAIT_WORDS.filter((w) => tokens.some((t) => t.includes(w)));
    if (bait.length) add(Math.min(20, bait.length * 10), `The address contains bait words: ${bait.slice(0, 3).join(', ')}.`);
    if (RISKY_TLDS.has(tld)) add(15, `".${tld}" addresses are cheap and often used for scams.`);
    if (labels.length - site.split('.').length >= 3) add(10, 'The address has an unusually long chain of sub-names.');
    if ((host.match(/-/g) || []).length >= 3) add(10, 'The address has many hyphens.');
    return out;
  }

  // Official Nepal bank/wallet name for a hostname, or null.
  function nepalOfficial(host) {
    host = host.toLowerCase().replace(/^www\./, '');
    for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) {
      if (NEPAL_OFFICIAL.has(h)) return NEPAL_OFFICIAL.get(h);
    }
    return null;
  }
  // Nepal bank/wallet named in some text (page title, logo alt, file name…), or null.
  function nepalMention(text) {
    const m = String(text || '').match(NEPAL_TEXT);
    if (m) return NEPAL_NAME_BY_TEXT(m[1]);
    const squashed = String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const key = Object.keys(NEPAL).find((k) => !NEPAL[k][2] && squashed.includes(k));
    return key ? NEPAL[key][0] : null;
  }
  const nepalDomainOf = (name) => Object.values(NEPAL).find(([n]) => n === name)?.[1][0] || null;

  return { check, siteOf, nameOf, isOfficial, isPrivate, nepalOfficial, nepalMention, nepalDomainOf };
})();
