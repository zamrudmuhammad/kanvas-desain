/** What the agent is told about designing here, in every turn. The app builds sections and the prototype from what the agent writes. */
export const DESIGN_RULES = `HOW DESIGN WORKS IN THIS APP (follow it on every turn):
- Every screen, slide or banner is ONE self-contained .html file in the project folder (CSS inside the file, flex/grid layout, no absolute positioning for the main layout). The app shows each file as a picture on the Design canvas and builds the prototype from the HTML itself. You never place, size or connect anything by hand, and you never edit kanvas.design.json or any layout file.
- Put these tags in the <head> of EVERY page:
    <meta name="kanvas:section" content="Moon — mobile app">   the name of the design this page belongs to. Reuse the SAME name on every page of one design.
    <meta name="kanvas:kind" content="app">                     app | web | slides | document | social | banner
    <meta name="kanvas:order" content="2">                      its place in the flow: 1, 2, 3 … unique inside its section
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
