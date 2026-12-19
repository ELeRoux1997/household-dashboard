/* Household Dashboard v1 */
(function () {
  "use strict";

  var CFG = Object.assign({
    feedUrl: "", tomtomKey: "", origin: "Rynfield, Benoni, South Africa",
    destination: "Hoerskool Alberton, Alberton, South Africa",
    arriveBy: "06:30", bufferMinutes: 5, typicalDriveMinutes: 35,
    bibleTranslation: "web", refreshMinutes: 10, timezone: "Africa/Johannesburg"
  }, window.HD_CONFIG || {});

  var $ = function (id) { return document.getElementById(id); };
  var PEOPLE = ["Estian", "Lynn", "Claudette", "Casey"];
  var state = { feed: null, groceries: [] };

  /* ---------- Private settings from URL (hash or query), kept in localStorage ---------- */
  function readParams() {
    var out = {};
    [location.search.replace(/^\?/, ""), location.hash.replace(/^#/, "")].forEach(function (s) {
      if (!s) return;
      new URLSearchParams(s).forEach(function (v, k) { out[k.toLowerCase()] = v; });
    });
    return out;
  }
  function lsGet(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function lsSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} }

  var params = readParams();
  if (params.reset) { lsSet("hd_feed", ""); lsSet("hd_tomtom", ""); lsSet("hd_origin", ""); }
  ["feed", "tomtom", "origin"].forEach(function (k) {
    if (params[k]) lsSet("hd_" + k, params[k]);
  });
  if (Object.keys(params).length && (location.hash || location.search)) {
    // Drop secrets from the visible address bar once stored.
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
  }
  var SETTINGS = {
    feedUrl: lsGet("hd_feed") || CFG.feedUrl,
    tomtomKey: lsGet("hd_tomtom") || CFG.tomtomKey,
    origin: lsGet("hd_origin") || ""
  };

  /* ---------- Helpers ---------- */
  function tzParts(d) {
    var f = new Intl.DateTimeFormat("en-GB", {
      timeZone: CFG.timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "long"
    });
    var p = {};
    f.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    if (p.hour === "24") p.hour = "00";
    return p;
  }
  function ymd(d) { var p = tzParts(d); return p.year + "-" + p.month + "-" + p.day; }
  function dayOfYear(d) {
    var p = tzParts(d);
    var start = Date.UTC(+p.year, 0, 1), cur = Date.UTC(+p.year, +p.month - 1, +p.day);
    return Math.round((cur - start) / 86400000) + 1;
  }
  function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function fetchJson(url, timeoutMs) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeoutMs || 15000);
    return fetch(url, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .finally(function () { clearTimeout(t); });
  }

  /* JSONP fallback (Apps Script web apps redirect; JSONP avoids any CORS trouble). */
  var jsonpSeq = 0;
  function jsonp(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var name = "__hdcb" + (++jsonpSeq);
      var s = document.createElement("script");
      var timer = setTimeout(function () { cleanup(); reject(new Error("JSONP timeout")); }, timeoutMs || 20000);
      function cleanup() { clearTimeout(timer); delete window[name]; if (s.parentNode) s.parentNode.removeChild(s); }
      window[name] = function (data) { cleanup(); resolve(data); };
      s.onerror = function () { cleanup(); reject(new Error("JSONP error")); };
      s.src = url + (url.indexOf("?") >= 0 ? "&" : "?") + "callback=" + name;
      document.head.appendChild(s);
    });
  }
  function loadFeed(url) {
    return fetchJson(url, 15000).catch(function () { return jsonp(url, 20000); });
  }

  /* ---------- Clock ---------- */
  function tickClock() {
    var now = new Date(), p = tzParts(now);
    $("clock").textContent = p.hour + ":" + p.minute;
    $("date").textContent = new Intl.DateTimeFormat("en-ZA", {
      timeZone: CFG.timezone, weekday: "long", day: "numeric", month: "long", year: "numeric"
    }).format(now);
  }

  /* ---------- Feed (calendar, to-dos, groceries, private commute config) ---------- */
  function renderFeedMissing(msg) {
    ["cal-today", "cal-upcoming"].forEach(function (id) {
      clear($(id)); $(id).appendChild(el("li", "empty", "Not connected yet"));
    });
    $("cal-note").textContent = msg;
    document.querySelectorAll(".todo-col").forEach(function (col) {
      var ul = col.querySelector(".todo-list"); clear(ul); ul.appendChild(el("li", "empty", "—"));
    });
    $("todo-note").textContent = msg;
    clear($("grocery-list")); $("grocery-list").appendChild(el("li", "empty", "Not connected yet"));
    $("grocery-note").textContent = msg;
    $("status-feed").textContent = "Household Notes feed: not connected";
  }

  var PALETTE = ["#7cc4ff", "#f5a3c7", "#f3c969", "#7fe0b0", "#b69cff", "#ff9f6b", "#6be0e0"];
  function colorFor(ev, i) {
    if (ev.color && /^#[0-9a-f]{6}$/i.test(ev.color)) return ev.color;
    return PALETTE[hashStr(ev.calendar || String(i)) % PALETTE.length];
  }
  function eventItem(ev, showDay, idx) {
    var li = el("li");
    var dot = el("span", "dot"); var c = colorFor(ev, idx); dot.style.background = c; dot.style.color = c;
    dot.title = ev.calendar || "";
    li.appendChild(dot);
    if (showDay) {
      var d = new Date(ev.start);
      li.appendChild(el("span", "day", new Intl.DateTimeFormat("en-ZA", { timeZone: CFG.timezone, weekday: "short" }).format(d)));
    }
    var time = ev.allDay ? "All day" : new Intl.DateTimeFormat("en-GB", { timeZone: CFG.timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ev.start));
    li.appendChild(el("span", "time", time));
    li.appendChild(el("span", "title", ev.title || "(no title)"));
    return li;
  }

  function renderCalendar(events) {
    var today = ymd(new Date());
    var todays = [], upcoming = [];
    (events || []).slice().sort(function (a, b) { return new Date(a.start) - new Date(b.start); }).forEach(function (ev) {
      var k = ev.dateKey || ymd(new Date(ev.start));
      // Multi-day all-day events: show on today if today falls inside.
      var endK = ev.endDateKey || k;
      if (k === today || (ev.allDay && k < today && endK > today)) todays.push(ev);
      else if (k > today) upcoming.push(ev);
    });
    var t = $("cal-today"), u = $("cal-upcoming");
    clear(t); clear(u);
    if (!todays.length) t.appendChild(el("li", "empty", "Nothing scheduled today"));
    todays.slice(0, 7).forEach(function (ev, i) { t.appendChild(eventItem(ev, false, i)); });
    if (todays.length > 7) t.appendChild(el("li", "empty", "+" + (todays.length - 7) + " more"));
    if (!upcoming.length) u.appendChild(el("li", "empty", "Nothing coming up"));
    upcoming.slice(0, 7).forEach(function (ev, i) { u.appendChild(eventItem(ev, true, i)); });
    if (upcoming.length > 7) u.appendChild(el("li", "empty", "+" + (upcoming.length - 7) + " more"));
    $("cal-note").textContent = "";
  }

  function renderList(ul, items, max, emptyText) {
    clear(ul);
    items = (items || []).filter(function (x) { return String(x).trim(); });
    if (!items.length) { ul.appendChild(el("li", "empty", emptyText)); return; }
    items.slice(0, max).forEach(function (x) { ul.appendChild(el("li", "", x)); });
    if (items.length > max) ul.appendChild(el("li", "more", "+" + (items.length - max) + " more"));
  }

  function renderTodos(todos) {
    todos = todos || {};
    document.querySelectorAll(".todo-col").forEach(function (col) {
      var name = col.getAttribute("data-person");
      var key = Object.keys(todos).filter(function (k) { return k.toLowerCase() === name.toLowerCase(); })[0];
      renderList(col.querySelector(".todo-list"), key ? todos[key] : [], 7, "Nothing on the list");
    });
    $("todo-note").textContent = "";
  }

  function renderGroceries(items) {
    state.groceries = items || [];
    renderList($("grocery-list"), state.groceries, 14, "The grocery list is empty");
    $("grocery-note").textContent = "";
  }

  function refreshFeed() {
    if (!SETTINGS.feedUrl) {
      renderFeedMissing("Setup: open this page once with #feed=<Apps Script URL> to connect Household Notes and the calendar.");
      return Promise.resolve();
    }
    return loadFeed(SETTINGS.feedUrl).then(function (data) {
      if (!data || typeof data !== "object") throw new Error("Bad feed");
      state.feed = data;
      renderCalendar(data.calendar || []);
      renderTodos(data.todos || {});
      renderGroceries(data.groceries || []);
      $("status-feed").textContent = "Household Notes feed: connected";
      renderRecipe();
      updateCommute();
    }).catch(function (err) {
      if (state.feed) { $("status-feed").textContent = "Household Notes feed: offline, showing last data"; return; }
      renderFeedMissing("Could not load the Household Notes feed (" + err.message + ").");
    });
  }

  /* ---------- Bible verse of the day (English, getBible v2) ---------- */
  // book numbers follow the standard 1-66 order used by getBible.
  var DAILY_VERSES = [
    [19, 118, 24, "This is the day which Yahweh has made. We will rejoice and be glad in it!"],
    [25, 3, 22, "It is because of Yahweh's loving kindnesses that we are not consumed, because his compassion doesn't fail."],
    [25, 3, 23, "They are new every morning. Great is your faithfulness."],
    [20, 3, 5, "Trust in Yahweh with all your heart, and don't lean on your own understanding."],
    [20, 3, 6, "In all your ways acknowledge him, and he will make your paths straight."],
    [50, 4, 13, "I can do all things through Christ, who strengthens me."],
    [24, 29, 11, "'For I know the thoughts that I think toward you,' says Yahweh, 'thoughts of peace, and not of evil, to give you hope and a future.'"],
    [23, 41, 10, "Don't you be afraid, for I am with you. Don't be dismayed, for I am your God. I will strengthen you. Yes, I will help you. Yes, I will uphold you with the right hand of my righteousness."],
    [19, 23, 1, "Yahweh is my shepherd: I shall lack nothing."],
    [19, 46, 1, "God is our refuge and strength, a very present help in trouble."],
    [45, 8, 28, "We know that all things work together for good for those who love God, to those who are called according to his purpose."],
    [6, 1, 9, "Haven't I commanded you? Be strong and courageous. Don't be afraid. Don't be dismayed, for Yahweh your God is with you wherever you go."],
    [23, 40, 31, "But those who wait for Yahweh will renew their strength. They will mount up with wings like eagles. They will run, and not be weary. They will walk, and not faint."],
    [19, 121, 1, "I will lift up my eyes to the hills. Where does my help come from?"],
    [19, 121, 2, "My help comes from Yahweh, who made heaven and earth."],
    [40, 6, 33, "But seek first God's Kingdom, and his righteousness; and all these things will be given to you as well."],
    [40, 11, 28, "Come to me, all you who labor and are heavily burdened, and I will give you rest."],
    [50, 4, 6, "In nothing be anxious, but in everything, by prayer and petition with thanksgiving, let your requests be made known to God."],
    [50, 4, 7, "And the peace of God, which surpasses all understanding, will guard your hearts and your thoughts in Christ Jesus."],
    [19, 37, 5, "Commit your way to Yahweh. Trust also in him, and he will do this:"],
    [45, 15, 13, "Now may the God of hope fill you with all joy and peace in believing, that you may abound in hope, in the power of the Holy Spirit."],
    [19, 16, 11, "You will show me the path of life. In your presence is fullness of joy. In your right hand there are pleasures forever more."],
    [51, 3, 23, "And whatever you do, work heartily, as for the Lord, and not for men,"],
    [19, 90, 14, "Satisfy us in the morning with your loving kindness, that we may rejoice and be glad all our days."],
    [19, 143, 8, "Cause me to hear your loving kindness in the morning, for I trust in you. Cause me to know the way in which I should walk, for I lift up my soul to you."],
    [23, 26, 3, "You will keep whoever's mind is steadfast in perfect peace, because he trusts in you."],
    [19, 5, 3, "Yahweh, in the morning you shall hear my voice. In the morning I will lay my requests before you, and will watch expectantly."],
    [43, 14, 27, "Peace I leave with you. My peace I give to you; not as the world gives, give I to you. Don't let your heart be troubled, neither let it be fearful."],
    [62, 4, 19, "We love him, because he first loved us."],
    [19, 100, 4, "Enter into his gates with thanksgiving, and into his courts with praise. Give thanks to him, and bless his name."],
    [19, 100, 5, "For Yahweh is good. His loving kindness endures forever, his faithfulness to all generations."],
    [60, 5, 7, "casting all your worries on him, because he cares for you."],
    [58, 11, 1, "Now faith is assurance of things hoped for, proof of things not seen."],
    [45, 12, 12, "rejoicing in hope; enduring in troubles; continuing steadfastly in prayer;"],
    [48, 6, 9, "Let us not be weary in doing good, for we will reap in due season, if we don't give up."],
    [19, 27, 1, "Yahweh is my light and my salvation. Whom shall I fear? Yahweh is the strength of my life. Of whom shall I be afraid?"],
    [23, 43, 19, "Behold, I will do a new thing. It springs out now. Don't you know it? I will even make a way in the wilderness, and rivers in the desert."],
    [33, 6, 8, "He has shown you, O man, what is good. What does Yahweh require of you, but to act justly, to love mercy, and to walk humbly with your God?"],
    [19, 34, 8, "Oh taste and see that Yahweh is good. Blessed is the man who takes refuge in him."],
    [43, 3, 16, "For God so loved the world, that he gave his one and only Son, that whoever believes in him should not perish, but have eternal life."],
    [19, 19, 14, "Let the words of my mouth and the meditation of my heart be acceptable in your sight, Yahweh, my rock, and my redeemer."],
    [45, 5, 8, "But God commends his own love toward us, in that while we were yet sinners, Christ died for us."],
    [19, 55, 22, "Cast your burden on Yahweh, and he will sustain you. He will never allow the righteous to be moved."],
    [51, 3, 15, "And let the peace of God rule in your hearts, to which also you were called in one body; and be thankful."],
    [19, 30, 5, "Weeping may stay for the night, but joy comes in the morning."],
    [49, 2, 10, "For we are his workmanship, created in Christ Jesus for good works, which God prepared before that we would walk in them."],
    [40, 5, 16, "Even so, let your light shine before men; that they may see your good works, and glorify your Father who is in heaven."],
    [19, 139, 14, "I will give thanks to you, for I am fearfully and wonderfully made. Your works are wonderful. My soul knows that very well."],
    [23, 43, 2, "When you pass through the waters, I will be with you; and through the rivers, they will not overflow you. When you walk through the fire, you will not be burned, and flame will not scorch you."],
    [5, 31, 8, "Yahweh himself is who goes before you. He will be with you. He will not fail you nor forsake you. Don't be afraid. Don't be discouraged."],
    [19, 91, 1, "He who dwells in the secret place of the Most High will rest in the shadow of the Almighty."],
    [19, 91, 2, "I will say of Yahweh, \"He is my refuge and my fortress; my God, in whom I trust.\""],
    [58, 12, 1, "Therefore let us also, seeing we are surrounded by so great a cloud of witnesses, lay aside every weight and the sin which so easily entangles us, and let us run with patience the race that is set before us,"],
    [45, 8, 38, "For I am persuaded that neither death, nor life, nor angels, nor principalities, nor things present, nor things to come, nor powers,"],
    [20, 16, 3, "Commit your deeds to Yahweh, and your plans shall succeed."],
    [19, 119, 105, "Your word is a lamp to my feet, and a light for my path."],
    [52, 5, 16, "Rejoice always."],
    [52, 5, 17, "Pray without ceasing."],
    [52, 5, 18, "In everything give thanks, for this is the will of God in Christ Jesus toward you."],
    [19, 28, 7, "Yahweh is my strength and my shield. My heart has trusted in him, and I am helped. Therefore my heart greatly rejoices. With my song I will thank him."]
  ];

  function easterSunday(year) { // Anonymous Gregorian algorithm
    var a = year % 19, b = Math.floor(year / 100), c = year % 100;
    var d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }
  function addDaysUTC(d, n) { return new Date(d.getTime() + n * 86400000); }
  function keyUTC(d) { return ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2); }

  // South African public holidays -> verse [book, chapter, verse, offline text, occasion]
  function holidayVerse(now) {
    var p = tzParts(now), year = +p.year, md = p.month + "-" + p.day;
    var easter = easterSunday(year);
    var goodFriday = keyUTC(addDaysUTC(easter, -2));
    var familyDay = keyUTC(addDaysUTC(easter, 1));
    var H = {
      "01-01": [25, 3, 22, "It is because of Yahweh's loving kindnesses that we are not consumed, because his compassion doesn't fail.", "New Year's Day"],
      "03-21": [48, 3, 28, "There is neither Jew nor Greek, there is neither slave nor free man, there is neither male nor female; for you are all one in Christ Jesus.", "Human Rights Day"],
      "04-27": [43, 8, 36, "If therefore the Son makes you free, you will be free indeed.", "Freedom Day"],
      "05-01": [51, 3, 23, "And whatever you do, work heartily, as for the Lord, and not for men,", "Workers' Day"],
      "06-16": [54, 4, 12, "Let no man despise your youth; but be an example to those who believe, in word, in your way of life, in love, in spirit, in faith, and in purity.", "Youth Day"],
      "08-09": [20, 31, 30, "Charm is deceitful, and beauty is vain; but a woman who fears Yahweh, she shall be praised.", "National Women's Day"],
      "09-24": [19, 133, 1, "See how good and how pleasant it is for brothers to live together in unity!", "Heritage Day"],
      "12-16": [45, 12, 18, "If it is possible, as much as it is up to you, be at peace with all men.", "Day of Reconciliation"],
      "12-25": [42, 2, 11, "For there is born to you today, in David's city, a Savior, who is Christ the Lord.", "Christmas Day"],
      "12-26": [42, 2, 14, "Glory to God in the highest, on earth peace, good will toward men.", "Day of Goodwill"]
    };
    H[goodFriday] = [23, 53, 5, "But he was pierced for our transgressions. He was crushed for our iniquities. The punishment that brought our peace was on him; and by his wounds we are healed.", "Good Friday"];
    H[familyDay] = [19, 118, 24, "This is the day which Yahweh has made. We will rejoice and be glad in it!", "Family Day"];
    return H[md] || null;
  }

  function showVerse(text, ref, occasion) {
    $("verse-text").textContent = String(text).trim();
    $("verse-ref").textContent = "— " + ref;
    $("verse-occasion").textContent = occasion || "";
  }

  function refreshVerse() {
    var now = new Date();
    var hol = holidayVerse(now);
    var pick = hol || DAILY_VERSES[(dayOfYear(now) - 1) % DAILY_VERSES.length];
    var occasion = hol ? hol[4] : "";
    var book = pick[0], ch = pick[1], vs = pick[2];
    var cacheKey = "hd_verse_" + ymd(now);
    try { var cached = JSON.parse(localStorage.getItem(cacheKey) || "null"); if (cached) { showVerse(cached.text, cached.ref, cached.occasion); return Promise.resolve(); } } catch (e) {}
    showVerse(pick[3], "", occasion); // offline fallback immediately; refined by the live fetch
    var url = "https://api.getbible.net/v2/" + encodeURIComponent(CFG.bibleTranslation) + "/" + book + "/" + ch + ".json";
    return fetchJson(url, 15000).then(function (data) {
      var v = (data.verses || []).filter(function (x) { return +x.verse === vs; })[0];
      if (!v) throw new Error("verse not found");
      var ref = v.name + " (" + (data.abbreviation || CFG.bibleTranslation).toUpperCase() + ")";
      showVerse(v.text, ref, occasion);
      try { localStorage.setItem(cacheKey, JSON.stringify({ text: v.text, ref: ref, occasion: occasion })); } catch (e) {}
    }).catch(function () {
      showVerse(pick[3], "Book " + book + " " + ch + ":" + vs, occasion);
      $("verse-ref").textContent = "— " + ch + ":" + vs;
    });
  }

  /* ---------- Lynn's commute ---------- */
  function hm(mins) { var h = Math.floor(mins / 60), m = Math.round(mins % 60); return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }
  function arriveMinutes() { var a = String(CFG.arriveBy).split(":"); return (+a[0]) * 60 + (+a[1] || 0); }

  function originNow() {
    var f = state.feed || {};
    return SETTINGS.origin || (f.commute && f.commute.origin) || CFG.origin;
  }
  function tomtomNow() {
    var f = state.feed || {};
    return SETTINGS.tomtomKey || (f.commute && f.commute.tomtomKey) || "";
  }

  var mapOrigin = null;
  function updateMap() {
    var o = originNow();
    if (o === mapOrigin) return;
    mapOrigin = o;
    $("map").src = "https://www.google.com/maps?saddr=" + encodeURIComponent(o) +
      "&daddr=" + encodeURIComponent(CFG.destination) + "&dirflg=d&output=embed";
  }

  function setPill(level, label) {
    var p = $("traffic-pill");
    p.className = "pill pill-" + level;
    p.textContent = label;
  }

  function showEta(etaMin, delayMin, source) {
    var leave = arriveMinutes() - etaMin - (+CFG.bufferMinutes || 0);
    $("eta").textContent = Math.round(etaMin) + " min";
    $("leaveby").textContent = hm(leave);
    if (delayMin == null) setPill("unknown", "Traffic —");
    else if (delayMin < 5) setPill("light", "Light traffic");
    else if (delayMin < 12) setPill("moderate", "Moderate traffic");
    else setPill("heavy", "Heavy traffic");
    return source;
  }

  function geocode(addr, key) {
    var ck = "hd_geo_" + addr;
    var cached = lsGet(ck);
    if (cached) return Promise.resolve(JSON.parse(cached));
    return fetchJson("https://api.tomtom.com/search/2/geocode/" + encodeURIComponent(addr) + ".json?limit=1&countrySet=ZA&key=" + encodeURIComponent(key))
      .then(function (d) {
        var r = d.results && d.results[0];
        if (!r) throw new Error("geocode failed");
        var pos = { lat: r.position.lat, lon: r.position.lon };
        lsSet(ck, JSON.stringify(pos));
        return pos;
      });
  }

  function updateCommute() {
    updateMap();
    var key = tomtomNow();
    if (!key) {
      var t = +CFG.typicalDriveMinutes;
      $("eta").textContent = "~" + t + " min";
      $("leaveby").textContent = "~" + hm(arriveMinutes() - t - (+CFG.bufferMinutes || 0));
      setPill("unknown", "Typical traffic");
      $("commute-note").textContent = "Typical estimate only. Add a free TomTom key (#tomtom=<key>) for the live traffic ETA and leave-by time.";
      return Promise.resolve();
    }
    var o = originNow();
    return Promise.all([geocode(o, key), geocode(CFG.destination, key)]).then(function (pts) {
      var url = "https://api.tomtom.com/routing/1/calculateRoute/" +
        pts[0].lat + "," + pts[0].lon + ":" + pts[1].lat + "," + pts[1].lon +
        "/json?traffic=true&travelMode=car&routeType=fastest&computeTravelTimeFor=all&key=" + encodeURIComponent(key);
      return fetchJson(url, 15000);
    }).then(function (d) {
      var s = d.routes[0].summary;
      var eta = s.travelTimeInSeconds / 60;
      var noTraffic = (s.noTrafficTravelTimeInSeconds != null ? s.noTrafficTravelTimeInSeconds : s.travelTimeInSeconds) / 60;
      var delay = s.trafficDelayInSeconds != null ? s.trafficDelayInSeconds / 60 : Math.max(0, eta - noTraffic);
      showEta(eta, delay, "tomtom");
      var p = tzParts(new Date());
      $("commute-note").textContent = "Live traffic via TomTom at " + p.hour + ":" + p.minute +
        (delay >= 1 ? " · +" + Math.round(delay) + " min delay" : "") + " · includes " + CFG.bufferMinutes + " min buffer";
    }).catch(function (err) {
      var t = +CFG.typicalDriveMinutes;
      $("eta").textContent = "~" + t + " min";
      $("leaveby").textContent = "~" + hm(arriveMinutes() - t - (+CFG.bufferMinutes || 0));
      setPill("unknown", "Live ETA unavailable");
      $("commute-note").textContent = "Could not get live traffic (" + err.message + "). Showing typical estimate.";
    });
  }

  /* ---------- Recipe recommendation (TheMealDB, free) ---------- */
  var FALLBACK_RECIPES = [
    { title: "Chicken Stir-Fry", meta: "Chicken · Quick", ingredients: ["Chicken breast", "Mixed vegetables", "Soy sauce", "Garlic", "Rice", "Oil"] },
    { title: "Beef Mince Bobotie", meta: "Beef · South African", ingredients: ["Beef mince", "Onion", "Curry powder", "Bread", "Milk", "Egg", "Chutney"] },
    { title: "Creamy Chicken Pasta", meta: "Chicken · Pasta", ingredients: ["Chicken", "Pasta", "Cream", "Garlic", "Parmesan", "Mushrooms"] },
    { title: "Vegetable Curry", meta: "Vegetarian", ingredients: ["Potatoes", "Carrots", "Peas", "Onion", "Curry powder", "Coconut milk", "Rice"] },
    { title: "Fish and Roast Veg", meta: "Fish · Healthy", ingredients: ["Hake fillets", "Baby potatoes", "Peppers", "Lemon", "Olive oil"] },
    { title: "Boerewors Rolls", meta: "South African · Braai", ingredients: ["Boerewors", "Rolls", "Onions", "Tomato relish"] },
    { title: "Lamb Chops with Mash", meta: "Lamb", ingredients: ["Lamb chops", "Potatoes", "Butter", "Milk", "Rosemary"] },
    { title: "Breakfast Egg Muffins", meta: "Breakfast", ingredients: ["Eggs", "Cheese", "Spinach", "Peppers", "Milk"] }
  ];
  var INGREDIENT_WORDS = ["chicken", "beef", "mince", "pork", "lamb", "fish", "hake", "salmon", "prawns", "egg", "eggs", "pasta", "rice",
    "potato", "potatoes", "tomato", "tomatoes", "mushroom", "mushrooms", "cheese", "spinach", "broccoli", "pumpkin", "butternut",
    "sausage", "bacon", "beans", "lentils", "chickpeas", "pepper", "peppers", "onion", "onions", "carrot", "carrots"];
  var WORD_TO_MEALDB = { mince: "beef", eggs: "egg", potatoes: "potatoes", potato: "potatoes", tomatoes: "tomatoes", tomato: "tomatoes",
    mushrooms: "mushrooms", mushroom: "mushrooms", peppers: "red pepper", pepper: "red pepper", onions: "onion", carrots: "carrots", carrot: "carrots", hake: "haddock" };

  function groceryIngredients() {
    var found = [];
    (state.groceries || []).forEach(function (g) {
      var words = String(g).toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/);
      words.forEach(function (w) { if (INGREDIENT_WORDS.indexOf(w) >= 0 && found.indexOf(w) < 0) found.push(w); });
    });
    return found;
  }

  function mealIngredients(m) {
    var out = [];
    for (var i = 1; i <= 20; i++) {
      var ing = (m["strIngredient" + i] || "").trim();
      var meas = (m["strMeasure" + i] || "").trim();
      if (ing) out.push((meas ? meas + " " : "") + ing);
    }
    return out;
  }

  function showRecipe(r, matchLabel) {
    $("recipe-title").textContent = r.title;
    $("recipe-meta").textContent = r.meta || "";
    $("recipe-match").textContent = matchLabel === "Offline pick" ? matchLabel : "";
    var img = $("recipe-img");
    if (r.thumb) { img.src = r.thumb + "/preview"; img.hidden = false; img.alt = r.title; } else { img.hidden = true; img.removeAttribute("src"); }
    var ul = $("recipe-ingredients"); clear(ul);
    (r.ingredients || []).slice(0, 8).forEach(function (x) { ul.appendChild(el("li", "", x)); });
  }

  var recipeRun = 0;
  function renderRecipe() {
    var run = ++recipeRun;
    var today = ymd(new Date());
    var cacheKey = "hd_recipe_" + today + "_" + hashStr((state.groceries || []).join("|"));
    try { var cached = JSON.parse(localStorage.getItem(cacheKey) || "null"); if (cached) { showRecipe(cached, cached.match); return Promise.resolve(); } } catch (e) {}

    var seed = hashStr(today);
    var matches = groceryIngredients();
    var pickList;
    if (matches.length) {
      var w = matches[seed % matches.length];
      pickList = fetchJson("https://www.themealdb.com/api/json/v1/1/filter.php?i=" + encodeURIComponent(WORD_TO_MEALDB[w] || w), 12000)
        .then(function (d) { return { meals: d.meals || [], match: "Uses: " + w }; });
    } else {
      pickList = Promise.resolve({ meals: [], match: "" });
    }
    return pickList.then(function (res) {
      if (res.meals.length) {
        var m = res.meals[seed % res.meals.length];
        return fetchJson("https://www.themealdb.com/api/json/v1/1/lookup.php?i=" + encodeURIComponent(m.idMeal), 12000)
          .then(function (d) { return { meal: d.meals && d.meals[0], match: res.match }; });
      }
      return fetchJson("https://www.themealdb.com/api/json/v1/1/random.php", 12000)
        .then(function (d) { return { meal: d.meals && d.meals[0], match: "Today's pick" }; });
    }).then(function (res) {
      if (run !== recipeRun) return;
      if (!res.meal) throw new Error("no meal");
      var m = res.meal;
      var r = {
        title: m.strMeal,
        meta: [m.strCategory, m.strArea, res.match && /^Uses/.test(res.match) ? res.match.toLowerCase() : ""].filter(Boolean).join(" · "),
        ingredients: mealIngredients(m),
        thumb: m.strMealThumb || "",
        match: res.match
      };
      showRecipe(r, r.match);
      try { localStorage.setItem(cacheKey, JSON.stringify(r)); } catch (e) {}
    }).catch(function () {
      if (run !== recipeRun) return;
      var r = FALLBACK_RECIPES[seed % FALLBACK_RECIPES.length];
      showRecipe(r, "Offline pick");
    });
  }

  /* ---------- Refresh loop ---------- */
  function refreshAll() {
    return Promise.all([refreshFeed(), refreshVerse()]).then(function () {
      renderRecipe();
      updateCommute();
      var p = tzParts(new Date());
      $("status-updated").textContent = "Updated " + p.hour + ":" + p.minute + " SAST · refreshes every " + CFG.refreshMinutes + " min";
    });
  }

  tickClock();
  setInterval(tickClock, 1000);
  updateMap();
  refreshAll();
  setInterval(refreshAll, Math.max(1, +CFG.refreshMinutes || 10) * 60000);
  // Reload the page fully once a day at ~04:50 SAST so the morning view is always fresh.
  setInterval(function () { var p = tzParts(new Date()); if (p.hour === "04" && p.minute === "50" && p.second === "00") location.reload(); }, 1000);
})();
