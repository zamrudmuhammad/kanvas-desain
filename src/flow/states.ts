/**
 * States: what a page looks like in a situation (a menu open, loading, empty, an error, a success message, a tab selected),
 * written in the page's own html and css, and called from the prototype. A state is one value of `data-state` on <body>; the
 * page styles each with plain css (`body[data-state="loading"] .list { opacity: .4 }`) and the app gives it the way to be set,
 * so an agent never writes script for it:
 *
 *   <button data-set-state="menu-open">      sets the state
 *   <button data-toggle-state="menu-open">   toggles between that state and the default one
 *   <a href="#empty">                        sets the state `empty` (a hash that is no element's id)
 *   <a href="orders.html#empty">             opens that page already in that state
 *
 * Live Web runs it (it is a real, interactive page there). The Design canvas photographs the page as it opens, in its default state.
 */

const RUNTIME = `(function(){
  var DEFAULT = "default";
  function set(value){
    var body = document.body;
    if (!body) return;
    var next = value || DEFAULT;
    if (body.getAttribute("data-state") === next) return;
    body.setAttribute("data-state", next);
    window.dispatchEvent(new CustomEvent("kanvas:state", { detail: next }));
  }
  function fromHash(){
    var id = decodeURIComponent((location.hash || "").slice(1));
    if (id && !document.getElementById(id)) set(id);
  }
  document.addEventListener("click", function(event){
    var el = event.target && event.target.closest && event.target.closest("[data-set-state],[data-toggle-state],a[href^='#']");
    if (!el) return;
    if (el.hasAttribute("data-set-state")) { set(el.getAttribute("data-set-state")); event.preventDefault(); return; }
    if (el.hasAttribute("data-toggle-state")) {
      var wanted = el.getAttribute("data-toggle-state");
      set(document.body.getAttribute("data-state") === wanted ? DEFAULT : wanted);
      event.preventDefault();
      return;
    }
    var id = (el.getAttribute("href") || "").slice(1);
    if (id && !document.getElementById(id)) { set(id); event.preventDefault(); }
  });
  window.addEventListener("hashchange", fromHash);
  window.addEventListener("message", function(event){
    var data = event.data;
    if (data && typeof data === "object" && typeof data.kanvasState === "string") set(data.kanvasState);
  });
  function start(){ if (!document.body.hasAttribute("data-state")) document.body.setAttribute("data-state", DEFAULT); fromHash(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();`;

const TAG = `<script data-kanvas-states>${RUNTIME}</script>`;

/** The page with the state runtime in it (for the live preview: the pictures on the canvas are made without it). */
export function withStateRuntime(html: string): string {
  if (html.includes("data-kanvas-states")) return html;
  const head = html.match(/<head[^>]*>/i);
  return head ? html.replace(head[0], head[0] + TAG) : TAG + html;
}

/** The state a link asks for: the part after `#` of a link to a page (`orders.html#empty`), or undefined when it asks for none. */
export function stateOfLink(href: string): string | undefined {
  const hash = href.split("#")[1];
  return hash ? decodeURIComponent(hash) : undefined;
}
