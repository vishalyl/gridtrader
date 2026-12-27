# GridTrader web app

Vite, React, TypeScript, React Three Fiber on three 0.187.0.

```
npm install
npm run dev            # http://127.0.0.1:8202, /api proxied to the backend on 8102
npm run dev:fixture    # the same with invented TEST DATA (a banner says so)
npm run typecheck && npm run lint && npm test && npm run build
```

The backend serves `web/dist` on port 8102.

- `src/scene/`: the map sheet. Terrain heights come from a float texture (hour by day); the forecast strip's fog is
  ray marched between the q10 and q90 textures. `tests/fog.test.ts` checks that those textures hold the quantiles.
- `dev-fixtures/`: test data only. `guard.ts` fails the production build if anything bundled comes from there.

Versions: TypeScript 6.0.3 instead of 7.1, because typescript-eslint 8.77 needs TypeScript below 6.1. No drei:
camera controls and thick lines come from three's own examples, and labels are plain HTML.
