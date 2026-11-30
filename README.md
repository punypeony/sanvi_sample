# SANVI Audio

SANVI Audio is a React/Vite storefront backed by an Express API and MongoDB. The storefront includes a 3D flagship product story, a catalog, account and order pages, a cart drawer, Cash on Delivery checkout, and a role-protected admin area.

## Start locally

1. Copy `.env.example` to `.env`; set a random `SESSION_SECRET` with at least 32 characters.
2. Start MongoDB locally or with `docker compose up -d`.
3. Run `npm run seed` once. Save the generated admin and customer passwords from the output; a later seed does not reset them.
4. Run `npm run dev` to start the web app and API together.

The storefront runs at `http://localhost:5173`; the API runs at port 4000 and is available to the web app through Vite's `/api` proxy. See [docu/demo.md](docu/demo.md) for the walkthrough, [docu/project-map.md](docu/project-map.md) for the architecture, [docu/file-reference.md](docu/file-reference.md) for source responsibilities, and [docu/operations.md](docu/operations.md) for environment, API, and security details.

Password reset links are logged only outside production for local testing. Production logs a generic reset request without email, token, or URL. Configure a real email provider before going live. If MongoDB is unavailable, the API remains running, reports the database as down, and retries with backoff; start it with `docker compose up -d` or a local `mongod`.

## Known limitations

- API rate limits use the in-memory `express-rate-limit` store. Counters reset when the API restarts and are not shared between API processes. Use a shared store before running multiple API instances.
- The order-lookup privacy test checks that unknown and mismatched order responses have comparable timing within a tolerance; it is not a constant-time guarantee.

## Useful commands

- `npm run dev` — run storefront and API
- `npm run seed` — seed placeholder catalog and demo users
- `npm test` — API tests
- `npm run lint` — lint project files
- `npm run build` — production storefront build

Do not commit `.env`. Use `.env.example` as the safe configuration template. This demo uses placeholder catalog data and Cash on Delivery; consult the documentation for security notes and known limitations.
