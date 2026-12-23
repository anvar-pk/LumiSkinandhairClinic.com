# LUMI Christmas 2026 preview assets

Committed to `preview/elegant-public-animations` for review only.

- `lumi-christmas.css` and `lumi-christmas.js`: restrained falling snow and gold twinkles.
- `apps-script-appointment-style-proposal.css`: style-only proposal for the appointment form rendered inside the Apps Script iframe.

The files are intentionally kept in `preview-assets/` and are not wired into the live public pages or deployed Apps Script. This avoids changing production behaviour while the visual treatment is reviewed. Booking, availability, registration, admin, and Google integrations are untouched.

The branch currently has no separate preview hosting workflow and contains the production-domain CNAME, so this commit alone does not create a live preview URL.