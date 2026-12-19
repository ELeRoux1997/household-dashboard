/* Household Dashboard - public configuration.
   PRIVACY: this file is published on GitHub Pages. Never put the street address,
   API keys or the private Apps Script URL here.
   Private values are supplied at runtime instead, via the URL:
     https://<user>.github.io/household-dashboard/#feed=<AppsScriptUrl>&tomtom=<TomTomKey>
   (also accepted as ?feed=...&tomtom=...). They are saved in the TV browser's
   localStorage, so the plain URL works afterwards. Add &reset=1 to clear them.
   The Apps Script feed can also supply the origin and TomTom key privately. */
window.HD_CONFIG = {
  feedUrl: "",                 // public default: none (setup notice shown)
  tomtomKey: "",               // public default: none (map + typical baseline shown)
  origin: "Rynfield, Benoni, South Africa",   // suburb-level default only
  destination: "Hoerskool Alberton, Alberton, South Africa",
  arriveBy: "06:30",           // Lynn wants to be at school by 06:30 SAST
  bufferMinutes: 5,            // safety buffer subtracted from the leave-by time
  typicalDriveMinutes: 35,     // rough baseline used only when no live ETA is available
  bibleTranslation: "web",     // getBible v2 English translation (World English Bible)
  refreshMinutes: 10,          // legacy name; used as the slow-refresh interval if slowRefreshMinutes is absent
  feedRefreshMinutes: 1,       // Household Notes / Calendar feed (Apps Script) re-check interval
  slowRefreshMinutes: 10,      // weather, Bible verse, commute traffic
  timezone: "Africa/Johannesburg"
};
