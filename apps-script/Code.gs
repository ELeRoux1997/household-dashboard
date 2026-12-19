/**
 * Household Dashboard - Google Apps Script JSON feed
 * Account: estiangi@gmail.com
 *
 * Serves, as JSON, for the TV dashboard (zero Grok Bot usage):
 *   - calendar: events from the "Family" calendar (plus any extras set in Script Properties), today + next 3 days
 *   - todos:    { Estian: [], Lynn: [], Claudette: [], Casey: [] } from the "Household Notes" doc
 *   - groceries: [] from the "Grocery List" section of the same doc
 *   - commute:  { origin, tomtomKey } read from Script Properties (private, never on GitHub)
 *   - notes:    every item INCLUDING done ones, for the mobile editor (edit.html):
 *               { Estian: [{ text, done, key }], ..., Groceries: [...] }
 *   - pinRequired: true if an EDIT_PIN Script Property is set
 *
 * doPost (mobile editor, edit.html) edits the "Household Notes" doc:
 *   POST JSON as text/plain: { action: 'add'|'toggle'|'delete', section, text, key?, done?, pin? }
 *   Optional Script Property EDIT_PIN: if set, every POST must include the same pin.
 *   The mobile editor page: https://eleroux1997.github.io/household-dashboard/edit.html
 *   After changing this file: Deploy -> Manage deployments -> edit (pencil) -> Version: New version -> Deploy.
 *   (Editing the existing deployment keeps the same /exec URL.)
 *
 * Setup (once):
 *   1. https://script.google.com -> New project -> name it "Household Dashboard Feed".
 *   2. Replace the default code with this file. Save.
 *   3. (Optional, recommended) Project Settings -> Script Properties -> Add:
 *        ORIGIN_ADDRESS = <home street address>        (keeps it off the public dashboard code)
 *        TOMTOM_API_KEY = <free TomTom key>            (optional, for the live ETA)
 *      Project Settings -> Time zone: (GMT+02:00) Johannesburg.
 *   4. Deploy -> New deployment -> type "Web app".
 *        Execute as: Me (estiangi@gmail.com)
 *        Who has access: Anyone
 *      Authorise when asked. Copy the Web app URL (ends in /exec).
 *   5. On each TV, open once:
 *        https://eleroux1997.github.io/household-dashboard/#feed=<that /exec URL>
 *
 * Test in a browser: open the /exec URL; you should see JSON.
 * Add ?callback=test for JSONP.
 */

var NOTES_DOC_ID = '1uuLLQXkqwwsQ28YpAWRPKUG3ASt0v034HVKiGFPsOlA'; // "Household Notes"
var TZ = 'Africa/Johannesburg';
var DAYS_AHEAD = 14;
var PEOPLE = ['Estian', 'Lynn', 'Claudette', 'Casey'];
var GROCERY_HEADING = 'grocery list';

function doGet(e) {
  var payload;
  try {
    payload = buildFeed_();
  } catch (err) {
    payload = { error: String(err && err.message ? err.message : err) };
  }
  var json = JSON.stringify(payload);
  var cb = e && e.parameter && e.parameter.callback;
  if (cb && /^[A-Za-z_$][\w$]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function buildFeed_() {
  var props = PropertiesService.getScriptProperties();
  var feed = {
    generatedAt: new Date().toISOString(),
    timezone: TZ,
    calendar: readCalendar_(),
    todos: {},
    groceries: [],
    commute: {
      origin: props.getProperty('ORIGIN_ADDRESS') || '',
      tomtomKey: props.getProperty('TOMTOM_API_KEY') || ''
    }
  };
  var notes = readNotes_();
  feed.todos = notes.todos;
  feed.groceries = notes.groceries;
  // Extra fields for the mobile editor. The TV dashboard ignores them.
  feed.notes = notes.all;
  feed.pinRequired = Boolean((props.getProperty('EDIT_PIN') || '').trim());
  return feed;
}

/* ---------- Calendar ---------- */
function readCalendar_() {
  var now = new Date();
  var startKey = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  var start = parseDay_(startKey);
  var end = new Date(start.getTime() + (DAYS_AHEAD + 1) * 24 * 60 * 60 * 1000);

  var calendars = selectedCalendars_();
  var out = [];
  var seen = {};
  calendars.forEach(function (cal) {
    var name = cal.getName();
    var color = '';
    try { color = cal.getColor(); } catch (ignore) {}
    var events;
    try { events = cal.getEvents(start, end); } catch (ignore) { return; }
    events.forEach(function (ev) {
      var s = ev.getStartTime();
      var en = ev.getEndTime();
      var allDay = ev.isAllDayEvent();
      var dateKey = Utilities.formatDate(s, TZ, 'yyyy-MM-dd');
      // All-day end is exclusive; store the last included day.
      var endKey = Utilities.formatDate(new Date(en.getTime() - (allDay ? 1000 : 0)), TZ, 'yyyy-MM-dd');
      if (endKey < startKey) return;
      var title = ev.getTitle() || '(no title)';
      var dedupe = title + '|' + s.getTime();
      if (seen[dedupe]) return;
      seen[dedupe] = true;
      out.push({
        title: title,
        start: s.toISOString(),
        end: en.toISOString(),
        allDay: allDay,
        dateKey: dateKey,
        endDateKey: endKey,
        calendar: name,
        color: color,
        location: ev.getLocation() || ''
      });
    });
  });
  out.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
  return out;
}

/**
 * Which calendars feed the dashboard.
 * Default: all visible calendars on the account (primary + shared/family + holidays).
 * Optional Script Properties (Project Settings -> Script Properties):
 *   CALENDAR_NAMES = Family,Other calendar name   (comma-separated names; filters to only these)
 *   CALENDAR_IDS   = id1,id2                      (comma-separated calendar IDs, kept private)
 */
function selectedCalendars_() {
  var props = PropertiesService.getScriptProperties();
  var namesProp = (props.getProperty('CALENDAR_NAMES') || '').trim();
  var ids = (props.getProperty('CALENDAR_IDS') || '').split(',').map(function (x) { return x.trim(); }).filter(String);

  var out = [];
  var seen = {};
  function add(cal) { if (cal && !seen[cal.getId()]) { seen[cal.getId()] = true; out.push(cal); } }

  if (namesProp || ids.length) {
    var names = namesProp ? namesProp.split(',').map(function (n) { return n.trim().toLowerCase(); }).filter(String) : [];
    CalendarApp.getAllCalendars().forEach(function (cal) {
      if (names.indexOf(String(cal.getName()).trim().toLowerCase()) >= 0) add(cal);
    });
    ids.forEach(function (id) { try { add(CalendarApp.getCalendarById(id)); } catch (ignore) {} });
    return out;
  }

  try { add(CalendarApp.getDefaultCalendar()); } catch (ignore) {}
  CalendarApp.getAllCalendars().forEach(function (cal) {
    var hidden = false;
    try { hidden = cal.isHidden(); } catch (ignore) {}
    if (!hidden) add(cal);
  });
  return out;
}

function parseDay_(key) {
  // Midnight SAST (UTC+2, no daylight saving) for yyyy-MM-dd.
  return new Date(key + 'T00:00:00+02:00');
}

/* ---------- Household Notes doc ---------- */
function readNotes_() {
  var todos = {};
  PEOPLE.forEach(function (p) { todos[p] = []; });
  var groceries = [];

  var doc = DocumentApp.openById(NOTES_DOC_ID);
  var body = doc.getBody();
  var n = body.getNumChildren();
  var current = null; // 'Estian' | ... | 'grocery' | null

  for (var i = 0; i < n; i++) {
    var child = body.getChild(i);
    var type = child.getType();

    if (type === DocumentApp.ElementType.PARAGRAPH) {
      var para = child.asParagraph();
      var text = para.getText();
      var heading = para.getHeading();
      var isHeading = heading !== DocumentApp.ParagraphHeading.NORMAL || /^\s*#/.test(text);
      if (isHeading) {
        current = sectionFor_(text);
        continue;
      }
      addItem_(text, current, todos, groceries);
    } else if (type === DocumentApp.ElementType.LIST_ITEM) {
      addItem_(child.asListItem().getText(), current, todos, groceries);
    } else if (type === DocumentApp.ElementType.TABLE) {
      var table = child.asTable();
      for (var r = 0; r < table.getNumRows(); r++) {
        var row = table.getRow(r);
        for (var c = 0; c < row.getNumCells(); c++) {
          var cellText = row.getCell(c).getText();
          cellText.split('\n').forEach(function (line) { addItem_(line, current, todos, groceries); });
        }
      }
    }
  }
  return { todos: todos, groceries: groceries, all: notesFromItems_(scanItems_(body)) };
}

function sectionFor_(headingText) {
  var h = String(headingText).replace(/^\s*#+\s*/, '').replace(/[:\s]+$/, '').trim().toLowerCase();
  if (h === GROCERY_HEADING || h === 'groceries') return 'grocery';
  for (var i = 0; i < PEOPLE.length; i++) {
    if (h === PEOPLE[i].toLowerCase()) return PEOPLE[i];
  }
  return null;
}

function addItem_(raw, section, todos, groceries) {
  if (!section) return;
  var t = String(raw || '').replace(/^\s+/, '');
  if (!t) return;
  // Skip instruction lines and placeholders.
  if (/^how to use/i.test(t)) return;
  if (/\(placeholder,? delete me\)/i.test(t)) return;
  // Remove bullet characters typed manually.
  t = t.replace(/^[-*\u2022\u2023\u25E6]\s*/, '');
  // Done markers: "[x] ..." or "x ..." tick or strikethrough marker.
  if (/^\[x\]/i.test(t) || /^\u2611/.test(t) || /^~~.*~~$/.test(t)) return;
  t = t.replace(/^\[\s?\]\s*/, '').replace(/^\u2610\s*/, '').trim();
  if (!t) return;
  if (section === 'grocery') groceries.push(t);
  else if (todos[section]) todos[section].push(t);
}

/* ---------- Mobile editor: write support (edit.html) ---------- */

var EDIT_SECTIONS = ['Estian', 'Lynn', 'Claudette', 'Casey', 'Groceries'];
var MAX_ITEM_LENGTH = 200;

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function editPin_() {
  return (PropertiesService.getScriptProperties().getProperty('EDIT_PIN') || '').trim();
}

function doPost(e) {
  var payload;
  try {
    payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut_({ ok: false, error: 'bad_request' });
  }
  if (!payload || typeof payload !== 'object') return jsonOut_({ ok: false, error: 'bad_request' });

  var pin = editPin_();
  if (pin && String(payload.pin || '').trim() !== pin) {
    return jsonOut_({ ok: false, error: 'pin_required', pinRequired: true });
  }

  var action = String(payload.action || 'read').toLowerCase();
  if (action === 'read') {
    try {
      return jsonOut_({ ok: true, notes: readNotes_().all, pinRequired: Boolean(pin) });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
    }
  }

  var section = normaliseSection_(payload.section);
  if (!section) return jsonOut_({ ok: false, error: 'unknown_section' });
  if (['add', 'toggle', 'delete'].indexOf(action) < 0) return jsonOut_({ ok: false, error: 'unknown_action' });

  var text = cleanNewText_(payload.text);
  if (action === 'add') {
    if (!text) return jsonOut_({ ok: false, error: 'empty_text' });
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return jsonOut_({ ok: false, error: 'busy' });
  try {
    var doc = DocumentApp.openById(NOTES_DOC_ID);
    var result;
    if (action === 'add') result = addNoteItem_(doc.getBody(), section, text);
    else result = editNoteItem_(doc.getBody(), section, payload, action);
    doc.saveAndClose();
    var notes = readNotes_().all;
    var out = { ok: result.ok, notes: notes, pinRequired: Boolean(pin) };
    if (!result.ok) out.error = result.error;
    return jsonOut_(out);
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function normaliseSection_(s) {
  var v = String(s || '').trim().toLowerCase();
  if (v === 'groceries' || v === 'grocery' || v === 'grocery list') return 'grocery';
  for (var i = 0; i < PEOPLE.length; i++) {
    if (v === PEOPLE[i].toLowerCase()) return PEOPLE[i];
  }
  return null;
}

function cleanNewText_(t) {
  t = String(t == null ? '' : t).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Don't let a typed item look like a heading or a done marker.
  t = t.replace(/^#+\s*/, '').replace(/^[-*\u2022\u2023\u25E6]\s*/, '');
  t = t.replace(/^\[\s*[x ]?\s*\]\s*/i, '').replace(/^[\u2610\u2611]\s*/, '').trim();
  if (t.length > MAX_ITEM_LENGTH) t = t.slice(0, MAX_ITEM_LENGTH).trim();
  return t;
}

function isHeadingPara_(el) {
  if (el.getType() !== DocumentApp.ElementType.PARAGRAPH) return false;
  var p = el.asParagraph();
  return p.getHeading() !== DocumentApp.ParagraphHeading.NORMAL || /^\s*#/.test(p.getText());
}

/** Classifies one line of text the same way the TV feed does. Returns null if it is not an item. */
function classifyLine_(raw) {
  var t = String(raw || '').replace(/^\s+/, '');
  if (!t) return null;
  if (/^how to use/i.test(t)) return null;
  var lead = (String(raw).match(/^\s*/) || [''])[0];
  var body = t;
  var bullet = body.match(/^[-*\u2022\u2023\u25E6]\s*/);
  var prefix = lead + (bullet ? bullet[0] : '');
  body = bullet ? body.slice(bullet[0].length) : body;
  var placeholder = /\(placeholder,? delete me\)/i.test(body);
  var done = false;
  var text;
  var m;
  if ((m = body.match(/^\[x\]\s*/i))) { done = true; text = body.slice(m[0].length); }
  else if ((m = body.match(/^\u2611\s*/))) { done = true; text = body.slice(m[0].length); }
  else if (/^~~.*~~$/.test(body.trim())) { done = true; text = body.trim().replace(/^~~/, '').replace(/~~$/, ''); }
  else { text = body.replace(/^\[\s?\]\s*/, '').replace(/^\u2610\s*/, ''); }
  text = text.trim();
  if (!text) return null;
  return { text: text, done: done, placeholder: placeholder, prefix: prefix };
}

function keyFor_(section, info) {
  var s = section + '|' + (info.done ? 1 : 0) + '|' + info.text;
  var h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * Walks the doc body and returns every editable item line in document order:
 * { section, kind: 'list'|'para'|'cell', el, paraIndex?, info }
 */
function scanItems_(body) {
  var out = [];
  var current = null;
  var n = body.getNumChildren();
  for (var i = 0; i < n; i++) {
    var child = body.getChild(i);
    var type = child.getType();
    if (type === DocumentApp.ElementType.PARAGRAPH) {
      if (isHeadingPara_(child)) { current = sectionFor_(child.asParagraph().getText()); continue; }
      if (!current) continue;
      var info = classifyLine_(child.asParagraph().getText());
      if (info) out.push({ section: current, kind: 'para', el: child, info: info });
    } else if (type === DocumentApp.ElementType.LIST_ITEM) {
      if (!current) continue;
      var li = classifyLine_(child.asListItem().getText());
      if (li) out.push({ section: current, kind: 'list', el: child, info: li });
    } else if (type === DocumentApp.ElementType.TABLE) {
      if (!current) continue;
      var table = child.asTable();
      for (var r = 0; r < table.getNumRows(); r++) {
        var row = table.getRow(r);
        for (var c = 0; c < row.getNumCells(); c++) {
          var cell = row.getCell(c);
          for (var p = 0; p < cell.getNumChildren(); p++) {
            var cp = cell.getChild(p);
            if (cp.getType() !== DocumentApp.ElementType.PARAGRAPH && cp.getType() !== DocumentApp.ElementType.LIST_ITEM) continue;
            var ct = cp.getType() === DocumentApp.ElementType.LIST_ITEM ? cp.asListItem().getText() : cp.asParagraph().getText();
            // The reader splits cell text on newlines; mirror that per paragraph here.
            var ci = classifyLine_(ct);
            if (ci) out.push({ section: current, kind: 'cell', el: cp, info: ci });
          }
        }
      }
    }
  }
  return out;
}

function notesFromItems_(items) {
  var all = {};
  EDIT_SECTIONS.forEach(function (s) { all[s] = []; });
  items.forEach(function (it) {
    var name = it.section === 'grocery' ? 'Groceries' : it.section;
    if (!all[name]) return;
    all[name].push({ text: it.info.text, done: it.info.done, placeholder: it.info.placeholder, key: keyFor_(it.section, it.info) });
  });
  return all;
}

function findHeadingIndex_(body, section) {
  for (var i = 0; i < body.getNumChildren(); i++) {
    var ch = body.getChild(i);
    if (isHeadingPara_(ch) && sectionFor_(ch.asParagraph().getText()) === section) return i;
  }
  return -1;
}

function addNoteItem_(body, section, text) {
  var h = findHeadingIndex_(body, section);
  if (h < 0) return { ok: false, error: 'section_not_found' };
  var n = body.getNumChildren();
  var end = n; // first child index after the section
  for (var i = h + 1; i < n; i++) {
    if (isHeadingPara_(body.getChild(i))) { end = i; break; }
  }
  // Insert after the last real item / paragraph of the section, before trailing blank lines.
  var insertAt = end;
  var sample = null;
  var lastContent = h;
  for (var j = h + 1; j < end; j++) {
    var ch = body.getChild(j);
    var t = ch.getType();
    if (t === DocumentApp.ElementType.LIST_ITEM) {
      if (!sample) sample = ch.asListItem();
      if (ch.asListItem().getText().trim()) lastContent = j;
    } else if (t === DocumentApp.ElementType.PARAGRAPH) {
      if (ch.asParagraph().getText().trim()) lastContent = j;
    } else {
      lastContent = j;
    }
  }
  insertAt = lastContent + 1;

  // If the section's items are plain paragraphs (typed "- item" lines), add a paragraph in the same style.
  var samplePara = null;
  if (!sample && lastContent > h && body.getChild(lastContent).getType() === DocumentApp.ElementType.PARAGRAPH) {
    samplePara = body.getChild(lastContent).asParagraph();
  }
  if (samplePara) {
    var ptext = samplePara.getText();
    var bm = ptext.match(/^\s*[-*\u2022\u2023\u25E6]\s*/);
    var p = insertAt >= body.getNumChildren() ? body.appendParagraph('') : body.insertParagraph(insertAt, '');
    try { p.setAttributes(samplePara.getAttributes()); } catch (ignore) {}
    p.setHeading(DocumentApp.ParagraphHeading.NORMAL);
    p.setText((bm ? bm[0] : '') + text);
    return { ok: true };
  }

  var li = insertAt >= body.getNumChildren() ? body.appendListItem(text) : body.insertListItem(insertAt, text);
  try {
    if (sample) {
      // Continue the same list so the bullet style matches.
      var listId = sample.getListId();
      if (listId) li.setListId(sample);
      li.setGlyphType(sample.getGlyphType());
      li.setNestingLevel(sample.getNestingLevel());
    } else {
      li.setGlyphType(DocumentApp.GlyphType.BULLET);
    }
  } catch (ignore) {}
  li.setText(text);
  return { ok: true };
}

function editNoteItem_(body, section, payload, action) {
  var items = scanItems_(body).filter(function (it) { return it.section === section; });
  var target = null;
  var wantText = payload.text == null ? null : String(payload.text).trim();
  var wantDone = typeof payload.done === 'boolean' ? payload.done : null;

  if (payload.key) {
    var byKey = items.filter(function (it) {
      return keyFor_(section, it.info) === String(payload.key) &&
        (wantText == null || it.info.text === wantText);
    });
    if (byKey.length) target = byKey[0];
  }
  if (!target && wantText != null) {
    var byText = items.filter(function (it) {
      return it.info.text === wantText && (wantDone == null || it.info.done === wantDone);
    });
    if (byText.length) target = byText[0];
  }
  if (!target) return { ok: false, error: 'not_found' };

  if (action === 'delete') {
    return removeItem_(body, target);
  }

  // toggle: payload.done is the item's CURRENT state as the editor saw it (optional).
  // payload.setDone, if given, is the desired state.
  var makeDone = !target.info.done;
  if (typeof payload.setDone === 'boolean') makeDone = payload.setDone;
  setItemText_(target, target.info.prefix + (makeDone ? '[x] ' : '') + target.info.text);
  return { ok: true };
}

function setItemText_(target, newText) {
  var el = target.el;
  if (el.getType() === DocumentApp.ElementType.LIST_ITEM) el.asListItem().setText(newText);
  else el.asParagraph().setText(newText);
}

function removeItem_(body, target) {
  var el = target.el;
  if (target.kind === 'cell') {
    // Keep the table structure: clear the paragraph instead of removing cells.
    setItemText_(target, '');
    return { ok: true };
  }
  var parent = el.getParent();
  if (parent.getType() === DocumentApp.ElementType.BODY_SECTION && parent.getNumChildren() <= 1) {
    setItemText_(target, '');
    return { ok: true };
  }
  try {
    el.removeFromParent();
  } catch (err) {
    setItemText_(target, '');
  }
  return { ok: true };
}
