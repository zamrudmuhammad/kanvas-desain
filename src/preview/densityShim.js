/**
 * Runs inside a preview frame that is drawn `density` times larger and zooms its root (`html { zoom }`) to keep the page's layout.
 * The page then lays out like it should, but anything tied to the viewport sees a viewport `density` times too wide:
 * `vw`/`vh` units come out `density` times too big, `@media (min-width: …)` and `matchMedia` test the wide viewport,
 * and `innerWidth` reports it. This script divides all of that back so the page lays out as it does in a frame of its own size.
 *
 * Nested iframes need nothing: WebKit's webview (checked in the Tauri app) already carries the root zoom into them and
 * gives them the viewport they asked for, so zooming them again would draw them `density` times too big.
 *
 * Loaded as raw text (`?raw`) by the app, so keep it a plain script.
 */
(function () {
  if (window.__kanvasDensity || typeof WeakSet !== "function") return;
  var density = 1;
  var unitRe = null;
  var doneRules = new WeakSet();
  var doneDocs = new WeakSet();

  function fixLengths(text) {
    return text.replace(unitRe, "calc($1$2 / " + density + ")");
  }

  function fixMedia(text) {
    if (!/width|height/.test(text)) return text;
    return text.replace(/(\d*\.?\d+)(px|em|rem)\b/g, function (_, n, unit) {
      return parseFloat(n) * density + unit;
    });
  }

  function fixRules(rules) {
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (rule.styleSheet) fixSheet(rule.styleSheet);
      if (rule.cssRules && rule.cssRules.length) {
        if (rule.media && !doneRules.has(rule)) {
          doneRules.add(rule);
          try {
            rule.media.mediaText = fixMedia(rule.media.mediaText);
          } catch (e) {}
        }
        fixRules(rule.cssRules);
      }
      if (rule.style && !doneRules.has(rule)) {
        doneRules.add(rule);
        var text = rule.style.cssText;
        if (text.search(unitRe) !== -1) rule.style.cssText = fixLengths(text);
      }
    }
  }

  function fixSheet(sheet) {
    try {
      fixRules(sheet.cssRules);
    } catch (e) {
      // Cross-origin stylesheets cannot be read.
    }
  }

  function scaleViewportSize(win, name) {
    var owner = win;
    var desc;
    while (owner && !(desc = Object.getOwnPropertyDescriptor(owner, name))) owner = Object.getPrototypeOf(owner);
    if (!desc) return;
    var read = desc.get
      ? function () {
          return desc.get.call(win);
        }
      : function () {
          return desc.value;
        };
    try {
      Object.defineProperty(win, name, {
        configurable: true,
        enumerable: true,
        get: function () {
          return Math.round(read() / density);
        },
      });
    } catch (e) {}
  }

  function run(win) {
    var doc = win.document;
    for (var i = 0; i < doc.styleSheets.length; i++) fixSheet(doc.styleSheets[i]);
    var adopted = doc.adoptedStyleSheets || [];
    for (var j = 0; j < adopted.length; j++) fixSheet(adopted[j]);
    var nodes = doc.querySelectorAll("[style]");
    for (var k = 0; k < nodes.length; k++) {
      var text = nodes[k].getAttribute("style");
      if (text.search(unitRe) !== -1) nodes[k].setAttribute("style", fixLengths(text));
    }
  }

  function apply(win) {
    var doc;
    try {
      doc = win && win.document;
    } catch (e) {
      return;
    }
    if (!doc || !doc.documentElement || doneDocs.has(doc)) return;
    doneDocs.add(doc);

    var nativeMatchMedia = win.matchMedia && win.matchMedia.bind(win);
    if (nativeMatchMedia) {
      win.matchMedia = function (query) {
        return nativeMatchMedia(fixMedia(String(query)));
      };
    }
    scaleViewportSize(win, "innerWidth");
    scaleViewportSize(win, "innerHeight");

    run(win);
    var timer = 0;
    new win.MutationObserver(function () {
      if (timer) return;
      timer = win.setTimeout(function () {
        timer = 0;
        run(win);
      }, 100);
    }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    win.dispatchEvent(new win.Event("resize"));
  }

  window.__kanvasDensity = function (value) {
    if (!(value > 1) || unitRe) return;
    density = value;
    unitRe = new RegExp(
      "(?<![\\w.])(-?(?:\\d+\\.?\\d*|\\.\\d+))([sld]?(?:vw|vh|vmin|vmax|vi|vb))(?![\\w-])(?!\\s*/\\s*" + density + "(?![\\d.]))",
      "g",
    );
    apply(window);
  };
})();
