/* זרוק — app logic. Local-first; no network calls. */
(function () {
  'use strict';
  var Z = window.ZarokParser;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var DAY = 86400000, HOUR = 3600000;
  var LS_KEY = 'zarok.v1';
  var BIN_DAYS = 30;
  var CAT = Z.CATEGORIES;

  // ------------------------------------------------------------------ state
  var state = { items: [], settings: { name: '', theme: 'auto', startHour: 8, shabbat: true, onboarded: false, lastMorning: '', notifAsked: false, lastBackup: 0 } };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function now() { return new Date(); }
  function dayKey(d) { d = d || now(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

  // IndexedDB mirror — a second copy so nothing is lost if localStorage is cleared.
  var idb = null;
  function idbOpen() {
    return new Promise(function (res) {
      if (!('indexedDB' in window)) return res(null);
      try {
        var rq = indexedDB.open('zarok', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
        rq.onsuccess = function () { idb = rq.result; res(idb); };
        rq.onerror = function () { res(null); };
      } catch (e) { res(null); }
    });
  }
  function idbGet() {
    return new Promise(function (res) {
      if (!idb) return res(null);
      try { var r = idb.transaction('kv').objectStore('kv').get('state'); r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); }; } catch (e) { res(null); }
    });
  }
  var idbTimer = null;
  function idbPut(json) {
    clearTimeout(idbTimer);
    idbTimer = setTimeout(function () { try { if (idb) idb.transaction('kv', 'readwrite').objectStore('kv').put(json, 'state'); } catch (e) {} }, 250);
  }
  function save() {
    var json = JSON.stringify(state);
    try { localStorage.setItem(LS_KEY, json); } catch (e) { toast('האחסון במכשיר מלא – שומר בעותק הגיבוי הפנימי'); }
    idbPut(json);
    syncNative();
  }
  function load(json) {
    try {
      var d = JSON.parse(json);
      if (d && Array.isArray(d.items)) { state.items = d.items; Object.assign(state.settings, d.settings || {}); return true; }
    } catch (e) {}
    return false;
  }

  // ------------------------------------------------------------------ time logic
  function notifyAtOf(it) {
    if (it.date == null) return null;
    var d = new Date(it.date);
    if (!it.hasTime) d.setHours(state.settings.startHour, 0, 0, 0);
    return d.getTime();
  }
  function shabbatShift(ts) {
    if (ts == null || !state.settings.shabbat) return { at: ts, shifted: false };
    var d = new Date(ts);
    if (Z.isShabbat(d)) return { at: Z.afterShabbat(d).getTime(), shifted: true };
    return { at: ts, shifted: false };
  }
  function refreshTiming(it) {
    var at = notifyAtOf(it), sh = shabbatShift(at);
    it.notifyAt = sh.at; it.shabbatShifted = sh.shifted;
    return it;
  }
  function dueAt(it) { // the moment it becomes overdue
    if (it.date == null) return null;
    if (it.hasTime) return it.date;
    return Z.startOfDay(new Date(it.date)).getTime() + DAY - 1;
  }
  function isOverdue(it, n) { var d = dueAt(it); return d != null && d < (n || Date.now()); }
  function bucketOf(it) {
    var n = now();
    if (it.type === 'idea') return 'ideas';
    if (isOverdue(it, n.getTime())) return 'late';
    if (it.date == null) return it.priority === 'high' ? 'today' : 'someday';
    var t0 = Z.startOfDay(n).getTime();
    if (it.date < t0 + DAY) return 'today';
    if (it.date < t0 + 7 * DAY) return 'week';
    return 'later';
  }
  function score(it) {
    var n = Date.now(), s = 0;
    var pr = { high: 30, normal: 10, low: 0 }[it.priority] || 10;
    if (isOverdue(it, n)) s = 1000 + pr * 3 + Math.min(200, (n - dueAt(it)) / HOUR);
    else if (it.date != null) {
      var mins = (notifyAtOf(it) - n) / 60000;
      if (mins <= 180) s = 800 - mins + pr;
      else if (Z.sameDay(new Date(it.date), new Date(n))) s = 500 + pr * 2 - mins / 60;
      else s = 200 + pr - mins / 1440;
    } else s = it.priority === 'high' ? 600 : it.priority === 'low' ? 20 : 120 + Math.min(60, (n - it.created) / DAY * 2);
    return s;
  }
  function openItems() { return state.items.filter(function (i) { return i.status === 'open'; }); }

  // ------------------------------------------------------------------ Hebrew dates
  var HEB_MONTH = { Tishri: 'תשרי', Heshvan: 'חשון', Kislev: 'כסלו', Tevet: 'טבת', Shevat: 'שבט', 'Adar I': 'אדר א׳', 'Adar II': 'אדר ב׳', Adar: 'אדר', Nisan: 'ניסן', Iyar: 'אייר', Sivan: 'סיון', Tamuz: 'תמוז', Av: 'אב', Elul: 'אלול' };
  function gematria(n) {
    var ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'], tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'], hund = ['', 'ק', 'ר', 'ש', 'ת'];
    var s = ''; n = n % 1000;
    while (n >= 400) { s += 'ת'; n -= 400; }
    if (n >= 100) { s += hund[Math.floor(n / 100)]; n %= 100; }
    if (n === 15) s += 'טו'; else if (n === 16) s += 'טז'; else { s += tens[Math.floor(n / 10)] + ones[n % 10]; }
    if (s.length === 1) return s + '׳';
    return s.slice(0, -1) + '״' + s.slice(-1);
  }
  function hebrewDate(d) {
    try {
      var parts = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(d);
      var o = {}; parts.forEach(function (p) { o[p.type] = p.value; });
      var m = HEB_MONTH[o.month] || o.month;
      return gematria(+o.day) + ' ' + m + ' ' + gematria(+o.year);
    } catch (e) { return ''; }
  }
  function gregDate(d) {
    try { return new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }).format(d); } catch (e) { return d.toLocaleDateString(); }
  }
  function greeting() {
    var h = now().getHours();
    if (h >= 4 && h < 12) return 'בוקר טוב';
    if (h >= 12 && h < 17) return 'צהריים טובים';
    if (h >= 17 && h < 21) return 'ערב טוב';
    return 'לילה טוב';
  }
  function whenText(it) {
    if (it.date == null) return '';
    var n = now(), s = Z.fmtWhen(it.date, it.hasTime, n);
    if (it.hasTime && !isOverdue(it)) {
      var mins = Math.round((it.date - n.getTime()) / 60000);
      if (mins >= 0 && mins < 60) s = mins <= 1 ? 'עכשיו' : 'בעוד ' + mins + ' דק׳';
    }
    return s;
  }
  function lateText(it) {
    var mins = Math.round((Date.now() - dueAt(it)) / 60000);
    if (!it.hasTime) return 'מ' + Z.fmtDay(it.date);
    if (mins < 60) return 'לפני ' + Math.max(1, mins) + ' דק׳';
    if (mins < 60 * 24) { var h = Math.round(mins / 60); return h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : 'לפני ' + h + ' שעות'; }
    var dd = Math.round(mins / 1440); return dd === 1 ? 'מאתמול' : 'לפני ' + dd + ' ימים';
  }
  var PRIO = { high: { label: 'חשוב', icon: '🔥' }, normal: { label: 'רגיל', icon: '•' }, low: { label: 'מתישהו', icon: '🌙' } };
  var TYPE = { task: { label: 'משימה', icon: '✅' }, reminder: { label: 'תזכורת', icon: '⏰' }, idea: { label: 'רעיון', icon: '💡' } };

  // ------------------------------------------------------------------ actions
  var undoSnap = null;
  function snapshot() { return JSON.stringify(state.items); }
  function withUndo(msg, fn, opts) {
    var snap = snapshot();
    fn();
    save(); render();
    toast(msg, { action: 'ביטול', onAction: function () { state.items = JSON.parse(snap); save(); render(); toast('בוטל ↩'); } , ms: (opts && opts.ms) || 6000 });
  }
  function getItem(id) { for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i]; return null; }

  function addFromDraft(d) {
    var it = {
      id: uid(), raw: d.raw, title: d.title, type: d.type, priority: d.priority, category: d.category || 'general',
      tags: d.tags || [], checklist: (d.checklist || []).map(function (c) { return { t: c.t, done: false }; }),
      date: d.date, hasTime: !!d.hasTime, recurrence: d.recurrence || null, recurDay: d.recurDay == null ? null : d.recurDay,
      status: 'open', created: Date.now(), updated: Date.now(), postponeCount: 0, notified: false
    };
    if (it.type !== 'idea') it.type = it.date != null ? 'reminder' : 'task';
    refreshTiming(it);
    state.items.push(it);
    return it;
  }
  function complete(id) {
    var it = getItem(id); if (!it) return;
    withUndo(it.recurrence ? 'בוצע ✓ · נקבע לפעם הבאה' : 'בוצע ✓ כל הכבוד', function () {
      if (it.recurrence && it.date != null) {
        var copy = JSON.parse(JSON.stringify(it));
        copy.id = uid(); copy.status = 'done'; copy.doneAt = Date.now(); copy.recurrence = null; copy.fromRecurring = it.id;
        state.items.push(copy);
        var next = Z.nextOccurrence(it);
        while (next != null && next < Date.now() - DAY) { it.date = next; next = Z.nextOccurrence(it); }
        it.date = next; it.notified = false; it.postponeCount = 0;
        it.checklist.forEach(function (c) { c.done = false; });
        refreshTiming(it);
      } else { it.status = 'done'; it.doneAt = Date.now(); }
      it.updated = Date.now();
    });
    celebrate();
  }
  function reopen(id) { var it = getItem(id); if (!it) return; it.status = 'open'; delete it.doneAt; delete it.deletedAt; it.updated = Date.now(); refreshTiming(it); save(); render(); }
  function removeItem(id, quiet) {
    var it = getItem(id); if (!it) return;
    withUndo('הועבר לסל המחזור 🗑️', function () { it.status = 'deleted'; it.deletedAt = Date.now(); it.updated = Date.now(); });
  }
  function postponeTo(id, ts, hasTime, label) {
    var it = getItem(id); if (!it) return;
    var snap = snapshot();
    it.date = ts; it.hasTime = hasTime; it.notified = false; it.updated = Date.now();
    it.postponeCount = (it.postponeCount || 0) + 1;
    if (it.type === 'task') it.type = 'reminder';
    refreshTiming(it);
    save(); render();
    var msg = 'נדחה ל' + label + (it.shabbatShifted ? ' · 🕯️ ההתראה תגיע במוצ״ש' : '');
    toast(msg, { action: 'ביטול', onAction: function () { state.items = JSON.parse(snap); save(); render(); toast('בוטל ↩'); } });
    if (it.postponeCount >= 3) setTimeout(function () { stuckSheet(it.id); }, 450);
  }

  // ------------------------------------------------------------------ render
  var expanded = {};
  function render() {
    var n = now();
    $('#greet').textContent = greeting() + (state.settings.name ? ', ' + state.settings.name : '') + ' ' + (n.getHours() >= 4 && n.getHours() < 12 ? '☀️' : n.getHours() >= 21 || n.getHours() < 4 ? '🌙' : '👋');
    var hd = hebrewDate(n);
    $('#today-line').textContent = gregDate(n) + (hd ? ' · ' + hd : '');

    var open = openItems();
    var buckets = { late: [], today: [], week: [], later: [], someday: [], ideas: [] };
    open.forEach(function (it) { buckets[bucketOf(it)].push(it); });
    var byDate = function (a, b) { return (a.date || 0) - (b.date || 0) || score(b) - score(a); };
    buckets.late.sort(function (a, b) { return score(b) - score(a); });
    buckets.today.sort(function (a, b) { if ((a.date == null) !== (b.date == null)) return a.date == null ? 1 : -1; return byDate(a, b); });
    buckets.week.sort(byDate); buckets.later.sort(byDate);
    buckets.someday.sort(function (a, b) { return score(b) - score(a); });
    buckets.ideas.sort(function (a, b) { return b.created - a.created; });

    // hero
    var actionable = open.filter(function (i) { return i.type !== 'idea'; });
    var heroWrap = $('#hero-wrap'), sections = $('#sections');
    var hero = null;
    if (actionable.length) hero = actionable.slice().sort(function (a, b) { return score(b) - score(a); })[0];
    if (!open.length && !state.items.length) {
      heroWrap.innerHTML = '';
      sections.innerHTML = emptyHTML();
      $$('.try button', sections).forEach(function (b) { b.addEventListener('click', function () { setInput(b.dataset.text); }); });
      return;
    }
    if (hero) {
      var late = isOverdue(hero);
      var meta = [];
      if (hero.date != null) meta.push(late ? '⏰ באיחור · ' + lateText(hero) : '📅 ' + whenText(hero));
      if (hero.priority === 'high') meta.push('🔥 חשוב');
      meta.push(CAT[hero.category].icon + ' ' + CAT[hero.category].label);
      if (hero.checklist.length) meta.push('☑ ' + hero.checklist.filter(function (c) { return c.done; }).length + '/' + hero.checklist.length);
      heroWrap.innerHTML = '<div class="hero' + (late ? ' late' : '') + '" data-id="' + hero.id + '">' +
        '<div class="kicker"><span class="dot"></span>' + (late ? 'מה עכשיו · זה מחכה לך' : 'מה עכשיו') + '</div>' +
        '<h2>' + esc(hero.title) + '</h2><div class="meta">' + meta.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div>' +
        '<div class="actions"><button class="primary" data-act="done">✓ בוצע</button><button data-act="snooze">⏰ אחר כך</button></div></div>';
      $('[data-act=done]', heroWrap).addEventListener('click', function () { complete(hero.id); });
      $('[data-act=snooze]', heroWrap).addEventListener('click', function () { snoozeSheet(hero.id); });
      $('.hero h2', heroWrap).addEventListener('click', function () { itemSheet(hero.id); });
    } else {
      heroWrap.innerHTML = '<div class="hero calm"><div class="kicker"><span class="dot"></span>מה עכשיו</div><h2>הכול נקי, אפשר לנשום ✨</h2><div class="meta"><span>אין משימות פתוחות. משהו חדש בראש? זרוק אותו למטה.</span></div></div>';
    }

    if (hero) Object.keys(buckets).forEach(function (k) { buckets[k] = buckets[k].filter(function (i) { return i.id !== hero.id; }); });
    var html = '';
    function sec(key, title, list, opts) {
      opts = opts || {};
      if (!list.length && !opts.always) return;
      var limit = opts.limit && !expanded[key] ? opts.limit : 1e9;
      html += '<section class="sec ' + key + '" data-sec="' + key + '"><h2 class="sec-h">' + title + ' <span class="count">' + list.length + '</span>' +
        (list.length > limit ? '<button class="more" data-more="' + key + '">הצג הכול</button>' : (opts.limit && expanded[key] && list.length > opts.limit ? '<button class="more" data-more="' + key + '">פחות</button>' : '')) + '</h2>';
      if (!list.length) html += '<div class="empty mini-empty"><p>' + opts.empty + '</p></div>';
      html += '<div class="list">' + list.slice(0, limit).map(itemHTML).join('') + '</div></section>';
    }
    sec('late', 'באיחור', buckets.late);
    sec('today', 'היום', buckets.today, { always: !hero && !buckets.late.length, empty: 'היום פנוי. נהנים מהשקט 🌿' });
    sec('week', 'השבוע', buckets.week, { limit: 5 });
    sec('later', 'בהמשך', buckets.later, { limit: 3 });
    sec('someday', 'מתישהו', buckets.someday, { limit: 4 });
    // ideas drawer card
    var ideas = buckets.ideas;
    html += '<section class="sec ideas"><h2 class="sec-h">רעיונות <span class="count">' + ideas.length + '</span></h2>' +
      '<button class="idea-card" id="open-ideas"><span class="big">💡</span><span><b>מגירת הרעיונות</b><small>' +
      (ideas.length ? esc(ideas[0].title) : 'כל מה שמתחיל ב״רעיון…״ נשמר כאן') + '</small></span>' +
      '<svg class="chev" viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button></section>';
    sections.innerHTML = html;
    $('#open-ideas').addEventListener('click', ideasSheet);
    $$('[data-more]', sections).forEach(function (b) { b.addEventListener('click', function () { expanded[b.dataset.more] = !expanded[b.dataset.more]; render(); }); });
    bindItems(sections);
  }

  function emptyHTML() {
    return '<div class="empty"><div class="art">🪁</div><h3>הראש ריק? מעולה.</h3><p>כל מה שעולה לך – זרוק למטה במשפט אחד. אני אסדר לפי תאריך וחשיבות.</p>' +
      '<div class="try"><button data-text="להתקשר לרופא מחר ב-10">להתקשר לרופא מחר ב-10</button><button data-text="דחוף! לשלם חשמל">דחוף! לשלם חשמל</button>' +
      '<button data-text="לקנות חלב, לחם וביצים">לקנות חלב, לחם וביצים</button><button data-text="רעיון: לפתוח ערוץ שיעורים קצרים">רעיון: לפתוח ערוץ שיעורים קצרים</button></div></div>';
  }

  function itemHTML(it) {
    var sub = [];
    var late = isOverdue(it);
    if (it.date != null) sub.push(late ? '<span class="late">⏰ ' + esc(lateText(it)) + '</span>' : '<span>📅 ' + esc(whenText(it)) + '</span>');
    if (it.recurrence) sub.push('<span>🔁 ' + esc(Z.recLabel(it)) + '</span>');
    if (it.priority === 'high') sub.push('<span class="hot">🔥 חשוב</span>');
    if (it.priority === 'low') sub.push('<span>🌙 מתישהו</span>');
    if (it.shabbatShifted && !late) sub.push('<span class="shab">🕯️ התראה במוצ״ש</span>');
    if (it.checklist.length) sub.push('<span>☑ ' + it.checklist.filter(function (c) { return c.done; }).length + '/' + it.checklist.length + '</span>');
    if (it.postponeCount >= 2) sub.push('<span>↻ נדחה ' + it.postponeCount + ' פעמים</span>');
    var cl = '';
    if (it.checklist.length && (expanded['i' + it.id] || it.checklist.length <= 6)) {
      cl = '<ul class="checklist">' + it.checklist.map(function (c, k) {
        return '<li data-ci="' + k + '" class="' + (c.done ? 'on' : '') + '"><span class="cb"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span>' + esc(c.t) + '</span></li>';
      }).join('') + '</ul>';
    }
    return '<div class="item-wrap" data-id="' + it.id + '"><div class="item-bg"><span class="r snooze-lbl">⏰ דחה</span><span class="l done-lbl">✓ בוצע</span></div>' +
      '<div class="item prio-' + it.priority + '"><button class="check" aria-label="סמן כבוצע"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>' +
      '<div class="body"><div class="title">' + esc(it.title) + '</div>' + (sub.length ? '<div class="sub">' + sub.join('') + '</div>' : '') + cl + '</div>' +
      '<span class="cat" title="' + esc(CAT[it.category].label) + '">' + CAT[it.category].icon + '</span></div></div>';
  }

  // ------------------------------------------------------------------ gestures
  function bindItems(root) {
    $$('.item-wrap', root).forEach(function (wrap) {
      var id = wrap.dataset.id, card = $('.item', wrap);
      $('.check', wrap).addEventListener('click', function (e) { e.stopPropagation(); card.classList.add('is-done'); setTimeout(function () { complete(id); }, 260); });
      $$('.checklist li', wrap).forEach(function (li) {
        li.addEventListener('click', function (e) {
          e.stopPropagation();
          var it = getItem(id); var c = it.checklist[+li.dataset.ci]; c.done = !c.done; it.updated = Date.now();
          li.classList.toggle('on', c.done); save();
          if (it.checklist.every(function (x) { return x.done; })) setTimeout(function () { toast('כל הפריטים סומנו 🎉', { action: 'לסגור את המשימה', onAction: function () { complete(id); } }); }, 200);
          setTimeout(render, 900);
        });
      });
      attachSwipe(wrap, card, id);
    });
  }
  function attachSwipe(wrap, card, id) {
    var sx = 0, sy = 0, dx = 0, drag = false, down = false, lp = null, longFired = false, pid = null;
    card.addEventListener('pointerdown', function (e) {
      if (e.button > 0 || e.target.closest('.check') || e.target.closest('.checklist li')) return;
      down = true; drag = false; longFired = false; sx = e.clientX; sy = e.clientY; dx = 0; pid = e.pointerId;
      lp = setTimeout(function () { longFired = true; down = false; if (navigator.vibrate) navigator.vibrate(18); editSheet(id); }, 520);
    });
    card.addEventListener('pointermove', function (e) {
      if (!down || e.pointerId !== pid) return;
      var mx = e.clientX - sx, my = e.clientY - sy;
      if (!drag) {
        if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { down = false; clearTimeout(lp); return; }
        if (Math.abs(mx) > 10) { drag = true; clearTimeout(lp); try { card.setPointerCapture(pid); } catch (er) {} card.classList.add('dragging'); }
      }
      if (drag) {
        dx = mx; e.preventDefault();
        var eased = dx > 0 ? Math.min(dx, 40 + dx * 0.9) : Math.max(dx, -40 + dx * 0.9);
        card.style.transform = 'translateX(' + eased + 'px)';
        wrap.classList.toggle('sw-done', dx > 0); wrap.classList.toggle('sw-snooze', dx < 0);
      }
    });
    function end(e) {
      clearTimeout(lp);
      if (!down && !drag) return;
      var w = card.offsetWidth;
      card.classList.remove('dragging');
      if (drag) {
        if (dx > w * 0.3) { card.style.transform = ''; card.classList.add('is-done'); if (navigator.vibrate) navigator.vibrate(12); setTimeout(function () { complete(id); }, 230); }
        else if (dx < -w * 0.3) { card.style.transform = ''; wrap.classList.remove('sw-done'); setTimeout(function () { wrap.classList.remove('sw-snooze'); }, 250); snoozeSheet(id); }
        else { card.style.transform = ''; setTimeout(function () { wrap.classList.remove('sw-done', 'sw-snooze'); }, 250); }
      } else if (!longFired && e && e.type === 'pointerup') itemSheet(id);
      down = false; drag = false;
    }
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', function () { clearTimeout(lp); card.style.transform = ''; card.classList.remove('dragging'); wrap.classList.remove('sw-done', 'sw-snooze'); down = false; drag = false; });
    card.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    card.addEventListener('keydown', function (e) { if (e.key === 'Enter') itemSheet(id); });
    card.tabIndex = 0;
  }
  function celebrate() {
    var host = document.body, cx = window.innerWidth / 2, cy = window.innerHeight * 0.45;
    ['✨', '🎉', '✓', '⭐', '✨', '🎊'].forEach(function (ch) {
      var s = document.createElement('span'); s.className = 'confetti'; s.textContent = ch;
      s.style.left = cx + 'px'; s.style.top = cy + 'px';
      s.style.setProperty('--dx', (Math.random() * 240 - 120) + 'px'); s.style.setProperty('--dy', (-60 - Math.random() * 160) + 'px'); s.style.setProperty('--rot', (Math.random() * 360) + 'deg');
      host.appendChild(s); setTimeout(function () { s.remove(); }, 950);
    });
  }

  // ------------------------------------------------------------------ toast
  function toast(msg, opts) {
    opts = opts || {};
    var box = $('#toasts');
    while (box.children.length > 0) box.firstChild.remove();
    var t = document.createElement('div'); t.className = 'toast';
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (opts.action ? '<button>' + esc(opts.action) + '</button>' : '');
    box.appendChild(t);
    var gone = false;
    function close() { if (gone) return; gone = true; t.classList.add('out'); setTimeout(function () { t.remove(); }, 260); }
    if (opts.action) $('button', t).addEventListener('click', function () { close(); opts.onAction && opts.onAction(); });
    setTimeout(close, opts.ms || 3200);
  }

  // ------------------------------------------------------------------ sheets
  var sheetOnClose = null;
  function openSheet(html, onMount, onClose) {
    var sh = $('#sheet'), bd = $('#sheet-backdrop');
    $('#sheet-body').innerHTML = html;
    sh.classList.remove('closing'); sh.hidden = false; bd.hidden = false; sh.scrollTop = 0; document.body.classList.add('sheet-open');
    sheetOnClose = onClose || null;
    if (onMount) onMount($('#sheet-body'));
    setTimeout(function () { var f = $('[autofocus]', sh); if (f) f.focus(); }, 60);
  }
  function closeSheet() {
    var sh = $('#sheet'), bd = $('#sheet-backdrop');
    if (sh.hidden) return;
    sh.classList.add('closing');
    setTimeout(function () { sh.hidden = true; bd.hidden = true; sh.classList.remove('closing'); document.body.classList.remove('sheet-open'); }, 200);
    var cb = sheetOnClose; sheetOnClose = null; if (cb) cb();
  }
  function on(root, sel, fn) { $$(sel, root).forEach(function (el) { el.addEventListener('click', function (e) { fn(el, e); }); }); }

  function presetTimes(it) {
    var n = now(), sh = state.settings.startHour, out = [];
    var keepT = function (d) { if (it && it.hasTime) { var o = new Date(it.date); d.setHours(o.getHours(), o.getMinutes(), 0, 0); return true; } d.setHours(sh, 0, 0, 0); return false; };
    out.push({ k: 'hour', e: '⏱️', b: 'עוד שעה', s: Z.fmtTime(new Date(n.getTime() + HOUR)), ts: Math.ceil((n.getTime() + HOUR) / 300000) * 300000, ht: true, label: 'עוד שעה' });
    if (n.getHours() < 19) { var ev = new Date(n); ev.setHours(20, 0, 0, 0); out.push({ k: 'eve', e: '🌆', b: 'הערב', s: '20:00', ts: ev.getTime(), ht: true, label: 'הערב' }); }
    else { var tm = Z.addDays(Z.startOfDay(n), 1); tm.setHours(sh, 0, 0, 0); out.push({ k: 'morn', e: '🌅', b: 'מחר בבוקר', s: Z.fmtTime(tm), ts: tm.getTime(), ht: true, label: 'מחר בבוקר' }); }
    var t = Z.addDays(Z.startOfDay(n), 1); var ht = keepT(t);
    out.push({ k: 'tom', e: '☀️', b: 'מחר', s: 'יום ' + Z.WD_LONG[t.getDay()] + (ht ? ' ' + Z.fmtTime(t) : ''), ts: t.getTime(), ht: ht, label: 'מחר' });
    var w = Z.nextWeekday(n, 0, false); var ht2 = keepT(w);
    out.push({ k: 'week', e: '📆', b: 'בשבוע הבא', s: 'יום ראשון ' + w.getDate() + '/' + (w.getMonth() + 1), ts: w.getTime(), ht: ht2, label: 'שבוע הבא' });
    return out;
  }
  function toLocalInput(ts) { var d = new Date(ts), p = function (x) { return (x < 10 ? '0' : '') + x; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); }

  function snoozeSheet(id) {
    var it = getItem(id); if (!it) return;
    var opts = presetTimes(it);
    openSheet('<h3>לדחות לאן? ⏰</h3><p class="lead">' + esc(it.title) + '</p><div class="opts">' +
      opts.map(function (o) { return '<button class="opt" data-k="' + o.k + '"><span class="e">' + o.e + '</span><b>' + o.b + '</b><small>' + esc(o.s) + '</small></button>'; }).join('') +
      '<button class="opt wide" data-k="pick"><span class="e">🗓️</span><b>לבחור זמן אחר…</b></button></div>' +
      '<div class="field" hidden id="pickwrap"><span>תאריך ושעה</span><input type="datetime-local" id="pick"><div class="row"><button class="btn primary" id="pickok">לדחות</button></div></div>',
      function (b) {
        on(b, '.opt', function (el) {
          if (el.dataset.k === 'pick') { $('#pickwrap', b).hidden = false; var p = $('#pick', b); p.value = toLocalInput(Date.now() + 2 * HOUR); p.focus(); return; }
          var o = opts.filter(function (x) { return x.k === el.dataset.k; })[0];
          closeSheet(); postponeTo(id, o.ts, o.ht, o.label);
        });
        $('#pickok', b).addEventListener('click', function () {
          var v = $('#pick', b).value; if (!v) return;
          var ts = new Date(v).getTime(); closeSheet(); postponeTo(id, ts, true, Z.fmtWhen(ts, true));
        });
      });
  }

  function stuckSheet(id) {
    var it = getItem(id); if (!it || it.status !== 'open') return;
    openSheet('<h3>מה עושים עם זה? 🤔</h3><p class="lead">״' + esc(it.title) + '״ נדחה כבר ' + it.postponeCount + ' פעמים. בלי לחץ – בוא נחליט ביחד.</p><div class="opts">' +
      '<button class="opt" data-k="now"><span class="e">⚡</span><b>לעשות עכשיו</b><small>שם את זה בראש הרשימה</small></button>' +
      '<button class="opt" data-k="split"><span class="e">🧩</span><b>לפרק לצעדים</b><small>צעד קטן ראשון</small></button>' +
      '<button class="opt" data-k="someday"><span class="e">🌙</span><b>להעביר למתישהו</b><small>בלי תאריך ובלי לחץ</small></button>' +
      '<button class="opt danger" data-k="del"><span class="e">🗑️</span><b>למחוק</b><small>נשמר 30 יום בסל</small></button></div>',
      function (b) {
        on(b, '.opt', function (el) {
          var k = el.dataset.k; closeSheet();
          if (k === 'now') { it.date = Date.now(); it.hasTime = true; it.priority = 'high'; it.postponeCount = 0; it.notified = true; refreshTiming(it); save(); render(); toast('יאללה, זה עכשיו בראש 💪'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
          else if (k === 'split') { setTimeout(function () { editSheet(id, true); }, 230); }
          else if (k === 'someday') { it.date = null; it.hasTime = false; it.priority = 'low'; it.postponeCount = 0; it.type = 'task'; refreshTiming(it); save(); render(); toast('הועבר למתישהו 🌙 – לא ייעלם'); }
          else if (k === 'del') removeItem(id);
        });
      });
  }

  function itemSheet(id) {
    var it = getItem(id); if (!it) return;
    var meta = [];
    meta.push(TYPE[it.type].icon + ' ' + TYPE[it.type].label);
    if (it.date != null) meta.push('📅 ' + Z.fmtWhen(it.date, it.hasTime));
    if (it.recurrence) meta.push('🔁 ' + Z.recLabel(it));
    if (it.priority !== 'normal') meta.push(PRIO[it.priority].icon + ' ' + PRIO[it.priority].label);
    meta.push(CAT[it.category].icon + ' ' + CAT[it.category].label);
    (it.tags || []).forEach(function (t) { meta.push('#' + t); });
    var shab = it.shabbatShifted ? '<p class="lead">🕯️ זמן ההתראה נופל בשבת – היא תגיע במוצאי שבת, ' + Z.fmtWhen(it.notifyAt, true) + '.</p>' : '';
    var isOpen = it.status === 'open';
    openSheet('<h3>' + esc(it.title) + '</h3><p class="lead">' + meta.map(esc).join(' · ') + '</p>' + shab +
      (it.raw && it.raw.trim() !== it.title ? '<p class="lead">נזרק כ: ״' + esc(it.raw) + '״</p>' : '') +
      '<div class="opts">' + (isOpen ?
        '<button class="opt" data-k="done"><span class="e">✅</span><b>בוצע</b><small>החלקה ימינה</small></button>' +
        '<button class="opt" data-k="snooze"><span class="e">⏰</span><b>לדחות</b><small>החלקה שמאלה</small></button>' : '<button class="opt" data-k="reopen"><span class="e">↩️</span><b>להחזיר לרשימה</b><small>פתוח שוב</small></button><span></span>') +
      '<button class="opt" data-k="edit"><span class="e">✏️</span><b>עריכה</b><small>לחיצה ארוכה</small></button>' +
      '<button class="opt danger" data-k="del"><span class="e">🗑️</span><b>מחיקה</b><small>לסל המחזור</small></button></div>',
      function (b) {
        on(b, '.opt', function (el) {
          var k = el.dataset.k; closeSheet();
          if (k === 'done') complete(id);
          else if (k === 'snooze') setTimeout(function () { snoozeSheet(id); }, 220);
          else if (k === 'edit') setTimeout(function () { editSheet(id); }, 220);
          else if (k === 'del') removeItem(id);
          else if (k === 'reopen') { reopen(id); toast('חזר לרשימה ↩'); }
        });
      });
  }

  function catOptions(sel) { return Object.keys(CAT).map(function (k) { return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + CAT[k].icon + ' ' + CAT[k].label + '</option>'; }).join(''); }
  function segHTML(name, opts, val) { return '<div class="seg" data-seg="' + name + '">' + opts.map(function (o) { return '<button type="button" data-v="' + o[0] + '" class="' + (o[0] === val ? 'on' : '') + '">' + o[1] + '</button>'; }).join('') + '</div>'; }
  function bindSeg(root) { $$('.seg', root).forEach(function (s) { $$('button', s).forEach(function (bt) { bt.addEventListener('click', function () { $$('button', s).forEach(function (x) { x.classList.remove('on'); }); bt.classList.add('on'); s.dataset.val = bt.dataset.v; s.dispatchEvent(new Event('change')); }); }); }); }
  function segVal(root, name) { var s = $('[data-seg=' + name + ']', root); var on = $('button.on', s); return on ? on.dataset.v : null; }

  function editSheet(id, focusSteps) {
    var it = getItem(id); if (!it) return;
    var steps = it.checklist.map(function (c) { return { t: c.t, done: c.done }; });
    function stepsHTML() { return steps.map(function (c, k) { return '<div class="mini"><span class="t">' + (c.done ? '✓ ' : '') + esc(c.t) + '</span><div class="acts"><button type="button" data-rm="' + k + '">הסר</button></div></div>'; }).join(''); }
    openSheet('<h3>עריכה ✏️</h3>' +
      '<label class="field"><span>מה</span><input id="e-title" value="' + esc(it.title) + '"></label>' +
      '<label class="field"><span>מתי</span><input type="datetime-local" id="e-date" value="' + (it.date != null ? toLocalInput(it.hasTime ? it.date : notifyAtOf(it)) : '') + '"></label>' +
      '<div class="row" style="margin:-4px 0 14px"><button type="button" class="btn small" id="e-nodate">בלי תאריך</button><label class="switch" style="border:0;padding:0;flex:1;justify-content:flex-start;gap:10px"><button type="button" class="tog' + (it.hasTime || it.date == null ? ' on' : '') + '" id="e-hastime" aria-label="שעה מדויקת"></button><small>שעה מדויקת</small></label></div>' +
      '<div class="field"><span>חשיבות</span>' + segHTML('prio', [['low', '🌙 מתישהו'], ['normal', 'רגיל'], ['high', '🔥 חשוב']], it.priority) + '</div>' +
      '<div class="field"><span>סוג</span>' + segHTML('kind', [['task', '✅ משימה / תזכורת'], ['idea', '💡 רעיון']], it.type === 'idea' ? 'idea' : 'task') + '</div>' +
      '<label class="field"><span>קטגוריה</span><select id="e-cat">' + catOptions(it.category) + '</select></label>' +
      '<label class="field"><span>חזרה</span><select id="e-rec"><option value="">בלי חזרה</option><option value="daily">כל יום</option><option value="weekly">כל שבוע</option><option value="monthly">כל חודש</option><option value="yearly">כל שנה</option></select></label>' +
      '<div class="field"><span>צעדים / רשימה</span><div class="mini-list" id="e-steps">' + stepsHTML() + '</div>' +
      '<div class="row" style="margin-top:6px"><input id="e-step" placeholder="להוסיף צעד…" style="flex:1;border:1.5px solid var(--line);background:var(--bg);border-radius:14px;padding:10px 14px;font-size:16px;outline:0"><button type="button" class="btn small primary" id="e-addstep">הוסף</button></div></div>' +
      '<div class="row"><button class="btn primary" id="e-save">שמירה</button><button class="btn danger" id="e-del">מחיקה</button></div>',
      function (b) {
        bindSeg(b);
        $('#e-rec', b).value = it.recurrence || '';
        var hasTimeTog = $('#e-hastime', b);
        hasTimeTog.addEventListener('click', function () { hasTimeTog.classList.toggle('on'); });
        $('#e-nodate', b).addEventListener('click', function () { $('#e-date', b).value = ''; $('#e-rec', b).value = ''; });
        function addStep() { var v = $('#e-step', b).value.trim(); if (!v) return; steps.push({ t: v, done: false }); $('#e-step', b).value = ''; $('#e-steps', b).innerHTML = stepsHTML(); bindRm(); $('#e-step', b).focus(); }
        function bindRm() { on($('#e-steps', b), '[data-rm]', function (el) { steps.splice(+el.dataset.rm, 1); $('#e-steps', b).innerHTML = stepsHTML(); bindRm(); }); }
        bindRm();
        $('#e-addstep', b).addEventListener('click', addStep);
        $('#e-step', b).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addStep(); } });
        if (focusSteps) setTimeout(function () { $('#e-step', b).focus(); $('#e-step', b).scrollIntoView({ block: 'center' }); }, 120);
        $('#e-save', b).addEventListener('click', function () {
          var t = $('#e-title', b).value.trim(); if (t) it.title = t;
          var dv = $('#e-date', b).value;
          var oldDate = it.date;
          if (dv) { it.date = new Date(dv).getTime(); it.hasTime = hasTimeTog.classList.contains('on'); if (!it.hasTime) it.date = Z.startOfDay(new Date(it.date)).getTime(); }
          else { it.date = null; it.hasTime = false; }
          if (it.date !== oldDate) it.notified = false;
          it.priority = segVal(b, 'prio');
          it.type = segVal(b, 'kind') === 'idea' ? 'idea' : (it.date != null ? 'reminder' : 'task');
          it.category = $('#e-cat', b).value;
          var rec = $('#e-rec', b).value || null; it.recurrence = rec; it.recurDay = rec === 'weekly' && it.date != null ? new Date(it.date).getDay() : null;
          if (rec && it.date == null) { var d0 = Z.addDays(Z.startOfDay(now()), 1); it.date = d0.getTime(); }
          it.checklist = steps;
          if (focusSteps && steps.length) it.postponeCount = 0;
          it.updated = Date.now(); refreshTiming(it); save(); closeSheet(); render(); toast('נשמר ✓');
        });
        $('#e-del', b).addEventListener('click', function () { closeSheet(); removeItem(id); });
      });
  }

  function miniRow(it, acts) {
    var when = it.status === 'done' ? 'בוצע ' + Z.fmtWhen(it.doneAt, true) : it.status === 'deleted' ? 'נמחק ' + Z.fmtWhen(it.deletedAt, false) : (it.date != null ? Z.fmtWhen(it.date, it.hasTime) : (it.type === 'idea' ? 'רעיון' : 'בלי תאריך'));
    return '<div class="mini" data-id="' + it.id + '"><span class="cat">' + CAT[it.category].icon + '</span><span class="t">' + esc(it.title) +
      (it.status !== 'open' ? '<span class="status-tag ' + it.status + '">' + (it.status === 'done' ? 'בוצע' : 'בסל') + '</span>' : '') +
      '<small>' + esc(when) + '</small></span><div class="acts">' + acts + '</div></div>';
  }

  function ideasSheet() {
    var ideas = openItems().filter(function (i) { return i.type === 'idea'; }).sort(function (a, b) { return b.created - a.created; });
    openSheet('<h3>מגירת הרעיונות 💡</h3><p class="lead">' + (ideas.length ? (ideas.length === 1 ? 'רעיון אחד שמור.' : ideas.length + ' רעיונות שמורים.') + ' אף אחד לא הולך לאיבוד.' : 'עוד אין רעיונות. כתוב ״רעיון: …״ בשורה למטה והוא יגיע לכאן.') + '</p><div class="mini-list">' +
      ideas.map(function (i) { return miniRow(i, '<button data-a="task">למשימה</button><button data-a="open">⋯</button>'); }).join('') + '</div>',
      function (b) {
        on(b, '[data-a]', function (el) {
          var id = el.closest('.mini').dataset.id, it = getItem(id);
          if (el.dataset.a === 'task') { it.type = it.date != null ? 'reminder' : 'task'; it.updated = Date.now(); save(); render(); closeSheet(); toast('הרעיון הפך למשימה ✅'); }
          else { closeSheet(); setTimeout(function () { itemSheet(id); }, 220); }
        });
      });
  }

  function norm(s) { return String(s || '').replace(/[\u0591-\u05C7]/g, '').replace(/["״'׳]/g, '').toLowerCase(); }
  function searchSheet() {
    openSheet('<h3>חיפוש 🔎</h3><div class="searchbox"><label class="field" style="margin:0"><input id="q" type="search" placeholder="מה לחפש? (גם בהיסטוריה ובסל)" autofocus></label></div><div class="mini-list" id="qres"></div><p class="hint" id="qhint">מחפש בכל מה שזרקת – פתוח, בוצע ובסל</p>',
      function (b) {
        var q = $('#q', b), res = $('#qres', b);
        function run() {
          var v = norm(q.value.trim());
          if (!v) { res.innerHTML = ''; $('#qhint', b).hidden = false; return; }
          $('#qhint', b).hidden = true;
          var hits = state.items.filter(function (i) {
            var hay = norm([i.title, i.raw, (i.tags || []).join(' '), CAT[i.category].label, i.checklist.map(function (c) { return c.t; }).join(' ')].join(' '));
            return hay.indexOf(v) >= 0;
          }).sort(function (a, b2) { var o = { open: 0, done: 1, deleted: 2 }; return o[a.status] - o[b2.status] || b2.updated - a.updated; });
          res.innerHTML = hits.length ? hits.slice(0, 60).map(function (i) { return miniRow(i, i.status === 'open' ? '<button data-a="open">פתח</button>' : '<button data-a="back">החזר</button>'); }).join('') : '<p class="hint">לא נמצא כלום עבור ״' + esc(q.value) + '״</p>';
          on(res, '[data-a]', function (el) {
            var id = el.closest('.mini').dataset.id;
            if (el.dataset.a === 'open') { closeSheet(); setTimeout(function () { itemSheet(id); }, 220); }
            else { reopen(id); run(); toast('חזר לרשימה ↩'); }
          });
        }
        q.addEventListener('input', run);
      });
  }

  function historySheet() {
    var done = state.items.filter(function (i) { return i.status === 'done'; }).sort(function (a, b) { return b.doneAt - a.doneAt; });
    var week = done.filter(function (i) { return i.doneAt > Date.now() - 7 * DAY; }).length;
    openSheet('<h3>מה כבר עשיתי ✅</h3><p class="lead">' + (done.length ? (week === 1 ? 'השבוע סגרת דבר אחד.' : 'השבוע סגרת ' + week + ' דברים.') + ' סה״כ ' + done.length + ' בהיסטוריה.' : 'עוד לא סימנת כלום כבוצע. החלקה ימינה על משימה – וזה כאן.') + '</p><div class="mini-list">' +
      done.slice(0, 200).map(function (i) { return miniRow(i, '<button data-a="back">החזר</button>'); }).join('') + '</div>',
      function (b) { on(b, '[data-a]', function (el) { reopen(el.closest('.mini').dataset.id); el.closest('.mini').remove(); toast('חזר לרשימה ↩'); }); });
  }

  function binSheet() {
    var del = state.items.filter(function (i) { return i.status === 'deleted'; }).sort(function (a, b) { return b.deletedAt - a.deletedAt; });
    openSheet('<h3>סל המחזור 🗑️</h3><p class="lead">' + (del.length ? 'פריטים שנמחקו נשמרים כאן ' + BIN_DAYS + ' יום ואז נמחקים לגמרי.' : 'הסל ריק. מה שתמחק יחכה כאן ' + BIN_DAYS + ' יום, ליתר ביטחון.') + '</p><div class="mini-list">' +
      del.map(function (i) { var left = Math.max(0, BIN_DAYS - Math.floor((Date.now() - i.deletedAt) / DAY)); return miniRow(i, '<button data-a="back">שחזר</button><button data-a="kill" aria-label="מחק לצמיתות">✕</button>').replace('</small>', ' · עוד ' + left + ' ימים</small>'); }).join('') + '</div>' +
      (del.length ? '<div class="row"><button class="btn danger" id="empty-bin">לרוקן את הסל</button></div>' : ''),
      function (b) {
        on(b, '[data-a]', function (el) {
          var id = el.closest('.mini').dataset.id;
          if (el.dataset.a === 'back') { reopen(id); toast('שוחזר ↩'); }
          else { state.items = state.items.filter(function (i) { return i.id !== id; }); save(); }
          el.closest('.mini').remove();
        });
        var eb = $('#empty-bin', b);
        if (eb) eb.addEventListener('click', function () {
          if (!confirm('למחוק לצמיתות את כל מה שבסל?')) return;
          state.items = state.items.filter(function (i) { return i.status !== 'deleted'; }); save(); closeSheet(); toast('הסל רוקן');
        });
      });
  }

  function exportJSON() {
    var data = JSON.stringify({ app: 'zarok', version: 1, exported: new Date().toISOString(), items: state.items, settings: state.settings }, null, 2);
    var name = 'zarok-backup-' + dayKey().replace(/-(\d)(?!\d)/g, '-0$1') + '.json';
    if (window.ZarokAndroid && typeof window.ZarokAndroid.saveFile === 'function') { window.ZarokAndroid.saveFile(name, data); }
    else {
      var blob = new Blob([data], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    }
    state.settings.lastBackup = Date.now(); save();
    toast('הגיבוי ירד למכשיר 💾');
    return data;
  }
  function importJSON(text) {
    var d; try { d = JSON.parse(text); } catch (e) { toast('הקובץ לא נקרא – זה קובץ גיבוי של זרוק?'); return 0; }
    var items = Array.isArray(d) ? d : d.items;
    if (!Array.isArray(items)) { toast('לא נמצאו פריטים בקובץ'); return 0; }
    var added = 0, updated = 0;
    items.forEach(function (x) {
      if (!x || !x.id || !x.title) return;
      var cur = getItem(x.id);
      if (!cur) { x.checklist = x.checklist || []; x.tags = x.tags || []; x.category = CAT[x.category] ? x.category : 'general'; state.items.push(x); added++; }
      else if ((x.updated || 0) > (cur.updated || 0)) { Object.assign(cur, x); updated++; }
    });
    save(); render();
    toast((added === 1 ? 'יובא פריט אחד' : 'יובאו ' + added + ' פריטים') + (updated ? ', ' + updated + ' עודכנו' : '') + ' ✓');
    return added;
  }
  function backupSheet() {
    var lb = state.settings.lastBackup;
    openSheet('<h3>גיבוי ושחזור 💾</h3><p class="lead">הכול נשמר אצלך במכשיר (בשני עותקים). כדאי להוריד קובץ גיבוי מדי פעם.' + (lb ? ' גיבוי אחרון: ' + Z.fmtWhen(lb, true) + '.' : '') + '</p>' +
      '<div class="opts"><button class="opt" id="b-exp"><span class="e">⬇️</span><b>ייצוא גיבוי</b><small>קובץ JSON עם הכול</small></button>' +
      '<button class="opt" id="b-imp"><span class="e">⬆️</span><b>ייבוא גיבוי</b><small>ממזג בלי לדרוס</small></button></div><input type="file" id="b-file" accept="application/json,.json" hidden>',
      function (b) {
        $('#b-exp', b).addEventListener('click', exportJSON);
        $('#b-imp', b).addEventListener('click', function () { $('#b-file', b).click(); });
        $('#b-file', b).addEventListener('change', function (e) {
          var f = e.target.files[0]; if (!f) return;
          var r = new FileReader(); r.onload = function () { importJSON(r.result); closeSheet(); }; r.readAsText(f);
        });
      });
  }

  function notifState() {
    if (window.ZarokAndroid) return 'native';
    if (!('Notification' in window)) return 'unsupported';
    return Notification.permission;
  }
  function settingsSheet() {
    var s = state.settings, ns = notifState();
    var nsText = { granted: 'מופעלות ✓', denied: 'חסומות בדפדפן – אפשר לשנות בהגדרות הדפדפן', 'default': 'עוד לא הופעלו', unsupported: 'הדפדפן הזה לא תומך בהתראות', native: 'מנוהלות ע״י האפליקציה ✓' }[ns];
    var hours = ''; for (var h = 4; h <= 11; h++) hours += '<option value="' + h + '"' + (h === s.startHour ? ' selected' : '') + '>' + (h < 10 ? '0' : '') + h + ':00</option>';
    openSheet('<h3>הגדרות ⚙️</h3>' +
      '<label class="field"><span>איך לקרוא לך?</span><input id="s-name" value="' + esc(s.name) + '" placeholder="השם שלך"></label>' +
      '<div class="field"><span>מראה</span>' + segHTML('theme', [['auto', 'אוטומטי'], ['light', '☀️ בהיר'], ['dark', '🌙 כהה']], s.theme) + '</div>' +
      '<label class="field"><span>תחילת היום (תזכורות בלי שעה + סיכום בוקר)</span><select id="s-hour">' + hours + '</select></label>' +
      '<div class="switch"><span><b>מצב שבת 🕯️</b><small>לא שולח התראות בשבת – מעביר למוצאי שבת</small></span><button class="tog' + (s.shabbat ? ' on' : '') + '" id="s-shab" aria-label="מצב שבת"></button></div>' +
      '<div class="switch"><span><b>התראות 🔔</b><small>' + nsText + '</small></span>' + (ns === 'default' ? '<button class="btn small primary" id="s-notif">להפעיל</button>' : (ns === 'granted' || ns === 'native' ? '<button class="btn small" id="s-test">בדיקה</button>' : '')) + '</div>' +
      '<div class="row"><button class="btn primary" id="s-save">שמירה</button></div><p class="hint">זרוק · גרסה 1.0 · הכול נשמר רק במכשיר שלך</p>',
      function (b) {
        bindSeg(b);
        $('#s-shab', b).addEventListener('click', function (e) { e.currentTarget.classList.toggle('on'); });
        var nb = $('#s-notif', b); if (nb) nb.addEventListener('click', function () { askNotif(true).then(function () { closeSheet(); settingsSheet(); }); });
        var tb = $('#s-test', b); if (tb) tb.addEventListener('click', function () { fireNotification({ id: 'test', title: 'ככה תיראה תזכורת מזרוק 👋', category: 'general' }, true); });
        $('#s-save', b).addEventListener('click', function () {
          s.name = $('#s-name', b).value.trim(); s.theme = segVal(b, 'theme'); s.startHour = +$('#s-hour', b).value; s.shabbat = $('#s-shab', b).classList.contains('on');
          state.items.forEach(refreshTiming);
          applyTheme(); save(); closeSheet(); render(); toast('ההגדרות נשמרו ✓');
        });
      });
  }
  function applyTheme() {
    var t = state.settings.theme;
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  }
  function menuSheet() {
    var done = state.items.filter(function (i) { return i.status === 'done'; }).length;
    var del = state.items.filter(function (i) { return i.status === 'deleted'; }).length;
    var ideas = openItems().filter(function (i) { return i.type === 'idea'; }).length;
    openSheet('<h3>זרוק</h3><div class="menu-list">' +
      '<button data-m="search"><span class="e">🔎</span><span>חיפוש<small>בכל מה שזרקת אי פעם</small></span></button>' +
      '<button data-m="morning"><span class="e">☀️</span><span>סיכום היום<small>מה מחכה לך היום</small></span></button>' +
      '<button data-m="ideas"><span class="e">💡</span><span>מגירת הרעיונות</span><span class="badge">' + ideas + '</span></button>' +
      '<button data-m="history"><span class="e">✅</span><span>היסטוריה<small>מה כבר בוצע</small></span><span class="badge">' + done + '</span></button>' +
      '<button data-m="bin"><span class="e">🗑️</span><span>סל המחזור<small>נשמר 30 יום</small></span><span class="badge">' + del + '</span></button>' +
      '<button data-m="backup"><span class="e">💾</span><span>גיבוי ושחזור<small>ייצוא וייבוא קובץ</small></span></button>' +
      '<button data-m="settings"><span class="e">⚙️</span><span>הגדרות<small>שם, מראה, מצב שבת</small></span></button>' +
      '<button data-m="help"><span class="e">❔</span><span>איך זה עובד</span></button></div>',
      function (b) {
        on(b, '[data-m]', function (el) {
          var m = el.dataset.m; closeSheet();
          setTimeout(function () {
            ({ search: searchSheet, ideas: ideasSheet, history: historySheet, bin: binSheet, backup: backupSheet, settings: settingsSheet, help: function () { onboarding(true); }, morning: function () { morning(true); } })[m]();
          }, 220);
        });
      });
  }

  // ------------------------------------------------------------------ composer
  var input, chipsEl, sendBtn, draft = null, override = {};
  function setInput(t) { input.value = t; autoGrow(); onInput(); input.focus(); }
  function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(132, input.scrollHeight) + 'px'; }
  function currentDraft() {
    var v = input.value.trim(); if (!v) return null;
    var d = Z.parse(v, now(), { startHour: state.settings.startHour });
    if ('date' in override) { d.date = override.date; d.hasTime = override.hasTime; if (d.date == null) d.recurrence = null; }
    if (override.priority) d.priority = override.priority;
    if (override.category) d.category = override.category;
    if (override.kind) d.type = override.kind === 'idea' ? 'idea' : (d.date != null ? 'reminder' : 'task');
    else if (d.type !== 'idea') d.type = d.date != null ? 'reminder' : 'task';
    return d;
  }
  function onInput() {
    if (!input.value.trim()) override = {};
    draft = currentDraft();
    sendBtn.disabled = !draft;
    renderChips();
  }
  function renderChips() {
    if (!draft) { chipsEl.innerHTML = ''; return; }
    var d = draft, c = [];
    c.push('<button type="button" class="chip' + (d.type === 'idea' ? ' idea' : '') + (override.kind ? ' edited' : '') + '" data-c="kind">' + TYPE[d.type].icon + ' ' + TYPE[d.type].label + '</button>');
    if (d.type !== 'idea' || d.date != null) c.push('<button type="button" class="chip date' + ('date' in override ? ' edited' : '') + '" data-c="date">📅 ' + (d.date != null ? esc(Z.fmtWhen(d.date, d.hasTime)) : 'בלי תאריך') + '</button>');
    if (d.recurrence) c.push('<span class="chip">🔁 ' + esc(Z.recLabel(d)) + '</span>');
    c.push('<button type="button" class="chip ' + d.priority + (override.priority ? ' edited' : '') + '" data-c="prio">' + (d.priority === 'normal' ? '⚡ רגיל' : PRIO[d.priority].icon + ' ' + PRIO[d.priority].label) + '</button>');
    c.push('<button type="button" class="chip' + (override.category ? ' edited' : '') + '" data-c="cat">' + CAT[d.category].icon + ' ' + CAT[d.category].label + '</button>');
    if (d.checklist && d.checklist.length > 1) c.push('<span class="chip">☑ ' + d.checklist.length + ' פריטים</span>');
    (d.tags || []).forEach(function (t) { c.push('<span class="chip">#' + esc(t) + '</span>'); });
    if (d.date != null) {
      var nat = d.hasTime ? d.date : (function () { var x = new Date(d.date); x.setHours(state.settings.startHour, 0, 0, 0); return x.getTime(); })();
      var sh = shabbatShift(nat);
      if (sh.shifted) c.push('<span class="chip shab">🕯️ ההתראה תגיע במוצ״ש ' + Z.fmtTime(new Date(sh.at)) + '</span>');
    }
    chipsEl.innerHTML = c.join('');
    on(chipsEl, '[data-c]', function (el) {
      var k = el.dataset.c;
      if (k === 'prio') { override.priority = { normal: 'high', high: 'low', low: 'normal' }[draft.priority]; onInput(); }
      else if (k === 'kind') { override.kind = draft.type === 'idea' ? 'task' : 'idea'; onInput(); }
      else if (k === 'cat') catPicker();
      else if (k === 'date') datePicker();
    });
  }
  function catPicker() {
    openSheet('<h3>לאיזו קטגוריה?</h3><div class="opts">' + Object.keys(CAT).map(function (k) { return '<button class="opt" data-k="' + k + '"><span class="e">' + CAT[k].icon + '</span><b>' + CAT[k].label + '</b></button>'; }).join('') + '</div>',
      function (b) { on(b, '.opt', function (el) { override.category = el.dataset.k; closeSheet(); onInput(); input.focus(); }); });
  }
  function datePicker() {
    var opts = presetTimes(null);
    openSheet('<h3>מתי? 📅</h3><div class="opts">' + opts.map(function (o) { return '<button class="opt" data-k="' + o.k + '"><span class="e">' + o.e + '</span><b>' + o.b + '</b><small>' + esc(o.s) + '</small></button>'; }).join('') +
      '<button class="opt" data-k="none"><span class="e">∞</span><b>בלי תאריך</b><small>למתישהו</small></button><button class="opt" data-k="pick"><span class="e">🗓️</span><b>תאריך ושעה…</b></button></div>' +
      '<div class="field" hidden id="pickwrap"><span>תאריך ושעה</span><input type="datetime-local" id="pick"><div class="row"><button class="btn primary" id="pickok">אישור</button></div></div>',
      function (b) {
        on(b, '.opt', function (el) {
          var k = el.dataset.k;
          if (k === 'pick') { $('#pickwrap', b).hidden = false; var p = $('#pick', b); p.value = toLocalInput(draft && draft.date ? draft.date : Date.now() + HOUR); p.focus(); return; }
          if (k === 'none') { override.date = null; override.hasTime = false; }
          else { var o = opts.filter(function (x) { return x.k === k; })[0]; override.date = o.ts; override.hasTime = o.ht; }
          closeSheet(); onInput(); input.focus();
        });
        $('#pickok', b).addEventListener('click', function () { var v = $('#pick', b).value; if (!v) return; override.date = new Date(v).getTime(); override.hasTime = true; closeSheet(); onInput(); });
      });
  }
  function submit(e) {
    if (e) e.preventDefault();
    var d = currentDraft(); if (!d) return;
    var it = addFromDraft(d);
    save();
    input.value = ''; override = {}; autoGrow(); onInput();
    sendBtn.classList.remove('fly'); void sendBtn.offsetWidth; sendBtn.classList.add('fly');
    render();
    var where = { late: 'באיחור', today: 'להיום', week: 'לשבוע', later: 'להמשך', someday: 'למתישהו', ideas: 'למגירת הרעיונות' }[bucketOf(it)];
    toast('נזרק ✓ ' + (it.type === 'idea' ? 'נשמר ' : 'נכנס ') + where + (it.shabbatShifted ? ' · 🕯️ התראה במוצ״ש' : ''), { action: 'ביטול', onAction: function () { state.items = state.items.filter(function (x) { return x.id !== it.id; }); save(); render(); setInput(it.raw); } });
    var el = $('.item-wrap[data-id="' + it.id + '"] .item'); if (el) { el.classList.add('done-flash'); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    else if ($('.hero[data-id="' + it.id + '"]')) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (it.notifyAt && notifState() === 'default' && !state.settings.notifAsked) setTimeout(notifPrompt, 900);
    scheduleNext();
  }

  // ------------------------------------------------------------------ voice
  var rec = null, recOn = false;
  function voice() {
    if (window.ZarokAndroid && typeof window.ZarokAndroid.startSpeech === 'function') { window.ZarokAndroid.startSpeech('he-IL'); return; }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('הדפדפן הזה לא תומך בהקלטה – אפשר ללחוץ על המיקרופון במקלדת של הטלפון 🎤', { ms: 5000 }); input.focus(); return; }
    if (recOn && rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = 'he-IL'; rec.interimResults = true; rec.continuous = false;
    var base = input.value ? input.value.trim() + ' ' : '';
    rec.onstart = function () { recOn = true; $('#btn-mic').classList.add('rec'); toast('מקשיב… דבר חופשי 🎙️', { ms: 2200 }); };
    rec.onresult = function (ev) { var t = ''; for (var i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript; input.value = base + t; autoGrow(); onInput(); };
    rec.onerror = function (ev) { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('צריך לאשר גישה למיקרופון כדי להקליט'); else if (ev.error === 'no-speech') toast('לא שמעתי כלום – ננסה שוב?'); };
    rec.onend = function () { recOn = false; $('#btn-mic').classList.remove('rec'); input.focus(); };
    try { rec.start(); } catch (e) { toast('ההקלטה לא הצליחה להתחיל'); }
  }

  // ------------------------------------------------------------------ notifications
  var swReg = null, nextTimer = null;
  function askNotif(force) {
    state.settings.notifAsked = true; save();
    if (!('Notification' in window)) { toast('הדפדפן הזה לא תומך בהתראות'); return Promise.resolve('unsupported'); }
    return Notification.requestPermission().then(function (p) {
      if (p === 'granted') { toast('מעולה! תקבל תזכורת בזמן 🔔'); scheduleNext(); }
      else if (force) toast('בלי התראות – התזכורות יופיעו כשתפתח את זרוק');
      return p;
    });
  }
  function notifPrompt() {
    openSheet('<h3>להזכיר לך בזמן? 🔔</h3><p class="lead">כדי שתזכורות יקפצו לך בזמן, צריך לאשר התראות. בשבת לא נשלח כלום (אפשר לשנות בהגדרות).</p><div class="row"><button class="btn primary" id="n-yes">כן, להפעיל</button><button class="btn" id="n-no">אחר כך</button></div>',
      function (b) {
        $('#n-yes', b).addEventListener('click', function () { closeSheet(); askNotif(true); });
        $('#n-no', b).addEventListener('click', function () { state.settings.notifAsked = true; save(); closeSheet(); });
      });
  }
  function fireNotification(it, test) {
    var title = test ? it.title : '⏰ ' + it.title;
    var body = test ? 'ההתראות עובדות ✓' : (it.checklist && it.checklist.length ? it.checklist.map(function (c) { return c.t; }).join(', ') : (CAT[it.category].icon + ' ' + CAT[it.category].label + (it.priority === 'high' ? ' · 🔥 חשוב' : '')));
    var opt = { body: body, tag: 'zarok-' + it.id, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', dir: 'rtl', lang: 'he', data: { id: it.id }, renotify: true };
    if (window.ZarokAndroid && typeof window.ZarokAndroid.showNow === 'function') { window.ZarokAndroid.showNow(String(it.id), title, body); return; }
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      if (swReg && swReg.showNotification) swReg.showNotification(title, opt);
      else new Notification(title, opt);
    } catch (e) {}
  }
  function checkDue(fromOpen) {
    var n = Date.now();
    var shabNow = state.settings.shabbat && Z.isShabbat(new Date(n));
    var due = openItems().filter(function (i) { return i.type !== 'idea' && i.notifyAt != null && i.notifyAt <= n && !i.notified; });
    if (!due.length) { scheduleNext(); return; }
    if (shabNow) { scheduleNext(); return; }
    due.forEach(function (i) {
      if (document.visibilityState !== 'visible' || !fromOpen) fireNotification(i);
      i.notified = true;
    });
    save(); render();
    showDueBanner(due);
    scheduleNext();
  }
  function showDueBanner(due) {
    var b = $('#due-banner');
    var first = due[0];
    b.innerHTML = '<span class="e">🔔</span><span class="t"><b>הגיע הזמן' + (due.length > 1 ? ' ל-' + due.length + ' דברים' : '') + '</b>' + esc(first.title) + (due.length > 1 ? ' ועוד' : '') + '</span><button id="db-x">הבנתי</button>';
    b.hidden = false;
    $('#db-x', b).addEventListener('click', function () { b.hidden = true; });
    if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
  }
  function scheduleNext() {
    clearTimeout(nextTimer);
    var n = Date.now();
    var up = openItems().filter(function (i) { return i.notifyAt != null && i.notifyAt > n && !i.notified && i.type !== 'idea'; }).sort(function (a, b) { return a.notifyAt - b.notifyAt; })[0];
    if (!up) return;
    var wait = Math.min(up.notifyAt - n + 300, 30 * 60000);
    nextTimer = setTimeout(function () { checkDue(false); }, Math.max(1000, wait));
  }
  // Native bridge (Android WebView APK, later): feature-detected; the web app works without it.
  // window.ZarokAndroid may implement any of:
  //   scheduleAll(json)  — json: [{id, at(ms), title, body}] — full replace of pending alarms (preferred)
  //   schedule(id, at, title, body) / cancel(id) — per-item fallback
  //   showNow(id, title, body) — immediate notification
  //   startSpeech(lang) — native speech; result back via window.zarokNative.speech(text)
  //   saveFile(name, text) — save backup file
  var nativeScheduled = {};
  function syncNative() {
    var A = window.ZarokAndroid; if (!A) return;
    var n = Date.now();
    var list = openItems().filter(function (i) { return i.notifyAt != null && i.notifyAt > n && i.type !== 'idea'; }).map(function (i) {
      return { id: String(i.id), at: i.notifyAt, title: '⏰ ' + i.title, body: CAT[i.category].icon + ' ' + CAT[i.category].label };
    });
    try {
      if (typeof A.scheduleAll === 'function') { A.scheduleAll(JSON.stringify(list)); return; }
      var keep = {};
      list.forEach(function (x) { keep[x.id] = 1; if (typeof A.schedule === 'function' && nativeScheduled[x.id] !== x.at) A.schedule(x.id, x.at, x.title, x.body); nativeScheduled[x.id] = x.at; });
      Object.keys(nativeScheduled).forEach(function (id) { if (!keep[id]) { if (typeof A.cancel === 'function') A.cancel(id); delete nativeScheduled[id]; } });
    } catch (e) {}
  }
  window.zarokNative = {
    share: function (text) { if (text) setInput(String(text)); },
    speech: function (text) { if (text) setInput((input.value ? input.value.trim() + ' ' : '') + text); },
    openItem: function (id) { if (getItem(id)) itemSheet(id); },
    exportData: function () { return JSON.stringify({ app: 'zarok', version: 1, items: state.items, settings: state.settings }); },
    importData: function (t) { return importJSON(t); },
    resync: syncNative
  };

  // ------------------------------------------------------------------ onboarding
  function onboarding(replay) {
    var ov = $('#overlay'), i = 0;
    var slides = [
      { art: '<img class="logo-big" src="icons/icon-512.png" alt="">', h: 'זורקים.', p: 'כל מה שעולה לך בראש – תזכורת, משימה, רעיון – כותבים או אומרים במשפט אחד חופשי. בלי טפסים, בלי לבחור תאריכים.' },
      { art: '<div class="demo"><div class="bubble">להתקשר לרופא מחר ב-10</div><div class="chiprow"><span class="chip date">📅 מחר 10:00</span><span class="chip">🩺 בריאות</span></div><div class="bubble">דחוף! לשלם חשמל</div><div class="chiprow"><span class="chip high">🔥 חשוב</span><span class="chip">💳 כספים</span></div><div class="bubble">רעיון: חוג גמרא לילדים</div><div class="chiprow"><span class="chip idea">💡 למגירת הרעיונות</span></div></div>', h: 'מסתדר לבד.', p: 'זרוק מבין עברית: מחר, ברביעי בערב, בעוד שעתיים, דחוף, ״רעיון״… וממיין לבד להיום, לשבוע, למתישהו ולרעיונות.' },
      { art: '<div class="demo"><div class="swipe-demo"><span class="lbl">✓ בוצע</span><div class="card">👉 החלקה ימינה – בוצע</div></div><div class="swipe-demo l"><span class="lbl">⏰ דחה</span><div class="card">👈 החלקה שמאלה – דחייה</div></div></div>', h: 'שום דבר לא הולך לאיבוד.', p: 'סימנת? זה בהיסטוריה. מחקת? 30 יום בסל. ובשבת – שקט, ההתראות מחכות למוצאי שבת.', last: true }
    ];
    function draw() {
      var s = slides[i];
      ov.innerHTML = '<div class="ob">' + (s.last ? '<span></span>' : '<button class="ob-skip" id="ob-skip">דילוג</button>') + '<div class="ob-art">' + s.art + '</div>' +
        '<div class="dots">' + slides.map(function (_, k) { return '<i class="' + (k === i ? 'on' : '') + '"></i>'; }).join('') + '</div>' +
        '<h2>' + s.h + '</h2><p>' + s.p + '</p>' +
        (s.last && !replay ? '<label class="field"><span>איך לקרוא לך? (לא חובה)</span><input id="ob-name" value="' + esc(state.settings.name) + '" placeholder="השם שלך"></label>' : '') +
        '<button class="btn primary" id="ob-next">' + (s.last ? 'יאללה, מתחילים' : 'הבא') + '</button></div>';
      ov.hidden = false;
      $('#ob-next', ov).addEventListener('click', function () { if (s.last) finish(); else { i++; draw(); } });
      var sk = $('#ob-skip', ov); if (sk) sk.addEventListener('click', function () { i = slides.length - 1; draw(); });
    }
    function finish() {
      var nm = $('#ob-name', ov); if (nm) state.settings.name = nm.value.trim();
      state.settings.onboarded = true; state.settings.lastMorning = dayKey(); save();
      ov.hidden = true; ov.innerHTML = ''; render(); input.focus();
    }
    draw();
  }

  // ------------------------------------------------------------------ morning summary
  function morning(force) {
    var n = now();
    if (!force) {
      if (!state.settings.onboarded || state.settings.lastMorning === dayKey()) return;
      if (n.getHours() < 4) return;
    }
    state.settings.lastMorning = dayKey(); save();
    var open = openItems();
    var today = open.filter(function (i) { return bucketOf(i) === 'today'; }).sort(function (a, b) { return (a.date || 9e15) - (b.date || 9e15); });
    var late = open.filter(function (i) { return bucketOf(i) === 'late'; });
    var ideas = open.filter(function (i) { return i.type === 'idea'; });
    var idea = ideas.length ? ideas[Math.floor(Math.random() * ideas.length)] : null;
    var li = function (i) { return '<li><span>' + CAT[i.category].icon + '</span><span>' + esc(i.title) + '</span><small>' + (i.date != null ? esc(bucketOf(i) === 'late' ? lateText(i) : (i.hasTime ? Z.fmtTime(new Date(i.date)) : '')) : (i.priority === 'high' ? '🔥' : '')) + '</small></li>'; };
    var hd = hebrewDate(n);
    var ov = $('#overlay');
    var hour = n.getHours();
    var hello = hour < 12 ? 'בוקר טוב' : hour < 17 ? 'צהריים טובים' : 'ערב טוב';
    ov.innerHTML = '<div class="morning"><span class="sun">' + (hour < 17 ? '☀️' : '🌙') + '</span><h2>' + hello + (state.settings.name ? ', ' + esc(state.settings.name) : '') + '</h2><p class="date">' + esc(gregDate(n)) + (hd ? ' · ' + esc(hd) : '') + '</p>' +
      (late.length ? '<div class="mcard late"><h4>⏰ באיחור · ' + late.length + '</h4><ul>' + late.slice(0, 5).map(li).join('') + '</ul></div>' : '') +
      '<div class="mcard"><h4>📋 היום · ' + today.length + '</h4>' + (today.length ? '<ul>' + today.slice(0, 8).map(li).join('') + '</ul>' : '<p class="lead" style="margin:0">היום פנוי לגמרי. יום רגוע 🌿</p>') + '</div>' +
      (idea ? '<div class="mcard ideaq"><h4>💡 רעיון מהמגירה</h4><p>' + esc(idea.title) + '</p></div>' : '') +
      '<button class="btn primary" id="m-go" style="width:100%;margin-top:8px">יאללה, מתחילים 💪</button></div>';
    ov.hidden = false;
    $('#m-go', ov).addEventListener('click', function () { ov.hidden = true; ov.innerHTML = ''; checkDue(true); });
  }

  // ------------------------------------------------------------------ init
  function purgeBin() {
    var cut = Date.now() - BIN_DAYS * DAY, before = state.items.length;
    state.items = state.items.filter(function (i) { return !(i.status === 'deleted' && i.deletedAt < cut); });
    return before !== state.items.length;
  }
  function handleShare() {
    var q = new URLSearchParams(location.search);
    var parts = [q.get('title'), q.get('text'), q.get('url')].filter(function (x) { return x && x.trim(); });
    var uniq = []; parts.forEach(function (p) { if (uniq.indexOf(p) < 0) uniq.push(p); });
    if (q.has('share') || uniq.length) {
      if (uniq.length) { setInput(uniq.join(' ')); setTimeout(function () { toast('הטקסט ששיתפת מחכה כאן – לחיצה על ״זרוק״ ושמור ✓', { ms: 4500 }); }, 400); }
      history.replaceState(null, '', location.pathname);
    }
    var open = q.get('open'); if (open && getItem(open)) setTimeout(function () { itemSheet(open); }, 300);
  }
  function boot() {
    input = $('#input'); chipsEl = $('#chips'); sendBtn = $('#btn-send');
    var ls = null; try { ls = localStorage.getItem(LS_KEY); } catch (e) {}
    if (ls) load(ls);
    applyTheme();
    state.items.forEach(refreshTiming);
    purgeBin();
    render();
    idbOpen().then(function () {
      if (!ls) return idbGet().then(function (j) { if (j && load(j)) { state.items.forEach(refreshTiming); save(); render(); toast('השחזור מהעותק הפנימי הצליח ✓'); } });
      idbPut(JSON.stringify(state));
    }).then(function () {
      if (!state.settings.onboarded) onboarding(false); else morning(false);
      checkDue(true);
    });
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});

    $('#composer').addEventListener('submit', submit);
    input.addEventListener('input', function () { autoGrow(); onInput(); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) submit(e); });
    $('#btn-mic').addEventListener('click', voice);
    $('#btn-menu').addEventListener('click', menuSheet);
    $('#btn-search').addEventListener('click', searchSheet);
    $('#sheet-backdrop').addEventListener('click', closeSheet);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
    // drag the sheet down to close
    (function () {
      var sh = $('#sheet'), y0 = null, dy = 0;
      sh.addEventListener('touchstart', function (e) { if (sh.scrollTop <= 0) { y0 = e.touches[0].clientY; dy = 0; } }, { passive: true });
      sh.addEventListener('touchmove', function (e) { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy > 0) sh.style.transform = 'translateY(' + dy + 'px)'; }, { passive: true });
      sh.addEventListener('touchend', function () { if (y0 == null) return; sh.style.transform = ''; if (dy > 90) closeSheet(); y0 = null; });
    })();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { render(); morning(false); checkDue(true); } });
    setInterval(function () { render(); checkDue(false); }, 60000);
    window.addEventListener('storage', function (e) { if (e.key === LS_KEY && e.newValue) { load(e.newValue); render(); } });
    handleShare();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; }).catch(function () {});
      navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.open && getItem(e.data.open)) itemSheet(e.data.open); });
    }
    // Experimental: scheduled notifications where the browser supports them (Notification Triggers).
    window.__zarok = { state: state, parse: Z.parse, exportJSON: exportJSON, importJSON: importJSON, render: render, checkDue: checkDue, morning: morning };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
