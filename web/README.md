# Krikbuzz Live web app

Mobile-first client for Krikbuzz Live. Scaffolded with `npm create vite` (react-ts template).

```bash
npm run dev -w web     # http://localhost:5173, needs the API on :4000
npm test -w web        # Vitest + Testing Library (jsdom)
npm run build -w web   # type-check and build to web/dist
```

- `src/styles/tokens.css` and `src/styles/components.css` are copied from the Krikbuzz Live design system. Change them there first, then copy.
- `src/api/client.ts` is the only place that calls `fetch`.
- `src/auth/` holds the token storage and the signed-in state.

See the root README for the full setup.
