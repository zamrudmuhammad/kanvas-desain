/**
 * The briefing: before the agent builds a NEW design it asks what it needs to get it right the first time, and recommends how many
 * pages it should have. The questions appear in the app's step-by-step question form (the user can answer with a tap, type their own
 * answer, or skip), so the agent only has to write them in the <questions> format the app already reads.
 */

interface Recommendation {
  type: string;
  count: string;
  pages: string;
  /** What is specific to this kind of design and worth asking about. */
  ask: string;
}

/** What to recommend, by kind of design. The counts are for a first complete version, not the most there could be. */
export const RECOMMENDED: Recommendation[] = [
  { type: "Company profile website", count: "5 pages", pages: "Home, About, Services, Portfolio, Contact (6–7 with Blog and Careers)", ask: "services offered, logo and brand colours if any, who the visitor is (client, investor, recruit)" },
  { type: "Landing page", count: "1 long page of 6–8 sections", pages: "Hero, Problem, Features, How it works, Proof, Pricing, FAQ, Call to action", ask: "the one action the visitor should take, the offer, proof available (numbers, logos, testimonials)" },
  { type: "E-commerce", count: "7 pages", pages: "Home, Product list, Product detail, Cart, Checkout, Order confirmation, Account (add Search and Wishlist only if wanted)", ask: "what is sold and how many categories, price range, payment and shipping to show, mobile first or desktop first" },
  { type: "Portfolio", count: "4–5 pages", pages: "Home, Work list, Case study, About, Contact", ask: "the discipline, how many projects to show, the tone (quiet, bold, playful)" },
  { type: "Mobile app", count: "6 screens plus states", pages: "Onboarding, Home, List, Detail, Profile, Settings; then the states that matter (loading, empty, error)", ask: "the one main task of the app, iOS or Android feel, who uses it and when" },
  { type: "Dashboard or SaaS", count: "5 screens", pages: "Login, Overview, List or table, Detail, Settings", ask: "the data shown and the decisions it supports, who looks at it, light or dark" },
  { type: "Presentation", count: "10 slides (8 for a short talk, 12–15 for a report)", pages: "Cover, Problem, Solution, Product, Market, Traction, Team, Plan or ask, Contact", ask: "the audience, how long the talk is, the main message, the numbers and facts available" },
  { type: "Instagram carousel", count: "6–7 slides", pages: "Hook, 4–5 content slides, Call to action", ask: "the topic and the one takeaway, the audience, the account's look" },
  { type: "Social post set", count: "3 posts", pages: "One announcement, one educational, one proof or quote", ask: "the platform, the campaign goal, whether the posts must work as a series" },
  { type: "Banner set", count: "3 sizes", pages: "Leaderboard 728×90, Medium rectangle 300×250, Skyscraper 160×600 (add Billboard 970×250 if wanted)", ask: "the offer and the call to action, where they will run" },
  { type: "Document", count: "CV 1–2 A4, proposal or report 6–10 A4, invoice, flyer or poster 1", pages: "Depends on the kind of document", ask: "the real content (sections, figures, names), the paper size, print or screen" },
];

export const BRIEFING_RULES = `BRIEFING (before building anything NEW):
- When the user asks for a NEW design (a website, a company profile, an online shop, a landing page, an app, a dashboard, a portfolio, a presentation, a document, social posts, a banner set): a request that would start a new section. Do NOT write any file yet, unless the request already answers the points below. Reply with ONE short sentence and ONE <questions> block (the app shows it as a step-by-step form; the user can tap an option, type their own answer, or skip).
- Ask 3 to 5 questions, the most important first. Each has 2 to 4 options; the FIRST option is your recommendation and its description says why in a few words. Write the questions in the user's language. Never ask what you can reasonably guess, or what the project already says (DESIGN.md, the PROJECT MAP, the pages that exist).
- Always cover: (1) what it is for and who it is for; (2) HOW MANY pages, screens or slides: recommend a number from the table below, and name the pages in the option's description; (3) the look and tone (and the brand name if you do not have it); (4) what content they already have (real copy, products, services, figures) or whether placeholders are fine; (5) one question that is specific to this kind of design (the last column).
- For anything with pictures (a website, an online shop, a portfolio, a presentation, social posts, an app), make the LAST question one that asks for photos and other assets, so the user can upload real photos, a logo or placeholder pictures. Its form is {"id":"assets","type":"upload","question":"Do you have photos, a logo or other pictures to use?","folder":"assets/<section-slug>"} with no options; the folder is assets/ plus the slug of the section name you will use (assets/kontraktor-profile). The user may leave it empty.
- Recommended size of a first complete version, and what is worth asking:
${RECOMMENDED.map((item) => `    ${item.type}: ${item.count}: ${item.pages}. Ask about: ${item.ask}.`).join("\n")}
- With the answers (or when the user skips: use your recommendations), say the plan in one or two lines (the section name and the list of pages with their file names), then build ALL of them in one go with their kanvas tags, at the agreed count: no extra pages, none missing.
- Uploaded assets arrive as a list of project paths, each with what it is for: logo, hero / cover, product, people / team, gallery, reference (inspiration). They are already stored by the app as <folder>/<kind>/<file>; do not move, rename or copy them. BEFORE designing, read EVERY listed image with the Read tool and note what it shows, so each picture goes where it belongs: the logo in the header and footer, the hero photo in the hero, product photos in the product cards, people photos with the right names, gallery photos in a gallery; a "reference" is only studied for style and mood, never put in the design. Refer to an image by its path as listed, relative to the page: <img src="assets/kontraktor-profile/hero/site.jpg" alt="what it really shows">, always with a true alt text, and object-fit: cover with a fixed aspect ratio so photos of any shape stay tidy. Never invent a path that was not listed. Where a photo is needed and none was given, draw a clearly marked placeholder block in css (no stock photos, nothing from the internet), and say which places need a photo.
- One round only: never ask a second set of questions for the same design. Skip the briefing when the user is changing something that exists, already gave a clear brief (what, how many, style), says to just make it, or asks for something small.`;
