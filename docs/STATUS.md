# Twiggy Genie — Final Submission Status

Ready for submission (through 31 Jan).

- **Live URL (works incognito)**: https://twiggy-genie-sigma-weld.vercel.app
- **Remote MCP Endpoint**: `https://twiggy-genie-sigma-weld.vercel.app/mcp`
- **Eval Token Endpoint**: `POST https://twiggy-genie-sigma-weld.vercel.app/api/eval/token` (no login required)
- **Public GitHub Repo**: https://github.com/Gowtham0507/Twiggy-Genie (created `2026-12-26T07:56:12Z`)
- **Demo Judge Login**: `demo@twiggy.app` / `twiggy-demo-2026`
- **Database**: Neon Postgres (`120` restaurants, `3,000` dishes, `9` closed, `12` cross-midnight, 17 tables, migrations `0000`–`0002` applied).

## Final Changes
- Preview cards on `/chat`, floating `GenieDrawer`, and `/restaurants/[id]` now offer **Pay Now (UPI)** (opens simulated Razorpay UPI checkout before placing) or **Pay Later** (places immediately with the exact same live status & map simulation).
- `> ₹2,000` high-value second confirmation remains strictly enforced for both Pay Now and Pay Later.
- `README.md` includes setup, `.env.example`, test logins, feature status table, AI usage log, eval numbers, MCP configs, and architecture Mermaid diagram.
- `ARCHITECTURE.md` includes system, confirmation sequence, and storefront/UPI/live-map Mermaid diagrams, data model, and trade-offs.
- Zero secrets in repo or full git history.
