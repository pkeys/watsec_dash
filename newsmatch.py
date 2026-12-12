#!/usr/bin/env python3
"""
How a news article is matched to the framework's pathway. Pure functions: no
network, no state. news.py fetches the feeds and calls classify() on each item.

Three questions per article (title + summary):

1. Which countries? Country names, common short names and demonyms are matched
   LONGEST FIRST in one pass, so "South Sudan" is not also read as "Sudan",
   "Papua New Guinea" not as "Guinea", "Niger Delta" goes to Nigeria and
   "Indian Ocean" to nobody. A name claimed by two countries (the World Bank's
   "Korea" for both Koreas) is dropped unless resolved below. Articles naming
   more than MAX_COUNTRIES countries are regional round-ups and are not
   attributed at all.

2. Is it about a water disturbance? It must contain a WATER term: an event or
   a water-system stress (drought, flood, dam, water shortage...), in any
   ordinary inflection (flood, floods, flooded, flooding).

3. Is it a water -> instability NEXUS? A water term and an INSTABILITY term
   within NEAR_WORDS words of each other in the same sentence, so a digest
   that mentions floods in one place and an attack in another does not count.
   Digests and live blogs never count as nexus. Displacement, famine and
   deaths are left out of the instability list on purpose: the framework puts
   displacement among secondary impacts, and "floods killed 20" is a disaster,
   not instability.

MATCH_VERSION is stored with harvested articles; when the rules change, the
old matches are discarded and re-read from the feeds.
"""
import re

MATCH_VERSION = 2
NEAR_WORDS = 12        # max words between a water term and an instability term
MAX_COUNTRIES = 4      # more than this -> a regional round-up, not attributed

# Water disturbance or water-system stress (Beames et al. §3.2). Stems: the
# matcher adds s / es / ed / ing.
WATER_TERMS = [
    "drought", "flood", "flash flood", "deluge", "inundation", "dry spell",
    "rainfall", "heavy rain", "monsoon", "cyclone", "typhoon", "hurricane",
    "water shortage", "water scarcity", "water crisis", "water stress",
    "water supply", "water rationing", "water access", "water rights",
    "water sharing", "water point", "borehole", "crop failure",
    "dam", "reservoir", "irrigation", "aquifer", "groundwater", "desertification",
    # explicit water-conflict phrases (they also carry an instability term)
    "water conflict", "water war", "water dispute", "water protest", "water riot",
    "water tension",
]

# Instability, grievance and mobilisation (§3.5-3.7).
INSTABILITY_TERMS = [
    "conflict", "clash", "fighting", "war", "armed", "attack", "violence", "violent",
    "militia", "insurgency", "insurgent", "rebel", "fighter", "coup",
    "protest", "protester", "demonstration", "demonstrator", "riot", "unrest",
    "uprising", "grievance", "tension", "dispute", "disputed", "instability",
]

# Multi-topic formats: co-occurrence in them says nothing about a link.
ROUNDUP_RE = re.compile(
    r"\b(news in brief|in brief|round-?up|live updates?|live blog|as it happened|"
    r"what we know|morning briefing|evening briefing|daily briefing|week in review|"
    r"the week in|headlines)\b")

# Common names the World Bank's formal names miss, plus demonyms and places
# that identify a country in news copy.
EXTRA_TERMS = {
    "AFG": ["afghan", "kabul", "taliban"],
    "SYR": ["syria", "syrian", "damascus", "aleppo"],
    "YEM": ["yemeni", "houthi", "sanaa", "aden"],
    "SOM": ["somali", "mogadishu", "al-shabaab"],
    "SDN": ["sudanese", "khartoum", "darfur", "el fasher", "kordofan"],
    "SSD": ["south sudanese", "juba"],
    "ETH": ["ethiopian", "addis ababa", "tigray", "amhara", "oromia"],
    "COD": ["congo", "congolese", "dr congo", "drc", "democratic republic of congo",
            "democratic republic of the congo", "kinshasa", "goma", "north kivu", "south kivu"],
    "COG": ["republic of congo", "republic of the congo", "congo-brazzaville", "brazzaville"],
    "NGA": ["nigerian", "abuja", "lagos", "boko haram", "niger delta"],
    "MLI": ["malian", "bamako"], "BFA": ["burkinabe", "ouagadougou", "burkina faso"],
    "NER": ["nigerien", "niamey"],
    "PAK": ["pakistani", "islamabad", "karachi"], "IND": ["indian", "new delhi"],
    "UKR": ["ukrainian", "kyiv", "kiev"], "RUS": ["russia", "russian", "moscow", "kremlin"],
    "IRN": ["iranian", "tehran"], "IRQ": ["iraqi", "baghdad"],
    "MMR": ["myanmar", "burma", "burmese", "rohingya", "naypyidaw"],
    "KEN": ["kenyan", "nairobi"], "TCD": ["chadian", "n'djamena"],
    "MOZ": ["mozambican", "maputo", "cabo delgado"], "ZWE": ["zimbabwean", "harare"],
    "VEN": ["venezuelan", "caracas"], "HTI": ["haitian", "port-au-prince"],
    "LBN": ["lebanese", "beirut", "hezbollah"],
    "PSE": ["palestine", "palestinian", "gaza", "west bank"],
    "ISR": ["israeli", "jerusalem", "tel aviv"],
    "BGD": ["bangladeshi", "dhaka"], "LKA": ["sri lankan", "colombo"],
    "MDG": ["malagasy", "antananarivo"], "MWI": ["malawian", "lilongwe"],
    "TZA": ["tanzanian", "dodoma", "dar es salaam"], "UGA": ["ugandan", "kampala"],
    "CMR": ["cameroonian", "yaounde"], "CAF": ["central african republic", "bangui"],
    "BDI": ["burundian", "bujumbura"], "EGY": ["egyptian", "cairo"],
    "TUR": ["turkey", "turkish", "ankara"], "CIV": ["ivory coast", "cote d'ivoire", "côte d'ivoire", "ivorian"],
    "LAO": ["laos"], "VNM": ["vietnam", "vietnamese"], "KOR": ["south korea", "south korean"],
    "PRK": ["north korea", "north korean"], "KGZ": ["kyrgyzstan"], "SVK": ["slovakia"],
    "CZE": ["czech republic"], "CPV": ["cape verde"], "SWZ": ["swaziland"],
    "MKD": ["north macedonia", "macedonia"], "BRN": ["brunei"], "FSM": ["micronesia"],
    "HKG": ["hong kong"], "GBR": ["britain", "british"], "USA": ["united states"],
    "IRL": ["ireland"], "GMB": ["gambia", "gambian"], "BHS": ["bahamas"],
    "LBY": ["libyan", "tripoli", "benghazi", "derna"], "TUN": ["tunisian"],
    "DZA": ["algerian"], "MAR": ["moroccan"], "JOR": ["jordanian", "amman"],
    "SAU": ["saudi"], "ARE": ["emirati", "uae"], "AZE": ["azerbaijani"],
    "ARM": ["armenian"], "GEO": ["tbilisi"], "TJK": ["tajik"], "UZB": ["uzbek"],
}

# Phrases that contain a country word but name no country.
BLOCKERS = ["indian ocean", "gulf of guinea", "new guinea", "gulf of mexico",
            "atlanta, georgia", "georgia, usa", "lake chad basin"]

_SUFFIX = r"(?:s|es|ed|ing)?"


def _alt(terms, suffix=""):
    """One regex alternation, longest first, each term whole-word."""
    terms = sorted(set(terms), key=len, reverse=True)
    return re.compile(r"\b(" + "|".join(re.escape(t) + suffix for t in terms) + r")\b")


WATER_RE = _alt(WATER_TERMS, _SUFFIX)
INSTAB_RE = _alt(INSTABILITY_TERMS, _SUFFIX)
_SENT_SPLIT = re.compile(r"(?<=[.!?;])\s+|\s+[–—|]\s+|:\s+")


def build_country_index(countries):
    """{iso3: {name}} -> (regex, {term: iso3 or None})."""
    claims = {}
    for iso, meta in countries.items():
        base = re.split(r"[,(]", meta["name"])[0].strip().lower()
        names = [base] if len(base) >= 4 else []
        names += [t.lower() for t in EXTRA_TERMS.get(iso, [])]
        for t in names:
            if len(t) >= 3:
                claims.setdefault(t, set()).add(iso)
    owner = {}
    for t, isos in claims.items():
        explicit = [i for i in isos if t in (x.lower() for x in EXTRA_TERMS.get(i, []))]
        if len(isos) == 1:
            owner[t] = next(iter(isos))
        elif len(explicit) == 1:          # e.g. "congo": claimed by both, resolved to DRC
            owner[t] = explicit[0]
        # else ambiguous (WB "Korea" for both Koreas): dropped
    for b in BLOCKERS:
        owner[b] = None
    return _alt(owner.keys()), owner


def countries_in(text, index):
    rx, owner = index
    out = []
    for m in rx.finditer(text):
        iso = owner.get(m.group(1))
        if iso and iso not in out:
            out.append(iso)
    return out


def _word_index(text, pos):
    return len(text[:pos].split())


def is_nexus(text):
    """A water term within NEAR_WORDS words of an instability term, in one sentence."""
    if ROUNDUP_RE.search(text):
        return False
    for sent in _SENT_SPLIT.split(text):
        w = [_word_index(sent, m.start()) for m in WATER_RE.finditer(sent)]
        if not w:
            continue
        i = [_word_index(sent, m.start()) for m in INSTAB_RE.finditer(sent)]
        if any(abs(a - b) <= NEAR_WORDS for a in w for b in i):
            return True
    return False


def classify(title, summary, index):
    """-> {water, nexus, countries, broad} for one article."""
    blob = f"{title}. {summary}".lower()
    water = bool(WATER_RE.search(blob))
    cs = countries_in(blob, index) if water else []
    broad = len(cs) > MAX_COUNTRIES
    return {"water": water, "nexus": water and not broad and is_nexus(blob),
            "countries": [] if broad else cs, "broad": broad}
