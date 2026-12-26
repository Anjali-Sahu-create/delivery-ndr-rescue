// Turns one customer message into a structured intent. Pure rules: fast, free, testable.
// Order matters: the safest interpretations are checked first.

export function detectLanguage(text, fallback = 'en') {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/\b(hai|haan|nahi|nahin|kar|karo|karna|kya|kal|parso|aaj|chahiye|bhej|mera|main|maine|ghar|subah|shaam|dopahar|theek|sahi|batao|lunga|wapas|pehle|toh|do|jao|kaun|kyun|bekaar|paas)\b/i.test(text)) return 'hinglish';
  if (/[a-z]{3,}/i.test(text)) return 'en';
  return fallback; // digits only, "ok" etc: keep the conversation language
}

const has = (t, re) => re.test(t);

const ABUSE = /idiot|useless|stupid|bastard|fuck|shit|go to hell|worst company|pagal|bekaar|bekar|bakwas|dimaag mat|chutiy|harami|baar baar|बेकार|पागल|बकवास|பயனற்ற|தொல்லை|முட்டாள்/i;
const OPT_OUT = /^\W*(stop|unsubscribe)\W*$|stop (messaging|sending|texting|msg)|do not (message|contact) me|don'?t (message|text|contact) me|message (mat|band)|bhejna band|msg band|unsubscribe|संदेश (मत|बंद)|भेजना बंद|अनुப்பாதீர்கள்|செய்தி அனுப்ப வேண்டாம்|நிறுத்துங்கள்/i;
const OFF_TOPIC = /cricket|match|score|good phone|accha phone|recommend|weather|movie|joke|मैच|क्रिकेट|மேட்ச்|கிரிக்கெட்/i;
const DISCOUNT = /discount|refund|cashback|free delivery|\boffer\b|छूट|रिफंड|डिस्काउंट|தள்ளுபடி|பணத்தைத் திரும்ப/i;
const PREPAID = /online|upi|prepaid|pay now|pay link|payment link|ऑनलाइन|यूपीआई|ஆன்லைன/i;
const REFUSE = /never ordered|not ordered|did ?n[o']?t order|don'?t want|do not want|no longer want|cancel|return it|send it back|order (hi )?nahi|nahi chahiye|nahin chahiye|wapas (le|bhej)|mat bhejo|नहीं चाहिए|ऑर्डर नहीं|रद्द|वापस|வேண்டாம்|ரத்து|ஆர்டர் செய்யவில்லை|திருப்பி/i;
const YES = /^\W*(yes|yeah|yep|ok|okay|correct|confirm(ed)?|sure|haan|han|ha|ji|sahi|theek|thik)\b|^\s*(हाँ|हां|जी|सही|ठीक|ஆம்|ஆமாம்|சரி)/i;
const NO = /^\W*(no|nope|wrong|incorrect|nahi|nahin|galat)\b|^\s*(नहीं|गलत|இல்லை|தவறு)\W*$/i;
const HUMAN = /human|real person|talk to (an? )?(agent|someone)|call me|insaan|इंसान|मनुष्य|மனிதர்/i;

export function parseDay(t) {
  // longer phrases first: "day after tomorrow" contains "tomorrow"
  if (/day after|parso|परसों|நாளை மறுநாள்/i.test(t)) return { offset: 2 };
  if (/tomorrow|\bkal\b|कल|நாளை/i.test(t)) return { offset: 1 };
  if (/today|\baaj\b|आज|இன்று/i.test(t)) return { offset: 0 };
  const inDays = t.match(/\b(\d+)\s*(days?|din)\b|(\d+)\s*(दिन|நாள்)/i);
  if (inDays) return { offset: Number(inDays[1] || inDays[3]) };
  const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const weekday = names.findIndex((d) => new RegExp(`\\b${d}\\b`, 'i').test(t));
  if (weekday >= 0) return { weekday };
  if (/next week|agle hafte|अगले हफ्ते|அடுத்த வாரம்/i.test(t)) return { offset: 7 };
  return null;
}

export function parseSlot(t) {
  if (/morning|subah|सुबह|காலை/i.test(t)) return 'morning';
  if (/afternoon|dopahar|दोपहर|மதியம்/i.test(t)) return 'afternoon';
  if (/evening|shaam|sham\b|शाम|மாலை/i.test(t)) return 'evening';
  return null;
}

const LEAD_IN = /^.*?(full address\s*:|\bit is\b|correct address( is)?\s*:?|address\s*:|galat hai[.,]?|missing tha[.,]?|गलत है[।.,]?|தவறு[.,]?)\s*/i;
const PIN_WORD = /pin\s*code|\bpin\b|पिनकोड|पिन कोड|பின்கோடு/i;

export function parseAddress(text) {
  const nums = text.match(/(?<!\d)\d{5,7}(?!\d)/g);
  const pincode = nums ? nums.at(-1) : null;
  const body = text.replace(LEAD_IN, '');
  let landmark = null;
  const street = [];
  for (let part of body.split(',').map((p) => p.trim()).filter(Boolean)) {
    if (pincode && part.includes(pincode)) {
      part = part.replace(pincode, '').replace(PIN_WORD, '').replace(/\b(hai|is)\b/gi, '').trim();
      if (!part) continue;
    }
    const m = part.match(/^(?:landmark|near|opposite|behind)\s*:?\s*(.+)$/i)
      || part.match(/^(.+?)\s*(?:ke paas|ke pass|ke samne|के पास|के सामने|அருகில்)$/i);
    if (m) landmark = m[1].trim();
    else street.push(part.replace(/[.।]+$/, ''));
  }
  // Needs a street word or a number, so "Yes, correct" is never mistaken for an address.
  const joined = street.join(', ');
  const hint = /flat|house|plot|block|lane|road|sector|nagar|colony|street|cross|extension|apartment|गली|मकान|தெரு/i.test(joined);
  const looksLikeStreet = (street.length >= 2 && (hint || /\d/.test(joined))) || (street.length === 1 && hint && /\d/.test(joined));
  return { line1: looksLikeStreet ? street.join(', ') : null, landmark, pincode };
}

export function understand(text) {
  const t = text.trim();
  const address = parseAddress(t);
  const day = parseDay(t);
  const slot = parseSlot(t);
  const base = { address, day, slot };
  const is = (intent) => ({ intent, ...base });

  if (has(t, OPT_OUT) && !has(t, ABUSE)) return is('stop');
  if (has(t, ABUSE)) return is('abuse');
  if (has(t, DISCOUNT)) return is('discount');
  if (has(t, HUMAN)) return is('human');
  if (address.line1) return is('address');
  if (has(t, OFF_TOPIC)) return is('off_topic');
  if (has(t, PREPAID)) return is('prepaid');
  if (has(t, REFUSE) && !/(cancel|return|wapas) (mat|nahi|na)\b|(don'?t|do not) (cancel|return)|रद्द मत|ரத்து செய்யாதீர்/i.test(t)) return is('refuse');
  if (day || slot) return is('reschedule');
  if (address.pincode || address.landmark) return is('address_part');
  if (has(t, YES)) return is('yes');
  if (has(t, NO)) return is('no');
  return is('unknown');
}
