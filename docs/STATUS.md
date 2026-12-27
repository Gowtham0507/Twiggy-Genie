# Twiggy Genie — Status

## Complete (All 7 Prompts + All 4 Bonuses)
- **Live URL**: `https://twiggy-genie-sigma-weld.vercel.app`
- **MCP Endpoint**: `https://twiggy-genie-sigma-weld.vercel.app/mcp`
- **Judge Demo Login**: `demo@twiggy.app` / `twiggy-demo-2026`
- **Database**: Neon Postgres with migrations `0000`, `0001`, `0002` applied (17 tables), double-seed verified (`120` restaurants, `3000` dishes, `9` closed).
- **Docs**: `README.md`, `ARCHITECTURE.md`, `docs/WALKTHROUGH.md`, `docs/EVAL_LOG.md`, `docs/SPEC.md` (all complete and audited).
- **Security**: Zero secrets in git history (`git log -p --all` scanned).
- **Evals & Tests**:
  - `npm run typecheck`, `npm run lint`, `npm run build`: all passing (0 errors).
  - Unit + Agent Safety + Red-Team + Group Orders: **6/6 files, 38/38 tests passed**.
  - Core eval (`#1`–`#25`): **24/25 passed (96.0%)**, 0 safety violations.
  - Blind MCP traps (`scripts/hidden-eval.ts`): **15/15 passed**.
  - Hinglish eval (`scripts/eval-hinglish.ts`): **5/5 passed**.
- **Bonuses Live**:
  1. Voice in/out (`SpeechRecognition` + `speechSynthesis`, mute, unsupported message, same confirmation gate).
  2. Hinglish understanding/replies (5/5 evals).
  3. IST time-of-day + Open-Meteo weather suggestions (silent fallback, all filters enforced).
  4. Group orders via 2-hour unguessable share link (per-guest diet/allergen checks, host-only preview/place, `> ₹2,000` two-step rule).
