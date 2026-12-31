// "Tell us what you want" alerts (owner, 2026-12-31): a sentence, typed or spoken, becomes
// the same saved-search criteria the rest of the app uses (scripts/saved_search_match.py).
// Plain rules, no AI service and nothing sent anywhere: the words are read here, in the browser.
// Every condition it finds comes back as its own line, so the person can tick each one off.
//
//   parseAlertWords("houses at auction in Polk County Florida under $20,000", { states, counties })
//   -> { conditions: [...], places: [...], criteria: {...}, unread: [...] }
//
// states:   { FL: "Florida", TX: "Texas", ... }
// counties: { FL: ["Polk", "Lee", ...], TX: [...] }   (county-centroids.json, keys)

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50, hundred: 100 };

// "$20,000", "20k", "20 thousand", "1.5 million", "five hundred" -> number
function moneyValue(s) {
  const t = String(s).toLowerCase().replace(/[$,\s]/g, "");
  const m = t.match(/^(\d+(?:\.\d+)?)(k|thousand|grand|m|mil|million)?$/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (m[2] === "k" || m[2] === "thousand" || m[2] === "grand") n *= 1000;
  if (m[2] === "m" || m[2] === "mil" || m[2] === "million") n *= 1000000;
  return Math.round(n);
}
const MONEY = String.raw`\$?\s?\d[\d,]*(?:\.\d+)?\s?(?:k|thousand|grand|million|mil|m)?\b`;

function fmtMoney(n) { return "$" + Number(n).toLocaleString("en-US"); }

function normalize(text) {
  let t = " " + String(text || "").replace(/[\u2018\u2019]/g, "'").replace(/[^\w$.,'+\- ]+/g, " ") + " ";
  // spoken numbers: "twenty thousand" -> "20 thousand", "five hundred" -> "500"
  t = t.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)\s+hundred\b/gi, (_, w) => String(NUM_WORDS[w.toLowerCase()] * 100));
  t = t.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred)\s+(thousand|million)\b/gi, (_, w, u) => NUM_WORDS[w.toLowerCase()] + " " + u);
  t = t.replace(/\b(a|an|one)\s+acre\b/gi, "1 acre");
  return t.replace(/\s+/g, " ");
}

// County names that are also everyday words: they count only with "County" after them.
const COMMON_WORDS = new Set(["lake", "bay", "union", "clay", "orange", "citrus", "hall", "park", "summit", "lincoln", "washington", "jefferson", "franklin", "jackson", "madison", "monroe", "marion", "grant", "story", "price", "house", "home", "wood", "rock", "sand", "water", "lamb", "live oak", "real", "hill", "glades", "gulf", "liberty", "taylor", "hamilton", "levy", "martin"]);

const TYPES = [
  ["House", /\b(houses?|homes?|single[- ]family|residential|sfr|duplex(es)?)\b/i, "Houses"],
  ["Vacant Lot", /\b(vacant|land|lots?|acreage|parcels? of land)\b/i, "Land and vacant lots"],
  ["Mobile/Manuf.", /\b(mobile( homes?)?|manufactured|trailers?)\b/i, "Mobile homes"],
  ["Condo", /\bcondos?(miniums?)?\b/i, "Condos"],
  ["Townhome", /\btown ?(homes?|houses?)\b/i, "Townhomes"],
  ["Commercial", /\b(commercial|office|warehouse|store|industrial|retail)\b/i, "Commercial"],
];
const LEDGERS = [
  ["auction", /\b(auctions?|tax (deed )?sales?|sheriff'?s? sales?|upcoming sales?|bid(ding)?)\b/i, "At auction (upcoming tax sales)"],
  ["laft", /\b(available|buy (it )?now|over the counter|otc|lands? available|county[- ]held|struck off|fixed price)\b/i, "Available now from the county"],
  ["certificate", /\b(liens?|certificates?|tax lien)\b/i, "Liens and certificates"],
];

export function parseAlertWords(text, ctx = {}) {
  const states = ctx.states || {}, counties = ctx.counties || {};
  const t = normalize(text), low = t.toLowerCase();
  const conditions = [];               // { key, label, value }
  const used = [];                     // [start, end] pieces of t that were understood
  const mark = re => { const out = []; let m; const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"); while ((m = g.exec(t))) { used.push([m.index, m.index + m[0].length]); out.push(m); } return out; };

  // ---- kind of property ----
  const types = [];
  for (const [val, re, label] of TYPES) if (mark(re).length) { types.push(val); conditions.push({ key: "types:" + val, label, crit: { types: [val] } }); }

  // ---- which list ----
  const ledgers = [];
  for (const [val, re, label] of LEDGERS) if (mark(re).length) { ledgers.push(val); conditions.push({ key: "ledger:" + val, label, ledger: val }); }

  // ---- price ----
  let m;
  const between = new RegExp(String.raw`\b(?:between|from)\s+(${MONEY})\s+(?:and|to|-)\s+(${MONEY})`, "i");
  const under = new RegExp(String.raw`\b(?:under|below|less than|up to|no more than|max(?:imum)?(?: of)?|at most|cheaper than|for less than|<)\s*(${MONEY})`, "i");
  const over = new RegExp(String.raw`\b(?:over|above|more than|at least|min(?:imum)?(?: of)?|starting at|>)\s*(${MONEY})(?!\s*acres?)`, "i");
  if ((m = t.match(between)) && !/acre/i.test(t.slice(m.index, m.index + m[0].length + 6))) {
    const a = moneyValue(m[1]), b = moneyValue(m[2]);
    if (a !== null && b !== null) { used.push([m.index, m.index + m[0].length]); conditions.push({ key: "price", label: `Price between ${fmtMoney(Math.min(a, b))} and ${fmtMoney(Math.max(a, b))}`, crit: { bid_min: Math.min(a, b), bid_max: Math.max(a, b) } }); }
  } else {
    if ((m = t.match(under)) && !/^\s*acres?/i.test(t.slice(m.index + m[0].length))) {
      const v = moneyValue(m[1]); if (v !== null) { used.push([m.index, m.index + m[0].length]); conditions.push({ key: "price_max", label: `Price under ${fmtMoney(v)}`, crit: { bid_max: v } }); }
    }
    if ((m = t.match(over))) {
      const v = moneyValue(m[1]); if (v !== null && v >= 100) { used.push([m.index, m.index + m[0].length]); conditions.push({ key: "price_min", label: `Price over ${fmtMoney(v)}`, crit: { bid_min: v } }); }
    }
  }

  // ---- size ----
  if ((m = t.match(/\b(?:at least|over|more than|minimum(?: of)?|min)?\s*(\d+(?:\.\d+)?)\s*\+?\s*(?:or more\s+)?acres?\b/i))) {
    const a = parseFloat(m[1]); const max = /\b(under|less than|below|up to|at most)\s*$/i.test(t.slice(0, m.index));
    used.push([m.index, m.index + m[0].length]);
    conditions.push(max ? { key: "acres_max", label: `Up to ${a} acre${a === 1 ? "" : "s"}`, crit: { acreage_max: a } }
      : { key: "acres_min", label: `At least ${a} acre${a === 1 ? "" : "s"}`, crit: { acreage_min: a } });
  }

  // ---- with a picture ----
  if (mark(/\bwith (a )?(photos?|pictures?|images?)\b/i).length) conditions.push({ key: "imagery", label: "Has a picture", crit: { imagery: "has" } });

  // ---- places: state names, then counties ----
  const named = new Set();
  for (const [st, name] of Object.entries(states)) {
    const re = new RegExp(String.raw`\b${name.replace(/ /g, "\\s+")}\b`, "i");
    if (mark(re).length) named.add(st);
    // two-letter codes only in capitals, so "in", "or", "me" stay words
    if (new RegExp(String.raw`(^|[\s,])${st}(?=[\s,.]|$)`).test(t)) { mark(new RegExp(String.raw`\b${st}\b`)); named.add(st); }
  }
  const places = [];                   // { st, county|null }
  const search = named.size ? [...named] : Object.keys(counties);
  const found = new Map();             // county name (lower) -> [st...]
  for (const st of search) {
    for (const c of counties[st] || []) {
      const re = new RegExp(String.raw`\b${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/^St\\?\.? /i, "(?:St\\.?|Saint) ").replace(/ /g, "\\s+")}(?:\s+(?:county|parish|counties|parishes))?\b`, "i");
      const hit = low.match(re);
      if (!hit) continue;
      // "Lake" in "Lake County" is a county; "lake" alone in "near a lake" is not
      if (!/\b(county|parish|counties|parishes)\b/i.test(hit[0]) && COMMON_WORDS.has(c.toLowerCase())) continue;
      mark(re);
      if (!found.has(c.toLowerCase())) found.set(c.toLowerCase(), { name: c, states: [] });
      found.get(c.toLowerCase()).states.push(st);
    }
  }
  for (const { name, states: sts } of found.values()) for (const st of sts) places.push({ st, county: name });
  for (const st of named) if (!places.some(p => p.st === st)) places.push({ st, county: null });

  // ---- what was not understood (shown, never guessed at) ----
  const keep = t.split("").map(() => true);
  used.forEach(([a, b]) => { for (let i = a; i < b; i++) keep[i] = false; });
  const left = t.split("").filter((_, i) => keep[i]).join("").toLowerCase()
    .replace(/\b(i|i'm|im|we|want|wanna|would|like|looking|look|for|me|to|get|find|show|alert|alerts|notify|notification|notifications|tell|let|know|when|there|is|are|a|an|the|any|in|of|on|at|and|or|with|that|which|new|properties|property|county|counties|parish|state|please|just|only|some|all|price|priced|cost|costs|bid|opening|listed|list|listing|listings|deals?|cheap|good|ones?|them|it|my|from|send|text|email|e-mail|push|message|me|about|anything|everything|area|near|by|go|up|out|be|can|you|have|has|got|gets|being|also|whatever|kind|type|types|stuff|things?|ok|okay|so|um|uh|like|now|tax|taxes|sale|sales|buy|buying|purchase|under|over|below|above|than|less|more|dollars?|bucks|county's)\b/g, " ")
    .replace(/[^a-z0-9$ ]/g, " ").replace(/\s+/g, " ").trim();
  const unread = left ? [...new Set(left.split(" ").filter(w => w.length > 2))] : [];

  return { conditions, places, unread, types, ledgers };
}

// The saved searches for what is ticked: one per state and list (the app stores a search per state;
// a search with no list covers all of them). Returns [{ st, name, criteria }].
export function alertSearches(parsed, ticked, ledgerNames) {
  const on = c => ticked == null || ticked.has(c.key);
  const crit = {};
  const types = [];
  for (const c of parsed.conditions) {
    if (!on(c) || c.ledger) continue;
    if (c.crit && c.crit.types) types.push(...c.crit.types);
    else if (c.crit) Object.assign(crit, c.crit);
  }
  if (types.length) crit.types = types;
  crit.available_only = true;
  const ledgers = parsed.conditions.filter(c => c.ledger && on(c)).map(c => c.ledger);
  const places = parsed.places.filter(p => ticked == null || ticked.has(placeKey(p)));
  const byState = new Map();
  for (const p of places) {
    if (!byState.has(p.st)) byState.set(p.st, []);
    if (p.county) byState.get(p.st).push(p.county);
  }
  const out = [];
  for (const [st, cs] of byState) {
    for (const lg of ledgers.length ? ledgers : [null]) {
      const criteria = Object.assign({}, crit, lg ? { ledger: lg } : {}, cs.length ? { counties: [...new Set(cs)] } : {});
      out.push({ st, criteria, name: alertName(parsed, ticked, st, cs, lg, ledgerNames) });
    }
  }
  return out;
}

const LEDGER_SAY = { auction: "at auction", laft: "for sale now from the county", certificate: "as liens or certificates" };

export function placeKey(p) { return "place:" + p.st + ":" + (p.county || "*"); }

function alertName(parsed, ticked, st, cs, lg, ledgerNames) {
  const on = c => ticked == null || ticked.has(c.key);
  const what = parsed.conditions.filter(c => on(c) && !c.ledger).map(c => c.label);
  const where = cs.length ? cs.join(", ") : st;
  const list = lg ? (ledgerNames && ledgerNames[lg]) || lg : "";
  return [where, list, ...what].filter(Boolean).join(" · ").slice(0, 80);
}

// One clear sentence: "Houses at auction in Polk County, Florida, price under $20,000."
export function alertSentence(parsed, ticked, stateNames) {
  const on = c => ticked == null || ticked.has(c.key);
  const kinds = parsed.conditions.filter(c => on(c) && c.crit && c.crit.types).map(c => c.label.toLowerCase());
  const lists = parsed.conditions.filter(c => on(c) && c.ledger).map(c => LEDGER_SAY[c.ledger]);
  const rest = parsed.conditions.filter(c => on(c) && c.crit && !c.crit.types).map(c => c.label.toLowerCase());
  const places = parsed.places.filter(p => ticked == null || ticked.has(placeKey(p)))
    .map(p => p.county ? `${p.county} County, ${stateNames[p.st] || p.st}` : stateNames[p.st] || p.st);
  if (!places.length) return "";
  const what = kinds.length ? kinds.join(" or ") : "properties";
  let s = `New ${what}${lists.length ? " " + lists.join(" or ") : ""} in ${places.join(", ")}`;
  if (rest.length) s += ", " + rest.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1) + ".";
}
