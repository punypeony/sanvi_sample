# File and folder reference

This is a responsibility map for the main source files. Small leaf components and tests are grouped with the subsystem they support. Files not listed are not automatically unused; check route imports, lazy imports, URL-based static assets, and test fixtures before removing source.

## Repository root

| Path | Responsibility |
| --- | --- |
| `package.json` | Frontend scripts, dependencies, and root commands that delegate to the API. |
| `package-lock.json` | Locked root dependency tree. Keep in sync with dependency changes. |
| `server/package.json`, `server/package-lock.json` | API scripts and locked API dependencies. |
| `vite.config.js` | React plugin and local `/api` proxy to the API. |
| `eslint.config.js` | ESLint configuration. |
| `index.html` | Vite document shell and favicon reference. |
| `.env.example` | Safe configuration template. |
| `.env` | Local secrets and configuration; never commit. |
| `docker-compose.yml` | Local MongoDB service. |
| `README.md` | Project entry point and local startup summary. |
| `docu/demo.md` | Demo, admin setup, and COD walkthrough. |
| `docu/project-map.md` | System architecture and data flows. |
| `docu/file-reference.md` | This source directory guide. |
| `scripts/compress-model.mjs` | Rebuilds the Draco-compressed 3D model from the ignored source model. |
| `public/` | Static assets served at the site root, including the 3D model and Draco runtime. |
| `shared/` | Small modules imported by both frontend and backend. |

## Frontend: `src/`

| Folder / file | Responsibility and relationships |
| --- | --- |
| `main.jsx`, `App.jsx` | Browser entry and app routing. `App.jsx` composes the storefront shell and lazy route/page components. |
| `index.css`, `App.css`, `color-picker.css` | Global styles, app/page styles, and color picker styling. |
| `api/client.js` | Fetch wrapper used by frontend features to call `/api`, including session/CSRF handling. |
| `auth/account.js`, `auth/RequireUser.jsx` | Current-account query/synchronization and account-gated route wrapper. |
| `pages/` | Route-level views: home, shop, product, checkout, account, order status, compatibility auth views, and not-found/loading states. |
| `sections/` | Storefront composition: navbar, flagship story sections, buying controls, reviews, and shared content blocks. |
| `components/` | Reusable UI such as auth modal/cards, product image/gallery, color picker, and audio visuals. |
| `cart/` | Cart state and ownership rules, drawer/details UI, and checkout state helpers. |
| `data/` | Product lookup, catalog queries, and cache shared among shop/product/cart UI. |
| `shop/` | Catalog filters, product cards, review UI, color swatches, and loading skeletons. |
| `orders/` | Shared order presentation used on confirmation and account-related order views. |
| `admin/` | Admin route shell, shared navigation/chrome, dashboard and management pages, shared UI, formatting, and styles. |
| `audio/` | Audio demo engine and React subscription hook. |
| `scroll/` | GSAP setup, smooth scrolling, route scroll behavior, scroll state, and stage transitions. |
| `stage/` | Full-screen 3D scene wrapper. |
| `three/` | Three.js model loading, product color/material behavior, camera, geometry helpers, and inspector UI. |
| `assets/` | Imported build assets. An asset is needed only if referenced by source or HTML. |

## Backend: `server/src/`

| Folder / file | Responsibility and relationships |
| --- | --- |
| `index.js`, `app.js`, `db.js` | API process entry, Express composition, and MongoDB connection. |
| `config/index.js` | Environment parsing/defaults for runtime configuration. |
| `routes/` | HTTP endpoint definitions and route-level middleware. Each route delegates to a controller. |
| `controllers/` | HTTP boundary: parse request context, call services, format responses. |
| `services/` | Business rules for accounts, auth, admin operations, catalog, carts, orders, stock, reviews, audit, and users. |
| `models/` | Mongoose schemas, indexes, and model exports for users, sessions, products, carts, orders, reviews, and audit logs. |
| `middleware/` | Authentication/authorization, CSRF, session loading, validation, rate limits, uploads, input sanitation, and error handling. |
| `validators/` | Zod schemas for API payloads and query/path parameters. |
| `providers/` | Integration boundaries for email, payment, and uploaded-file storage. |
| `seed.js`, `seed/` | Seed entry and seed data/migration logic. Placeholder catalog is sourced from `shared/catalog.js`. |
| `utils/` | Shared server helpers for async handlers, errors, password hashing, email rules, and sessions. |

## Shared modules: `shared/`

| File | Responsibility |
| --- | --- |
| `catalog.js` | Placeholder catalog shape consumed by storefront fallback and database seed. |
| `phone.js` | Philippine phone normalization/validation shared between checkout and API. |
| `reviews.js` | Placeholder review data. |
| `shipping.js` | Shared cart/order shipping threshold and placeholder shipping amount, imported by the browser and re-exported for server order pricing. |

## Tests: `server/test/`

Tests use Node's test runner and Supertest against the Express app and test database. `app.test.js` and `store.test.js` cover API/store behavior; `security.test.js` covers security boundaries; `admin.test.js` covers admin endpoints; `seed.test.js` covers seed behavior; `checkoutNavigation.test.js` guards frontend checkout/auth navigation behavior by inspecting source. Run with `npm test`.
