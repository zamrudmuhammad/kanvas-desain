/**
 * Motion policy for pages rendered inside the canvas.
 *
 * 1. Pages the agent writes often carry `@media (prefers-reduced-motion: reduce)` rules that
 *    switch every animation off. WebKit follows the macOS "Reduce motion" setting, so on such
 *    a Mac the canvas would never show the motion the agent designed. `prepareFrameHtml`
 *    makes the page see "no preference" instead, so its motion always plays in the canvas.
 * 2. To stay light on CPU and battery, that motion pauses by itself while the app window is
 *    not focused (or hidden) and resumes when it is focused again. `installMotionFocus`
 *    watches the window and tells every preview frame.
 *
 * Pages rendered from source (srcdoc) and live URLs served through the local proxy (which injects
 * the same pause handler) can be reached. Frames on the Design canvas are always paused.
 */

import densityShim from "./densityShim.js?raw";

const MESSAGE_KEY = "__agenera_motion";

/** Frames marked with this attribute stay paused whatever the window focus does (Design canvas). */
export const MOTION_ATTR = "data-motion";

/** Tells one preview frame to pause or resume its motion. */
export function setFrameMotionPaused(frame: HTMLIFrameElement, paused: boolean): void {
  frame.contentWindow?.postMessage({ [MESSAGE_KEY]: true, paused }, "*");
}

/** Runs inside the preview frame, before the page's own scripts. */
const FRAME_SCRIPT = `(function () {
  try {
    var REDUCE = /prefers-reduced-motion\\s*(:\\s*reduce)?\\s*\\)/;
    var nativeMatchMedia = window.matchMedia && window.matchMedia.bind(window);
    if (nativeMatchMedia) {
      window.matchMedia = function (query) {
        var text = String(query);
        if (text.indexOf("prefers-reduced-motion") === -1) return nativeMatchMedia(text);
        var reduce = REDUCE.test(text) && !/no-preference/.test(text);
        var negated = /^\\s*not\\b/.test(text);
        var matches = negated ? reduce : !reduce;
        return {
          matches: matches,
          media: text,
          onchange: null,
          addListener: function () {},
          removeListener: function () {},
          addEventListener: function () {},
          removeEventListener: function () {},
          dispatchEvent: function () { return false; }
        };
      };
    }

    function relax(text) {
      return text
        .replace(/\\(\\s*prefers-reduced-motion\\s*:\\s*reduce\\s*\\)/g, "(min-width: 999999px)")
        .replace(/\\(\\s*prefers-reduced-motion\\s*:\\s*no-preference\\s*\\)/g, "(min-width: 0px)")
        .replace(/\\(\\s*prefers-reduced-motion\\s*\\)/g, "(min-width: 999999px)");
    }
    function relaxSheets() {
      for (var i = 0; i < document.styleSheets.length; i++) {
        var rules;
        try { rules = document.styleSheets[i].cssRules; } catch (e) { continue; }
        for (var j = 0; j < rules.length; j++) {
          var rule = rules[j];
          if (rule.media && rule.media.mediaText && rule.media.mediaText.indexOf("prefers-reduced-motion") !== -1) {
            try { rule.media.mediaText = relax(rule.media.mediaText); } catch (e) {}
          }
        }
      }
    }
    document.addEventListener("DOMContentLoaded", relaxSheets);
    window.addEventListener("load", relaxSheets);

    var styleEl = null;
    var paused = false;
    var heldAnimations = [];
    var heldMedia = [];
    var heldFrames = [];
    var nativeRaf = window.requestAnimationFrame && window.requestAnimationFrame.bind(window);
    var nativeCancelRaf = window.cancelAnimationFrame && window.cancelAnimationFrame.bind(window);
    var fakeId = 1000000000;
    if (nativeRaf) {
      window.requestAnimationFrame = function (cb) {
        if (!paused) return nativeRaf(cb);
        heldFrames.push({ id: ++fakeId, cb: cb });
        return fakeId;
      };
      window.cancelAnimationFrame = function (id) {
        heldFrames = heldFrames.filter(function (f) { return f.id !== id; });
        if (nativeCancelRaf) nativeCancelRaf(id);
      };
    }
    function setPaused(next) {
      if (next === paused) return;
      paused = next;
      if (next) {
        styleEl = document.createElement("style");
        styleEl.textContent = "*, *::before, *::after { animation-play-state: paused !important; }";
        (document.head || document.documentElement).appendChild(styleEl);
        if (document.getAnimations) {
          document.getAnimations().forEach(function (a) {
            var css = (window.CSSAnimation && a instanceof CSSAnimation) || (window.CSSTransition && a instanceof CSSTransition);
            if (!css && a.playState === "running") { a.pause(); heldAnimations.push(a); }
          });
        }
        document.querySelectorAll("video, audio").forEach(function (m) {
          if (!m.paused) { m.pause(); heldMedia.push(m); }
        });
      } else {
        if (styleEl) { styleEl.remove(); styleEl = null; }
        heldAnimations.forEach(function (a) { try { a.play(); } catch (e) {} });
        heldMedia.forEach(function (m) { try { m.play(); } catch (e) {} });
        heldAnimations = [];
        heldMedia = [];
        var queued = heldFrames;
        heldFrames = [];
        queued.forEach(function (f) { nativeRaf(f.cb); });
      }
    }
    window.addEventListener("message", function (event) {
      var data = event.data;
      if (data && data.${MESSAGE_KEY} === true) setPaused(!!data.paused);
    });
    try {
      if (window.parent !== window && !window.parent.document.hasFocus()) {
        document.addEventListener("DOMContentLoaded", function () { setPaused(true); });
      }
    } catch (e) {}
  } catch (e) {}
})();`;

const FRAME_TAG = `<script>${FRAME_SCRIPT}</script>`;

function relaxMediaQueries(html: string): string {
  return html
    .replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/gi, "(min-width: 999999px)")
    .replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/gi, "(min-width: 0px)")
    .replace(/\(\s*prefers-reduced-motion\s*\)/gi, "(min-width: 999999px)");
}

const cache = new Map<string, string>();

/**
 * Returns the html to hand to a preview iframe's `srcDoc`. With `density` above 1 the page zooms its own root, so a frame
 * that is `density` times larger in pixels draws the same layout at that many times the resolution.
 */
export function prepareFrameHtml(html: string, density = 1): string {
  const key = `${density}:${html}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const relaxed = relaxMediaQueries(html);
  const tag =
    density > 1
      ? `<style>html{zoom:${density}}</style>${FRAME_TAG}<script>${densityShim}</script>`
      : FRAME_TAG;
  const head = relaxed.match(/<head[^>]*>/i);
  const start = density > 1 ? `<script>document.addEventListener("DOMContentLoaded",function(){window.__kanvasDensity(${density})})</script>` : "";
  const out = head ? relaxed.replace(head[0], head[0] + tag + start) : tag + start + relaxed;
  if (cache.size >= 20) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  return out;
}

/** Pauses preview motion while the app window is unfocused or hidden. Call once at startup. */
export function installMotionFocus(): void {
  let last: boolean | null = null;
  const broadcast = (paused: boolean) => {
    document.querySelectorAll("iframe").forEach((frame) => {
      if (frame.getAttribute(MOTION_ATTR) === "paused") return;
      setFrameMotionPaused(frame, paused);
    });
  };
  const evaluate = () => {
    // Clicking inside a preview frame fires `blur` on this window although the app keeps
    // focus, so let focus settle first and ask the document.
    window.setTimeout(() => {
      const paused = document.hidden || !document.hasFocus();
      if (paused === last) return;
      last = paused;
      broadcast(paused);
    }, 80);
  };
  window.addEventListener("blur", evaluate);
  window.addEventListener("focus", evaluate);
  document.addEventListener("visibilitychange", evaluate);
}
