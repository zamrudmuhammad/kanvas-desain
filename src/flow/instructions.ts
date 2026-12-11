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
- After writing pages, read FLOW ISSUES in the map and fix them (broken links, pages nothing links to, pages that lead nowhere).`;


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
