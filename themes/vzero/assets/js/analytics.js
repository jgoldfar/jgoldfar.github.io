/*
 * Google Analytics 4 loader. Replaces Hugo's built-in inline snippet so
 * pages carry no inline script (required by the Content-Security-Policy in
 * layouts/_partials/csp.html) and so opted-out visitors never contact Google.
 *
 * This file is a Hugo template (resources.ExecuteAsTemplate in
 * layouts/_partials/analytics.html). It reads, from hugo.toml:
 *   services.googleAnalytics.ID
 *   privacy.googleAnalytics.respectDoNotTrack – when true, visitors whose
 *     browser sends Global Privacy Control or Do Not Track are not tracked
 *     and gtag.js is never downloaded.
 * Keep content/about/privacy.md in sync with this behaviour.
 */
(function () {
  "use strict";
  var id = {{ site.Config.Services.GoogleAnalytics.ID | jsonify }};
  {{- if site.Config.Privacy.GoogleAnalytics.RespectDoNotTrack }}
  var nav = window.navigator;
  if (nav.globalPrivacyControl === true || nav.doNotTrack === "1" || window.doNotTrack === "1") {
    return;
  }
  {{- end }}
  // Google's standard gtag bootstrap: queue commands until gtag.js loads.
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  window.gtag("config", id);

  var script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
  document.head.appendChild(script);
})();
