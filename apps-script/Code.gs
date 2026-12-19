/**
 * Household Dashboard - Google Apps Script JSON feed
 * Account: estiangi@gmail.com
 *
 * Serves, as JSON, for the TV dashboard (zero Grok Bot usage):
 *   - calendar: events from the "Family" calendar (plus any extras set in Script Properties), today + next 3 days
 *   - todos:    { Estian: [], Lynn: [], Claudette: [], Casey: [] } from the "Household Notes" doc
 *   - groceries: [] from the "Grocery List" section of the same doc
 *   - commute:  { origin, tomtomKey } read from Script Properties (private, never on GitHub)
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
var DAYS_AHEAD = 3;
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
 * Default: only the calendar named "Family".
 * Optional Script Properties (Project Settings -> Script Properties):
 *   CALENDAR_NAMES = Family,Other calendar name   (comma-separated names; replaces the default)
 *   CALENDAR_IDS   = id1,id2                      (comma-separated calendar IDs, kept private)
 *   INCLUDE_PRIMARY = true                        (also include the main estiangi calendar)
 */
var DEFAULT_CALENDAR_NAMES = ['Family'];

function selectedCalendars_() {
  var props = PropertiesService.getScriptProperties();
  var namesProp = (props.getProperty('CALENDAR_NAMES') || '').trim();
  var names = namesProp ? namesProp.split(',') : DEFAULT_CALENDAR_NAMES.slice();
  names = names.map(function (n) { return n.trim().toLowerCase(); }).filter(String);
  var ids = (props.getProperty('CALENDAR_IDS') || '').split(',').map(function (x) { return x.trim(); }).filter(String);
  var includePrimary = String(props.getProperty('INCLUDE_PRIMARY') || '').toLowerCase() === 'true';

  var out = [];
  var seen = {};
  function add(cal) { if (cal && !seen[cal.getId()]) { seen[cal.getId()] = true; out.push(cal); } }

  CalendarApp.getAllCalendars().forEach(function (cal) {
    if (names.indexOf(String(cal.getName()).trim().toLowerCase()) >= 0) add(cal);
  });
  ids.forEach(function (id) { try { add(CalendarApp.getCalendarById(id)); } catch (ignore) {} });
  if (includePrimary) { try { add(CalendarApp.getDefaultCalendar()); } catch (ignore) {} }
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
  return { todos: todos, groceries: groceries };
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
