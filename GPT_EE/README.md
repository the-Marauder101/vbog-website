# GPT_EE — VBOG commercial execution landing pages

Standalone static pages for the existing VBOG Sprint. No build or package installation is required. Existing site routes, root sitemap, redirects, scripts and deployment configuration are intentionally untouched.

## Current GitHub Pages paths
- https://v-bog.com/GPT_EE/
- https://v-bog.com/GPT_EE/delivery-capacity/
- https://v-bog.com/GPT_EE/project-profitability/
- https://v-bog.com/GPT_EE/expansion-readiness/

All three pages use the same VBOG brand kit (original SVG logo and favicon, Ink/Paper/Orange/Acid, Georgia display, hard rules/shadows) and share lightweight CSS and booking JS. Unique copy, FAQs, titles and descriptions are rendered in HTML. The root is a simple discovery hub, not an extra paid-ad campaign.

## Booking and measurement
Existing VBOG Calendly discovery link is used directly; booking links work without JavaScript. JS forwards only the five standard UTM parameters and labels default source, medium, campaign and CTA position. No new tracking vendor, pixel, personal data form or analytics ID was added. The optional booking_click event integrates with gtag/dataLayer only if configured by the site owner. Do not count outbound clicks as confirmed leads. Before paid traffic, test an actual Calendly booking and establish calendar/CRM tracking for attended qualified calls, proposals and signed/deposit-paid contracts. Use consent-aware analytics as appropriate. Test pricing and CTA with real campaign data.

## New subdomain
Serve this folder as the document root (not the repository root). All local paths are relative. Once the destination is known, replace the exact old base URL `https://v-bog.com/GPT_EE/` with the final base in HTML metadata (canonical, og:url, WebPage/Service IDs, logo), sitemap.xml and robots.txt. Keep the main company's Organization ID and case-study URLs on v-bog.com. Ensure the canonical URLs respond 200 with HTTPS. Use permanent redirects from the old GPT_EE paths to the matching new URLs rather than leaving duplicate copies indexed. Publish the new root robots.txt and sitemap.xml, verify Search Console and submit the sitemap. Until migration, submit the nested sitemap at https://v-bog.com/GPT_EE/sitemap.xml if desired. Robots.txt is only effective at a host root; the copy here is for standalone deployment. No new DNS/redirect/hosting settings are made in this change.

## Content / evidence
No unverified Rich Alloys, Archezign or other ongoing client outcomes, no invented testimonials, no claims of revenue or margin guarantees. Historic operating case studies link to the company's existing public case pages. Example economic numbers are labelled illustrations, not client results. Confirm the new sprint's actual terms before buying traffic; the commercial copy uses the founder's proposed minimum ₹4L, 60–90 days, fixed scoped acceptance, and does not extend prior agency-specific guarantee terms to a broader mandate without a contract.

## Preflight after deployment
Open each route at 390, 768 and 1440px. Confirm logo, hero, sticky mobile CTA, native FAQs, keyboard navigation, relative asset paths and actual booking destination. Check canonical + HTTP status, Search Console URL Inspection, sitemap and real Lighthouse/Core Web Vitals. SEO/GEO and CRO are implementation best practices, not guaranteed ranking/conversion outcomes.
