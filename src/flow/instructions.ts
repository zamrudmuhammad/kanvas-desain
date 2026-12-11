/** What the agent is told about designing here, in every turn. The app builds sections and the prototype from what the agent writes. */
export const DESIGN_RULES = `HOW DESIGN WORKS IN THIS APP (follow it on every turn):
- Every screen, slide or banner is ONE self-contained .html file in the project folder (CSS inside the file, flex/grid layout, no absolute positioning for the main layout). The app shows each file as a picture on the Design canvas and builds the prototype from the HTML itself. You never place, size or connect anything by hand, and you never edit kanvas.design.json or any layout file.
- Put these tags in the <head> of EVERY page:
    <meta name="kanvas:section" content="Moon — mobile app">   the name of the design this page belongs to. Reuse the SAME name on every page of one design.
    <meta name="kanvas:kind" content="app">                     app | web | slides | banner
    <meta name="kanvas:order" content="2">                      its place in the flow: 1, 2, 3 … unique inside its section
    <meta name="kanvas:device" content="mobile">                app and web only: mobile (440) | tablet (834) | laptop (1280) | desktop (1440). App screens fill the full width of the device, they are not a small box inside a desktop page.
    <meta name="kanvas:size" content="1920x1080">               slides and banners only, the exact size: slides 1920x1080 by default; banners e.g. 1080x1080, 1080x1350, 1200x628, 728x90, 300x250.
- Name files with a short prefix per design (moon-home.html, moon-phases.html, moon-quiz.html) so a design stays recognisable.
- Prototype = real links. Every button, tab, card or row that should open another screen is <a href="other.html"> (or data-go="other.html" on an element that cannot be a link). Back buttons link to the previous screen. The prototype arrows are drawn from these links.
- Apps and web: the first screen opens the flow and every other screen must be reachable from it. The bottom or top navigation is identical on every screen, each item links to the right page, and the current page's item is highlighted.
- Slides: one slide per file, a fixed size, no scrolling and no links needed (the app handles next/previous in the order given by kanvas:order).
- Banners: each size is its own file in the same section, no links.
- One project can hold several designs. The PROJECT MAP below lists every one of them. When the user asks for a different app, site, deck or banner set, start a NEW section (new name, new file prefix, order from 1). When the user refers to an earlier design (by its name, its topic, or "the first app"), find its section in the map and edit those files; new screens for it join the SAME section with the next order number. Never put a page of one design into another design's section.
- After writing pages, read FLOW ISSUES in the map and fix them (broken links, pages nothing links to, pages that lead nowhere).`;
