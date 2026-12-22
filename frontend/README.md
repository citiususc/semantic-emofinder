# Semantic emoFinder frontend

See the [project README](../README.md) for local setup, API configuration, search rules and exports.

```bash
npm ci
npm run dev
npm test
npm run build
```

The catalogue comes from `/api/catalog`; the frontend does not maintain a separate copy. English and Spanish translations live in `src/locales/`. English is the default; the language selector saves the user's preference locally.
