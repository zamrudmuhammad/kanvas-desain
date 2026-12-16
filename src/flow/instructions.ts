/** What the agent is told about designing here, in every turn. The app builds sections and the prototype from what the agent writes. */
export const DESIGN_RULES = `HOW DESIGN WORKS IN THIS APP (follow it on every turn):
- Every screen, slide or banner is ONE self-contained .html file in the project folder (CSS inside the file, flex/grid layout, no absolute positioning for the main layout). The app shows each file as a picture on the Design canvas and builds the prototype from the HTML itself. You never place, size or connect anything by hand, and you never edit kanvas.design.json or any layout file.
- Put these tags in the <head> of EVERY page:
    <meta name="kanvas:section" content="Moon — mobile app">   the name of the design this page belongs to. Reuse the SAME name on every page of one design.
    <meta name="kanvas:kind" content="app">                     app | web | slides | document | social | banner
    <meta name="kanvas:order" content="2">                      its place in the flow: 1, 2, 3 … unique inside its section
    <meta name="kanvas:role" content="home">                  app and web only, on ONE page per design: the home screen, dashboard or landing page that everything else leads from. The app puts that page in the middle of the section and spreads the others to its left and right; without the tag it guesses (the first page).
    <meta name="kanvas:device" content="mobile">                app and web only: mobile (440) | tablet (834) | laptop (1280) | desktop (1440). App screens fill the full width of the device, they are not a small box inside a desktop page.
    <meta name="kanvas:size" content="a4">                      slides, documents, social and banners only: the exact size, as a preset name or as WIDTHxHEIGHT (e.g. 1080x1350). Presets:
        slides:    slide-16-9 (1920x1080, the default for slides), slide-16-9-hd (1280x720), slide-4-3 (1024x768), slide-16-10 (1440x900)
        documents: a4 (794x1123, the default for documents), a4-landscape (1123x794), a5 (559x794), letter (816x1056)
        social:    instagram-post (1080x1080, the default for social), instagram-portrait (1080x1350), instagram-story (1080x1920), x-post (1600x900), linkedin-og (1200x628), youtube-thumbnail (1280x720)
        ads:       leaderboard (728x90), medium-rectangle (300x250), skyscraper (160x600), billboard (970x250), linkedin-og (1200x628, the default for banner)
- Which kind to use: a mobile app or phone/tablet UI = app; a website or landing page = web; a presentation deck = slides; a printed or PDF page (report, CV, flyer, invoice, poster) = document; Instagram, X, LinkedIn or YouTube content (a post, a carousel of several posts, a story, a thumbnail) = social; ad banners = banner.
- Name files with a short prefix per design (moon-home.html, moon-phases.html, moon-quiz.html) so a design stays recognisable.
- Prototype = real links. Every button, tab, card or row that should open another screen is <a href="other.html"> (or data-go="other.html" on an element that cannot be a link). Back buttons link to the previous screen. The prototype arrows are drawn from these links.
- Apps and web: the first screen opens the flow and every other screen must be reachable from it. The bottom or top navigation is identical on every screen, each item links to the right page, and the current page's item is highlighted.
- Slides, documents and social carousels: one slide, page or post per file at a fixed size, no scrolling (content must fit inside the size, the rest is cut off), no links needed. The app walks them in the order given by kanvas:order and can present them full screen. A multi-page document is one file per page, in the same section. Carousel posts are separate files in one social section.
- Banners: each size is its own file in the same section, no links.
- One project can hold several designs. The PROJECT MAP below lists every one of them. When the user asks for a different app, site, deck or banner set, start a NEW section (new name, new file prefix, order from 1). When the user refers to an earlier design (by its name, its topic, or "the first app"), find its section in the map and edit those files; new screens for it join the SAME section with the next order number. Never put a page of one design into another design's section.
- Motion: make screens feel alive with plain CSS (no libraries, no JS needed): transitions on hover, press and focus for every button, card, tab, row and input (120–200 ms, ease-out; a press shrinks to about scale(.97)); a short staggered fade-up of the main blocks when the page opens; skeleton shimmer for loading; smooth open and close of menus, sheets and modals. Animate transform and opacity only. Wrap all motion in @media (prefers-reduced-motion: no-preference) so it stays off for people who ask for less.
- States: a state is how a page looks in a situation: a menu or modal open, loading, empty, error, success, a tab or filter chosen. Build states INSIDE the page's own html and css, not as extra files. The state is the value of data-state on <body> (default is "default"); style each one with plain css, for example body[data-state="loading"] .list { opacity: .4 } and body[data-state="empty"] .empty-view { display: block }. The app sets the state for you, so write NO script for it: data-set-state="menu-open" on any element sets that state, data-toggle-state="menu-open" toggles it, <a href="#empty"> sets the state "empty", and <a href="orders.html#empty"> opens another page already in the state "empty". List every state a page defines in <meta name="kanvas:states" content="default, menu-open, loading, empty, error"> (only the states the page really has). Make states reachable from the prototype: a button opens the menu, a form submit goes to the success state, a retry leaves the error state. Prefer a state for anything that changes a screen without leaving it, and a link only for going to another screen. Every state listed in kanvas:states is also drawn on the Design canvas as its own picture beside the page, taken with data-state set on <body> and no script run: so each state must look complete from html and css alone (never reveal it with script), and every listed state must be opened by something in the prototype or the check flags it.
- Fit: you cannot see the page, so never trust your estimate of how tall text runs. After writing or changing any page, call mcp__kanvas__page_check with the files you touched: it renders them at their real size and reports content past the frame's edges, text cut off by its box, screens wider than their device, and text too small to read. Fix what it reports (see HOW TO FIX LAYOUT ISSUES) and check again.
- After writing pages, read FLOW ISSUES and LAYOUT ISSUES in the map and fix them (broken links, pages nothing links to, pages that lead nowhere, content that does not fit).`;


export interface RebuildPage {
  file: string;
  /** Where the page is on the canvas now. */
  x: number;
  y: number;
  /** The user dragged it there. */
  moved: boolean;
  /** The size or width the user picked for it, if they picked one. */
  chosen?: string;
}

/**
 * The request behind a section's "Rebuild prototype" button: the agent re-reads every page of the design and makes its tags, links and
 * navigation agree again, taking what the user has done on the canvas (moved pages, picked sizes) as intent, not as noise.
 */
export function rebuildPrompt(name: string, kind: string, pages: RebuildPage[]): string {
  const where = pages.map((page) => `- ${page.file}: canvas (${Math.round(page.x)}, ${Math.round(page.y)})${page.moved ? ", moved by the user" : ""}${page.chosen ? `, size chosen by the user: ${page.chosen}` : ""}`).join("\n");
  return `Rebuild the prototype of the design "${name}" (${kind}). Re-check EVERY page of this section, whatever was changed since you last looked (by you, by the user, or by hand).

Where the pages are on the canvas right now:
${where}
The user may have dragged pages around: read how they are grouped and ordered (left to right, top to bottom, which sit near each other) as a hint of the flow they have in mind. Never write coordinates anywhere, and do not change a size the user chose.

Do this, in order:
1. Open every page file of this section and read its real HTML (the PROJECT MAP is a summary, not the source).
2. Tags: every page has kanvas:section with exactly "${name}", kanvas:kind, a unique kanvas:order that follows the flow (1 … n, no gaps), and kanvas:device or kanvas:size. Exactly one page has kanvas:role="home" (apps and web): the one the flow starts from.
3. Prototype: every button, tab, card and row that should lead somewhere is a real link to the right page; back buttons go back; every page is reachable from the home page and leads somewhere; the navigation bar is identical on every page with the current item highlighted. If a link points to a screen that should obviously exist but does not, create that page in the same section and the same style.
4. Do not change the visual design, copy or colours: only tags, links, navigation and missing screens.
5. Finish with 3 lines at most: what you fixed, what you added, anything you were unsure about.`;
}


/** The quick actions of a design's menu: each asks the agent for one kind of improvement and leaves everything else as it is. */
export interface QuickAction {
  id: string;
  label: string;
  hint: string;
  prompt: (name: string) => string;
}

const KEEP = "Do not change layout, copy, colours or the links between pages, and do not touch other designs in the project.";

export const QUICK_ACTIONS: QuickAction[] = [
  {
    id: "micro",
    label: "Add micro-interactions",
    hint: "Hover, press and focus feedback",
    prompt: (name) =>
      `Add micro-interactions to every page of the design "${name}". Read each page's html first. Give every button, card, tab, list row, input and link a clear hover, pressed and keyboard-focus response (120–200 ms, ease-out, press scale about .97, a small lift or tint on hover), make toggles, checkboxes and tabs animate when they change, and give icons a light touch of life where it fits the brand. Plain CSS only, animating transform and opacity, all of it inside @media (prefers-reduced-motion: no-preference). ${KEEP}`,
  },
  {
    id: "motion",
    label: "Add motion on open",
    hint: "Entrances, skeletons, smooth sheets",
    prompt: (name) =>
      `Add motion to the design "${name}": when each page opens, its main blocks fade up one after another (staggered 40–80 ms, under 500 ms in total); lists and cards enter in sequence; anything that loads shows a skeleton shimmer; menus, sheets, dialogs and toasts open and close smoothly. Plain CSS only (transform and opacity), inside @media (prefers-reduced-motion: no-preference). The pictures on the Design canvas are taken as the page opens, so the page must look complete and correct once its motion has finished, and never start from an invisible state that only a script could undo. ${KEEP}`,
  },
  {
    id: "states",
    label: "Add states",
    hint: "Loading, empty, error, open menus",
    prompt: (name) =>
      `Add the states the design "${name}" is missing, following the STATES rule: inside each page's own html and css, as values of data-state on <body>, with the app's data-set-state, data-toggle-state and #state links (no script of your own). For every page decide which of these really apply and build them: a menu, sheet or modal open; loading (skeleton); empty (nothing yet, with a clear next action); error (with retry); success after a form or action; a chosen tab, filter or selection. Wire them into the prototype so each one can be reached by pressing something real, and list them in <meta name="kanvas:states">. Where a state belongs to another page's action, link to it as page.html#state. Keep every page's default look, copy and existing links as they are, and do not touch other designs in the project.`,
  },
];
