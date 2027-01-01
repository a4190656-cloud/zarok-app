/* זרוק — Hebrew natural-language parser (runs locally, no network).
 * ZarokParser.parse(text, now?, opts?) → structured item draft.
 * Works in the browser (window.ZarokParser) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  var HE = '\\u0590-\\u05FF';
  var B = '(?<![' + HE + 'A-Za-z0-9])';           // word start
  var E = '(?![' + HE + 'A-Za-z0-9])';            // word end
  var DAY = 86400000;

  function rx(src, flags) { return new RegExp(src, flags || 'u'); }

  // ---------- numbers in words ----------
  var NUM_WORDS = {
    'אחת': 1, 'אחד': 1, 'שתיים': 2, 'שתים': 2, 'שני': 2, 'שתי': 2, 'שניים': 2,
    'שלוש': 3, 'שלושה': 3, 'ארבע': 4, 'ארבעה': 4, 'חמש': 5, 'חמישה': 5,
    'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7, 'שמונה': 8, 'תשע': 9, 'תשעה': 9,
    'עשר': 10, 'עשרה': 10, 'אחת עשרה': 11, 'אחד עשר': 11, 'שתים עשרה': 12, 'שתיים עשרה': 12, 'שנים עשר': 12,
    'עשרים': 20, 'שלושים': 30, 'ארבעים': 40, 'חמישים': 50
  };
  var HOUR_ALT = 'אחת עשרה|שתים עשרה|שתיים עשרה|אחת|שתיים|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר';
  var NUM_ALT = Object.keys(NUM_WORDS).sort(function (a, b) { return b.length - a.length; }).join('|');
  function toNum(s) {
    if (s == null) return null;
    s = String(s).trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    return NUM_WORDS.hasOwnProperty(s) ? NUM_WORDS[s] : null;
  }

  var WEEKDAYS = [
    ['ראשון', "א'", 'א׳'], ['שני', "ב'", 'ב׳'], ['שלישי', "ג'", 'ג׳'], ['רביעי', "ד'", 'ד׳'],
    ['חמישי', "ה'", 'ה׳'], ['שישי', "ו'", 'ו׳'], ['שבת', 'שבת', 'שבת']
  ];
  var WD_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  var MONTHS = {
    'ינואר': 0, 'פברואר': 1, 'מרץ': 2, 'מרס': 2, 'אפריל': 3, 'מאי': 4, 'יוני': 5, 'יולי': 6,
    'אוגוסט': 7, 'ספטמבר': 8, 'אוקטובר': 9, 'נובמבר': 10, 'דצמבר': 11
  };
  var MONTH_ALT = Object.keys(MONTHS).join('|');

  // ---------- categories ----------
  var CATEGORIES = {
    shopping: { label: 'קניות', icon: '🛒' },
    money:    { label: 'כספים', icon: '💳' },
    health:   { label: 'בריאות', icon: '🩺' },
    family:   { label: 'משפחה', icon: '👨‍👩‍👧' },
    work:     { label: 'עבודה', icon: '💼' },
    home:     { label: 'בית', icon: '🏠' },
    torah:    { label: 'לימוד', icon: '📖' },
    general:  { label: 'כללי', icon: '📌' }
  };
  var CAT_WORDS = {
    shopping: ['לקנות', 'קניות', 'קנייה', 'סופר', 'מכולת', 'שוק', 'חלב', 'לחם', 'ביצים', 'ירקות', 'פירות', 'עוף', 'בשר', 'אורז', 'קמח', 'סוכר', 'שמן', 'מצרכים', 'להזמין'],
    money:    ['לשלם', 'תשלום', 'תשלומים', 'חשבון', 'חשבונית', 'חשמל', 'ארנונה', 'גז', 'בנק', 'משכנתא', 'הלוואה', 'כסף', 'צק', "צ'ק", 'צ׳ק', 'העברה', 'מס', 'מיסים', 'ביטוח', 'החזר', 'אשראי', 'גמח', 'גמ"ח', 'גמ״ח', 'משכורת', 'שכר', 'חוב', 'ועד'],
    health:   ['רופא', 'רופאה', 'תור', 'קופח', 'קופ"ח', 'קופ״ח', 'מרפאה', 'תרופה', 'תרופות', 'בדיקה', 'בדיקות', 'שיניים', 'רופאת', 'מרקחת', 'מרשם', 'חיסון', 'הפניה', 'אחות', 'פיזיותרפיה', 'ויטמינים', 'דם'],
    family:   ['אמא', 'אבא', 'סבא', 'סבתא', 'ילדים', 'הילדים', 'ילד', 'בן', 'בת', 'אשתי', 'בעלי', 'משפחה', 'אח', 'אחי', 'אחותי', 'דוד', 'דודה', 'גיס', 'גיסה', 'חמי', 'חמותי', 'חתונה', 'מצווה', 'ברית', 'שמחה', 'אירוסין', 'הולדת', 'גן', 'מעון', 'תלמוד', 'ת"ת', 'ת״ת', 'אסיפת', 'מורה', 'מתנה', 'נכדים', 'הורים'],
    work:     ['עבודה', 'לקוח', 'לקוחה', 'לקוחות', 'פגישה', 'פגישת', 'מייל', 'אימייל', 'הצעת', 'פרויקט', 'דוח', 'דו"ח', 'דו״ח', 'משרד', 'בוס', 'מנהל', 'זום', 'מצגת', 'חוזה', 'ספק', 'הזמנה', 'אתר', 'עסק', 'שיווק', 'קמפיין', 'עובד', 'עובדים'],
    home:     ['לנקות', 'ניקיון', 'כביסה', 'לתקן', 'תיקון', 'אינסטלטור', 'חשמלאי', 'בית', 'הבית', 'מטבח', 'סלון', 'גינה', 'לסדר', 'כלים', 'פח', 'זבל', 'מזגן', 'נורה', 'מקרר', 'תנור', 'שיפוץ', 'לצבוע', 'מדיח', 'מכונת', 'ארון', 'סוכה'],
    torah:    ['שיעור', 'ללמוד', 'לימוד', 'חברותא', 'דף', 'גמרא', 'משניות', 'תהילים', 'תפילה', 'מנחה', 'מעריב', 'שחרית', 'ישיבה', 'כולל', 'הלכה', 'פרשה', 'פרשת', 'מוסר', 'צדקה', 'מעשר', 'מעשרות', 'מקווה', 'בית כנסת']
  };
  var TAG_TO_CAT = { 'קניות': 'shopping', 'כספים': 'money', 'כסף': 'money', 'בריאות': 'health', 'משפחה': 'family', 'עבודה': 'work', 'בית': 'home', 'לימוד': 'torah', 'תורה': 'torah' };
  var PREFIXES = ['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ'];

  function catOfWord(w) {
    var tries = [w];
    for (var i = 0; i < 2; i++) {
      var last = tries[tries.length - 1];
      if (last.length > 2 && PREFIXES.indexOf(last[0]) >= 0) tries.push(last.slice(1));
    }
    var order = ['shopping', 'money', 'health', 'torah', 'work', 'home', 'family'];
    for (var t = 0; t < tries.length; t++) {
      for (var o = 0; o < order.length; o++) {
        if (CAT_WORDS[order[o]].indexOf(tries[t]) >= 0) return order[o];
      }
    }
    return null;
  }

  // ---------- date helpers ----------
  function startOfDay(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function nextWeekday(now, wd, allowToday) {
    var d = startOfDay(now);
    var diff = (wd - d.getDay() + 7) % 7;
    if (diff === 0 && !allowToday) diff = 7;
    return addDays(d, diff);
  }

  // Approximate sunset (NOAA algorithm) for a location; returns a Date.
  function sunset(date, lat, lng) {
    lat = lat == null ? 31.778 : lat; lng = lng == null ? 35.235 : lng;
    var d0 = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    var n = Math.floor((d0 - Date.UTC(2000, 0, 1, 12)) / DAY) + 1;
    var Js = n - lng / 360;
    var M = (357.5291 + 0.98560028 * Js) % 360;
    var Mr = M * Math.PI / 180;
    var C = 1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr);
    var lam = (M + C + 180 + 102.9372) % 360, lr = lam * Math.PI / 180;
    var Jt = 2451545.0 + Js + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * lr);
    var dec = Math.asin(Math.sin(lr) * Math.sin(23.44 * Math.PI / 180));
    var la = lat * Math.PI / 180;
    var cosw = (Math.sin(-0.833 * Math.PI / 180) - Math.sin(la) * Math.sin(dec)) / (Math.cos(la) * Math.cos(dec));
    var w = Math.acos(Math.max(-1, Math.min(1, cosw))) * 180 / Math.PI;
    var Jset = Jt + w / 360;
    return new Date((Jset - 2440587.5) * DAY);
  }
  // Shabbat window containing/after a moment: candle lighting = Fri sunset − 30 min, end = Sat sunset + 40 min.
  function shabbatWindow(d) {
    var day = d.getDay();
    var fri = startOfDay(addDays(d, day === 6 ? -1 : 5 - day));
    var start = new Date(sunset(fri).getTime() - 30 * 60000);
    var end = new Date(sunset(addDays(fri, 1)).getTime() + 40 * 60000);
    return { start: start, end: end };
  }
  function isShabbat(d) {
    var day = d.getDay();
    if (day !== 5 && day !== 6) return false;
    var w = shabbatWindow(d);
    return d >= w.start && d < w.end;
  }
  function afterShabbat(d) {
    var w = shabbatWindow(d);
    var e = new Date(w.end.getTime() + 10 * 60000);
    e.setSeconds(0, 0);
    var m = e.getMinutes(); e.setMinutes(Math.ceil(m / 5) * 5);
    return e;
  }

  // ---------- main parse ----------
  function parse(input, now, opts) {
    now = now ? new Date(now) : new Date();
    opts = opts || {};
    var startHour = opts.startHour != null ? opts.startHour : 9;
    var raw = String(input || '');
    var s = ' ' + raw.replace(/[\u05BE\u2010-\u2015]/g, '-').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ') + ' ';
    var out = {
      raw: raw, title: '', type: 'task', priority: 'normal', category: null, tags: [], checklist: [],
      date: null, hasTime: false, recurrence: null, recurDay: null, matched: [], notes: []
    };

    function cut(re, fn) {
      var g = new RegExp(re.source, re.flags.indexOf('g') >= 0 ? re.flags : re.flags + 'g');
      var all = Array.from(s.matchAll(g));
      for (var k = 0; k < all.length; k++) {
        var m = all[k];
        var r = fn ? fn(m) : true;
        if (r === false) continue;
        out.matched.push(m[0].trim());
        s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
        return m;
      }
      return null;
    }

    var day = null;            // Date (start of day) when a day is known
    var hour = null, minute = 0, part = null, relMs = null, monthEnd = false, dayExplicit = false;

    // --- tags
    s = s.replace(/#([\u0590-\u05FFA-Za-z0-9_"״']+)/g, function (all, t) {
      out.tags.push(t); out.matched.push(all);
      if (TAG_TO_CAT[t] && !out.category) out.category = TAG_TO_CAT[t];
      return ' ';
    });

    // --- reminder verbs ("תזכיר לי", "להזכיר לי ש")
    var forceReminder = false;
    cut(rx(B + '(?:ת?זכיר(?:י|ו)?|להזכיר|תזכורת|זכור|לזכור)' + E + '(?:\\s+לי)?(?:\\s*[:\\-])?(?:\\s+ש(?=[' + HE + ']{2}))?'), function () { forceReminder = true; });

    // --- importance
    var LOW_RE = rx(B + '(?:לא\\s+(?:דחוף|בוער|חשוב)|בלי\\s+לחץ|מתישהו|כשיהיה\\s+(?:לי\\s+)?זמן|כשיהיה\\s+לי\\s+כוח|אולי|יום\\s+אחד|בהזדמנות|אם\\s+יהיה\\s+זמן)' + E + '\\s*[,.]?');
    while (cut(LOW_RE)) out.priority = 'low';
    if (out.priority !== 'low' && cut(rx('(?:' + B + '(?:דחוף|דחופה|חשוב\\s+מאוד|חשוב|חשובה|חובה|קריטי|בהול|בוער|מיד|מייד|ASAP|asap)' + E + '\\s*!*\\s*[,:.\\-]?|!{2,}|🔥|‼️?)'))) {
      out.priority = 'high';
      // swallow a second high marker
      cut(rx('(?:' + B + '(?:דחוף|חשוב|חובה)' + E + '\\s*!*|!{2,}|🔥)'));
    }

    // --- recurrence
    var rec = null;
    cut(rx(B + '(?:ב)?כל\\s+(?:יום\\s+)?(?:ה)?(ראשון|שני|שלישי|רביעי|חמישי|שישי)' + E), function (m) {
      rec = 'weekly'; out.recurDay = WD_NAMES.indexOf(m[1]);
    }) ||
    cut(rx(B + '(?:ב)?כל\\s+(ערב\\s+|מוצאי\\s+)?שבת' + E), function (m) { rec = 'weekly'; out.recurDay = m[1] && /ערב/.test(m[1]) ? 5 : 6; if (m[1] && /מוצאי/.test(m[1])) { hour = 20; minute = 0; } }) ||
    cut(rx(B + '(?:ב)?כל\\s+(יום|בוקר|ערב|לילה|שבוע|חודש|שנה)' + E), function (m) {
      rec = { 'יום': 'daily', 'בוקר': 'daily', 'ערב': 'daily', 'לילה': 'daily', 'שבוע': 'weekly', 'חודש': 'monthly', 'שנה': 'yearly' }[m[1]];
      if (m[1] === 'בוקר') part = 'morning';
      if (m[1] === 'ערב') part = 'evening';
      if (m[1] === 'לילה') part = 'night';
    }) ||
    cut(rx(B + 'פעם\\s+ב(יום|שבוע|חודש|שנה)' + E), function (m) {
      rec = { 'יום': 'daily', 'שבוע': 'weekly', 'חודש': 'monthly', 'שנה': 'yearly' }[m[1]];
    }) ||
    cut(rx(B + '(יומי|שבועי|חודשי)' + E), function (m) { rec = { 'יומי': 'daily', 'שבועי': 'weekly', 'חודשי': 'monthly' }[m[1]]; });
    if (rec) out.recurrence = rec;

    // --- relative: בעוד X
    var UNIT = '(דקה|דקות|דק\'|דק׳|שעה|שעות|שעתיים|יום|ימים|יומיים|שבוע|שבועות|שבועיים|חודש|חודשים|חודשיים|שנה|שנים|שנתיים)';
    cut(rx(B + '(?:ב)?עוד\\s+(?:(\\d+|' + NUM_ALT + '|חצי|רבע)\\s+)?' + UNIT + E), function (m) {
      var n = m[1] == null ? 1 : (m[1] === 'חצי' ? 0.5 : m[1] === 'רבע' ? 0.25 : toNum(m[1]));
      if (n == null) return false;
      var u = m[2], ms;
      if (/^דק/.test(u)) ms = 60000;
      else if (u === 'שעתיים') { ms = 3600000; n = n * 2; }
      else if (/^שע/.test(u)) ms = 3600000;
      else if (u === 'יומיים') { ms = DAY; n = 2; }
      else if (/^(יום|ימים)$/.test(u)) ms = DAY;
      else if (u === 'שבועיים') { ms = 7 * DAY; n = 2; }
      else if (/^שבוע/.test(u)) ms = 7 * DAY;
      else if (u === 'חודשיים') { ms = 30 * DAY; n = 2; }
      else if (/^חודש/.test(u)) ms = 30 * DAY;
      else if (u === 'שנתיים') { ms = 365 * DAY; n = 2; }
      else ms = 365 * DAY;
      relMs = n * ms;
      if (ms >= DAY) { day = startOfDay(new Date(now.getTime() + relMs)); dayExplicit = true; relMs = null; }
    });

    // --- explicit numeric dates: 25/10, 25.10.26, 25-10-2026
    cut(rx(B + '(?:(?:ב|ה|עד(?:\\s+ה)?|לפני\\s+ה?)\\s?-?\\s?)?(\\d{1,2})[./](\\d{1,2})(?:[./](\\d{2,4}))?' + E), function (m) {
      var d = +m[1], mo = +m[2] - 1, y = m[3] ? +m[3] : null;
      if (d < 1 || d > 31 || mo < 0 || mo > 11) return false;
      if (y != null && y < 100) y += 2000;
      var dt = new Date(y || now.getFullYear(), mo, d);
      if (y == null && dt < startOfDay(now)) dt = new Date(now.getFullYear() + 1, mo, d);
      day = dt; dayExplicit = true;
    });
    // --- "ב-3 לנובמבר", "3 בנובמבר", "ה-15 לחודש"
    if (!day) cut(rx(B + '(?:ב|ה)?-?\\s?(\\d{1,2})\\s+(?:ל|ב)?(' + MONTH_ALT + ')(?:\\s+(\\d{4}))?' + E), function (m) {
      var d = +m[1], mo = MONTHS[m[2]], y = m[3] ? +m[3] : null;
      var dt = new Date(y || now.getFullYear(), mo, d);
      if (!y && dt < startOfDay(now)) dt = new Date(now.getFullYear() + 1, mo, d);
      day = dt; dayExplicit = true;
    });
    if (!day) cut(rx(B + '(?:ב|ה)?-?\\s?(\\d{1,2})\\s+לחודש(?:\\s+הבא)?' + E), function (m) {
      var d = +m[1]; if (d < 1 || d > 31) return false;
      var next = /הבא/.test(m[0]);
      var dt = new Date(now.getFullYear(), now.getMonth() + (next ? 1 : 0), d);
      if (dt < startOfDay(now)) dt = new Date(now.getFullYear(), now.getMonth() + 1, d);
      day = dt; dayExplicit = true;
    });

    // --- named days
    if (!day) {
      cut(rx(B + '(?:(?:ו|עד\\s+|לפני\\s+)?(?:ה)?)(מחרתיים|מחר|היום|הערב|הלילה|הבוקר|הצהריים)' + E), function (m) {
        var w = m[1];
        if (w === 'מחר') day = addDays(startOfDay(now), 1);
        else if (w === 'מחרתיים') day = addDays(startOfDay(now), 2);
        else day = startOfDay(now);
        if (w === 'הערב') part = 'evening';
        if (w === 'הלילה') part = 'night';
        if (w === 'הבוקר') part = 'morning';
        if (w === 'הצהריים') part = 'noon';
        dayExplicit = true;
      });
    }
    if (!day) cut(rx(B + '(?:ב|ו?ב)?מוצ(?:אי|"|״|\')?\\s?ש(?:בת)?' + E), function () {
      var sat = nextWeekday(now, 6, true);
      day = sat; dayExplicit = true;
      if (hour == null) { var e = afterShabbat(new Date(sat.getTime() + 15 * 3600000)); hour = e.getHours(); minute = e.getMinutes(); }
    });
    if (!day) cut(rx(B + '(?:ב)?ערב\\s+שבת' + E), function () { day = nextWeekday(now, 5, true); dayExplicit = true; if (hour == null) { hour = 11; } });
    if (!day) cut(rx(B + '(?:ב)?(?:סוף\\s+השבוע|סופ"ש|סופ״ש|סופש)' + E), function () { day = nextWeekday(now, 5, true); dayExplicit = true; });
    if (!day) cut(rx(B + '(?:ב|עד\\s+|לפני\\s+)?(?:(?:יום\\s+)|(?=[' + HE + ']))(?:ה)?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|א\'|ב\'|ג\'|ד\'|ה\'|ו\'|א׳|ב׳|ג׳|ד׳|ה׳|ו׳)(?:\\s+(הבא|הקרוב|הזה|בשבוע\\s+הבא))?' + E), function (m) {
      var t = m[0].trim();
      var hasB = /^(?:ב|ביום|יום|עד|לפני)/.test(t);
      if (!hasB) return false;
      var name = m[1], wd = -1;
      for (var i = 0; i < WEEKDAYS.length; i++) if (WEEKDAYS[i].indexOf(name) >= 0) wd = i;
      if (wd < 0) return false;
      // "בשבע" (7) must not be read as Saturday etc.; guard numbers words: only exact weekday names reach here
      day = nextWeekday(now, wd, false);
      if (m[2] && /בשבוע/.test(m[2])) { var nextSun = nextWeekday(now, 0, false); day = addDays(nextSun, wd); }
      dayExplicit = true;
    });
    if (!day) cut(rx(B + '(?:ב)?שבוע\\s+הבא' + E), function () { day = nextWeekday(now, 0, false); dayExplicit = true; out.notes.push('week'); });
    if (!day) cut(rx(B + '(?:ב)?(?:סוף\\s+(?:ה)?חודש|סוף\\s+חודש)' + E), function () {
      day = new Date(now.getFullYear(), now.getMonth() + 1, 0); dayExplicit = true; monthEnd = true;
      if (day < startOfDay(now)) day = new Date(now.getFullYear(), now.getMonth() + 2, 0);
    });
    if (!day) cut(rx(B + '(?:ב)?(?:(?:תחילת|ראש)\\s+(?:ה)?)?חודש\\s+הבא' + E), function () { day = new Date(now.getFullYear(), now.getMonth() + 1, 1); dayExplicit = true; });

    // --- times
    var PART = '(בבוקר|בצהריים|בצהרים|אחה"צ|אחה״צ|אחרי\\s+הצהריים|אחר\\s+הצהריים|בערב|בלילה|לפנות\\s+בוקר)';
    function partOf(w) {
      if (!w) return null;
      if (/בוקר/.test(w) && !/לפנות/.test(w)) return 'morning';
      if (/לפנות/.test(w)) return 'dawn';
      if (/אחה|אחרי|אחר/.test(w)) return 'afternoon';
      if (/צהר/.test(w)) return 'noon';
      if (/ערב/.test(w)) return 'evening';
      if (/לילה/.test(w)) return 'night';
      return null;
    }
    var FRAC = '(?:\\s+(וחצי|ורבע|פחות\\s+רבע))?';
    // ב-10:30 / בשעה 10 / ב10 / 10:30
    cut(rx(B + '(?:ב?(?:שעה\\s*)?-?\\s?|עד\\s+(?:ה?שעה\\s*)?-?)(\\d{1,2})(?::(\\d{2}))?' + FRAC + '(?:\\s+' + PART + ')?' + E), function (m) {
      var t = m[0].trim();
      if (!m[2] && !/^(ב|עד)/.test(t)) return false;      // a bare number is not a time
      var h = +m[1], mi = m[2] ? +m[2] : 0;
      if (h > 23 || mi > 59) return false;
      if (m[3] === 'וחצי') mi = 30; else if (m[3] === 'ורבע') mi = 15; else if (m[3] && /פחות/.test(m[3])) { h = h - 1; mi = 45; }
      hour = h; minute = mi; part = partOf(m[4]) || part;
    }) ||
    cut(rx(B + 'ב(?:שעה\\s+)?(' + HOUR_ALT + ')' + FRAC + '(?:\\s+' + PART + ')?' + E), function (m) {
      var h = toNum(m[1]); if (h == null || h > 12) return false;
      // "בשבע" without part-of-day is ambiguous with nothing else; accept.
      var mi = 0;
      if (m[2] === 'וחצי') mi = 30; else if (m[2] === 'ורבע') mi = 15; else if (m[2] && /פחות/.test(m[2])) { h = h - 1; mi = 45; }
      hour = h; minute = mi; part = partOf(m[3]) || part;
    }) ||
    cut(rx(B + '(\\d{1,2}):(\\d{2})' + E), function (m) {
      var h = +m[1], mi = +m[2]; if (h > 23 || mi > 59) return false; hour = h; minute = mi;
    });
    if (hour == null || !part) cut(rx(B + PART + E), function (m) { part = partOf(m[1]) || part; });
    // stand-alone "בצהריים"/"בבוקר" etc. already handled above.

    // --- resolve hour with part of day
    if (hour != null && part) {
      if ((part === 'afternoon' || part === 'evening') && hour < 12) hour += 12;
      else if (part === 'noon' && hour < 6) hour += 12;
      else if (part === 'night' && hour >= 6 && hour < 12) hour += 12;
      else if (part === 'morning' && hour === 12) hour = 0;
    } else if (hour == null && part) {
      hour = { morning: 9, noon: 13, afternoon: 16, evening: 19, night: 22, dawn: 5 }[part];
      minute = 0;
    } else if (hour != null && !part) {
      if (hour >= 1 && hour <= 6) hour += 12;  // nobody means 3am
    }

    // --- build the date
    var date = null, hasTime = false;
    if (relMs != null) {
      date = new Date(now.getTime() + relMs); date.setSeconds(0, 0); hasTime = true;
    } else if (day || (hour != null && !(out.recurrence && out.recurDay != null))) {
      var base = day ? new Date(day) : startOfDay(now);
      if (hour != null) {
        base.setHours(hour, minute, 0, 0); hasTime = true;
        if (day && sameDay(day, now) && base <= now && !part && hour >= 7 && hour <= 11 && hour + 12 > now.getHours()) base.setHours(hour + 12);
        if (!day && base <= now) {
          if (hour >= 7 && hour <= 9 && !part && hour + 12 > now.getHours()) base.setHours(hour + 12);
          else base = addDays(base, 1);
        }
      }
      date = base;
    }
    if (out.recurrence && !date) {
      var first = out.recurDay != null ? nextWeekday(now, out.recurDay, true) : startOfDay(now);
      if (hour != null) { first.setHours(hour, minute, 0, 0); hasTime = true; }
      else if (out.recurDay == null) { first.setHours(startHour, 0, 0, 0); hasTime = false; }
      if ((hasTime && first <= now) || (!hasTime && first < startOfDay(now))) {
        first = out.recurrence === 'weekly' ? addDays(first, 7) : out.recurrence === 'monthly' ? new Date(first.getFullYear(), first.getMonth() + 1, first.getDate(), first.getHours(), first.getMinutes()) : addDays(first, 1);
      }
      date = first;
    }
    if (out.recurrence === 'weekly' && out.recurDay == null && date) out.recurDay = date.getDay();
    out.date = date ? date.getTime() : null;
    out.hasTime = hasTime;

    // --- type
    var t = s.replace(/\s+/g, ' ').trim();
    var idea = /^(?:💡\s*)?רעיון(?:ות)?(?=$|[\s:,\-–])/.test(t) || /^💡/.test(t) || rx(B + 'רעיון\\s+(?:ל|של|חדש)').test(t);
    if (idea) {
      out.type = 'idea';
      t = t.replace(/^💡\s*/, '').replace(/^רעיון(?:ות)?\s*[:\-–]\s*/, '').replace(/^רעיון\s+(?=חדש)/, '');
    } else if (out.date != null) out.type = 'reminder';
    else out.type = 'task';
    if (forceReminder && out.date == null && !idea) out.type = 'task';

    // --- category (tags first, then keywords)
    if (!out.category) {
      var words = t.replace(/[^\u0590-\u05FFA-Za-z0-9"״'׳\s]/g, ' ').split(/\s+/).filter(Boolean);
      var counts = {};
      if (/בית\s+כנסת/.test(t)) counts.torah = 2;
      if (/יום\s+הולדת|בר\s+מצו/.test(t)) counts.family = (counts.family || 0) + 2;
      if (/הצעת\s+מחיר/.test(t)) counts.work = (counts.work || 0) + 2;
      if (/(?:ה)?דוד\s+(?:ה)?(?:שמש|חשמל|מים)|(?:לכבות|להדליק|לתקן)\s+(?:את\s+)?הדוד/.test(t)) counts.home = (counts.home || 0) + 3;
      if (/חשבון\s+(?:ה)?(?:מים|גז|טלפון|חשמל)/.test(t)) counts.money = (counts.money || 0) + 2;
      for (var i = 0; i < words.length; i++) { var c = catOfWord(words[i]); if (c) counts[c] = (counts[c] || 0) + (i === 0 ? 1.5 : 1); }
      var best = null, bv = 0;
      Object.keys(counts).forEach(function (k) { if (counts[k] > bv) { bv = counts[k]; best = k; } });
      out.category = best;
    }

    // --- shopping checklist: "לקנות חלב, לחם וביצים" / "קניות: ..."
    var shop = t.match(/^(?:(?:צריך|צריכה|חייב|חייבת)\s+)?(לקנות|לקנות\s+ב(?:סופר|מכולת)|קניות|רשימת\s+קניות|לסופר|מהסופר)\s*[:\-–]?\s*(.+)$/);
    if (shop) {
      var rest = shop[2];
      var parts = rest.split(/\s*[,،;\n]\s*|\s+\+\s+/).filter(Boolean);
      if (parts.length > 1) {
        var lastP = parts.pop();
        var lp = lastP.split(/\s+ו(?=[\u0590-\u05FF])/);
        parts = parts.concat(lp);
      } else {
        var words2 = rest.split(/\s+/);
        if (words2.length <= 5 && /\sו[\u0590-\u05FF]/.test(rest)) parts = rest.split(/\s+ו(?=[\u0590-\u05FF])/);
      }
      parts = parts.map(function (p) { return p.replace(/^ו(?=[\u0590-\u05FF]{2})/, '').replace(/[.!]+$/, '').trim(); }).filter(Boolean);
      if (parts.length > 1) {
        out.checklist = parts.map(function (p) { return { t: p, done: false }; });
        out.category = 'shopping';
        t = 'לקנות: ' + parts.join(', ');
      } else if (!out.category) out.category = 'shopping';
    }

    // --- tidy title
    t = t.replace(/\s+([,.!?:])/g, '$1').replace(/^[\s,.:\-–!]+|[\s,:\-–]+$/g, '').replace(/\s{2,}/g, ' ');
    t = t.replace(/^(?:ש|ל)?(?=\s)/, '').trim();
    if (!t) t = out.type === 'idea' ? 'רעיון חדש' : raw.trim();
    out.title = t;
    out.category = out.category || 'general';
    return out;
  }

  // ---------- formatting ----------
  var WD_LONG = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtDay(ts, now) {
    now = now || new Date();
    var d = new Date(ts), today = startOfDay(now), dd = startOfDay(d);
    var diff = Math.round((dd - today) / DAY);
    if (diff === 0) return 'היום';
    if (diff === 1) return 'מחר';
    if (diff === 2) return 'מחרתיים';
    if (diff === -1) return 'אתמול';
    if (diff > 2 && diff < 7) return 'יום ' + WD_LONG[d.getDay()];
    return d.getDate() + '/' + (d.getMonth() + 1) + (d.getFullYear() !== now.getFullYear() ? '/' + String(d.getFullYear()).slice(2) : '');
  }
  function fmtWhen(ts, hasTime, now) {
    if (ts == null) return '';
    var d = new Date(ts);
    return fmtDay(ts, now) + (hasTime ? ' ' + fmtTime(d) : '');
  }
  var REC_LABEL = { daily: 'כל יום', weekly: 'כל שבוע', monthly: 'כל חודש', yearly: 'כל שנה' };
  function recLabel(item) {
    if (!item.recurrence) return '';
    if (item.recurrence === 'weekly' && item.recurDay != null) return 'כל יום ' + WD_LONG[item.recurDay];
    return REC_LABEL[item.recurrence];
  }
  function nextOccurrence(item) {
    if (!item.recurrence || item.date == null) return null;
    var d = new Date(item.date);
    if (item.recurrence === 'daily') d = addDays(d, 1);
    else if (item.recurrence === 'weekly') d = addDays(d, 7);
    else if (item.recurrence === 'monthly') d.setMonth(d.getMonth() + 1);
    else if (item.recurrence === 'yearly') d.setFullYear(d.getFullYear() + 1);
    return d.getTime();
  }

  var api = {
    parse: parse, CATEGORIES: CATEGORIES, fmtWhen: fmtWhen, fmtDay: fmtDay, fmtTime: fmtTime, recLabel: recLabel,
    nextOccurrence: nextOccurrence, isShabbat: isShabbat, afterShabbat: afterShabbat, shabbatWindow: shabbatWindow,
    sunset: sunset, startOfDay: startOfDay, addDays: addDays, nextWeekday: nextWeekday, sameDay: sameDay, WD_LONG: WD_LONG
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ZarokParser = api;
})(typeof self !== 'undefined' ? self : this);
