# Project map

This document describes how the storefront, API, database, shared data, and admin interface fit together. For setup and a hands-on demo, see [demo.md](demo.md). For a file-by-file directory guide, see [file-reference.md](file-reference.md). For environment variables and endpoint/security details, see [operations.md](operations.md).

## Runtime overview

```text
Browser
  └─ React app (src/main.jsx → src/App.jsx)
       ├─ Storefront pages and shared navbar/auth/cart UI
       ├─ Admin UI at /admin/*
       ├─ React Query → src/api/client.js → /api (Vite proxy)
       └─ 3D flagship scene → public/models/headphones.glb + public/draco/*
                                  │
                                  ▼
                         Express API (server/src/index.js)
                           ├─ middleware: security, rate limits, session, validation
                           ├─ routes → controllers → services
                           ├─ Mongoose models → MongoDB
                           └─ email/payment/storage provider seams

shared/ contains browser/server modules for catalog shape, shipping constants,
phone normalization, and review data. server/src/seed uses the shared catalog
to initialize MongoDB's placeholder products.
```

## Storefront and routing

- `src/main.jsx` creates the React root, browser router, and React Query client.
- `src/App.jsx` defines the route tree and shared storefront shell. The shell owns the navbar, auth modal, cart drawer state, account/catalog synchronization, color selection, and smooth scrolling. The 3D `Stage` and admin app are lazy loaded.
- `/` and `/products/noir` render the flagship story using the 3D scene; `/shop` and standard `/products/:slug` pages use catalog data from the API, with cached/local placeholder data as fallback.
- `/checkout`, `/account`, and `/orders/:orderNumber` are dedicated pages. Auth paths such as `/login` and `/register` are compatibility redirects that open the auth modal on the home route. `/cart` is retained as a compatibility route and redirects to the home page with the cart drawer open.
- `src/sections/Navbar.jsx` is the shared site navigation and cart-drawer host. `src/components/AuthModal.jsx` hosts the sign-in, registration, forgot-password, and reset forms.
- `src/data/useCatalog.js` queries the API; `catalogCache.js`, `data/products.js`, and `shared/catalog.js` support cached and placeholder product rendering. The flagship's 3D colorway state is in `src/three/colorways.js`.

## Cart, checkout, and orders

- `src/cart/useCart.js` is the browser cart interface used by product pages, navbar/drawer, and checkout. It keeps guest lines locally, associates persisted lines with an account after sign-in, and syncs signed-in cart changes through `/api/cart`.
- `src/cart/cartOwnership.js` prevents saved lines tagged to another account from crossing account boundaries. A sign-in merge is handled by the cart service; for matching product/color lines, the larger quantity is retained, capped at 9.
- `src/cart/CartDrawer.jsx` and `CartDetails.jsx` provide the cart UI. `src/cart/checkoutState.js` contains checkout state helpers.
- `src/pages/Checkout.jsx` collects contact and shipping details and submits an order. The API prices products from database records, validates stock, reserves inventory, and uses an idempotency key. The payment seam currently supports Cash on Delivery only.
- `src/orders/OrderView.jsx` presents order details. The signed-in account can access its order history through `/api/account/orders`; the confirmation route shows the newly placed order.
- `shared/shipping.js` provides shipping constants to both the browser cart and server. `server/src/seed/placeholders.js` re-exports them for server order pricing.

## API and database

`server/src/index.js` connects to MongoDB and starts the API. `server/src/app.js` configures Helmet, CORS, request logging, JSON parsing, sanitization, rate limits, session loading, route mounts, and error handling.

For each API area, the route module binds middleware and URL paths to controller functions. Controllers translate HTTP requests/responses and call services. Services contain business rules and use the Mongoose models. Validators define accepted request shapes. This keeps authorization and request validation near the route boundary, with business rules in services.

- Auth/session: `routes/auth.js`, `controllers/auth.js`, `services/auth.js`, `middleware/session.js`, `middleware/auth.js`, `models/Session.js`, `models/User.js`.
- Catalog/reviews: `routes/products.js`, `controllers/products.js`, `services/catalog.js` / `services/products.js` / `services/reviews.js`, `models/Product.js`, `models/Review.js`.
- Cart/orders/stock: `routes/cart.js` and `routes/orders.js`, their controllers, `services/cart.js`, `services/orders.js`, `services/stock.js`, `services/orderStatus.js`, `models/Cart.js`, and `models/Order.js`.
- Account: `routes/account.js`, `controllers/account.js`, `services/account.js`, and `services/users.js`.
- Admin: `routes/admin.js` applies `requireAdmin` to every admin API route and CSRF validation to writes; controller/service files provide dashboard, catalog, order, review, user, and audit behavior. The UI is in `src/admin/`.
- Shared infrastructure: `middleware/` handles auth, CSRF, sessions, validation, rate limits, uploads, sanitization, and errors. `providers/` isolates email, payment, and file storage integrations. `models/` defines MongoDB collections and indexes.

## Admin access

There is no separate admin login. A visitor opens `/admin`; the frontend checks the current session and opens the shared sign-in modal if signed out. Authenticated admins see the admin UI. Customers receive a clear no-access screen. Every `/api/admin/*` endpoint independently enforces the admin role; a hidden navigation link is not a security control. State-changing API calls also require CSRF validation.

## Seed data and 3D assets

- `server/src/seed.js` is the CLI entry point; `server/src/seed/run.js` performs the seed and migrations using `shared/catalog.js` and `server/src/seed/placeholders.js`.
- `public/models/headphones.glb` is the compressed model loaded by `src/three/prepareModel.js`. `public/draco/` contains the decoder required to load it.
- `scripts/compress-model.mjs` builds that compressed model from `models-src/headphones.original.glb`. The source model directory is intentionally gitignored and must be present locally to rebuild the model.
- `src/three/HeadphoneModel.jsx`, `ModelInspector.jsx`, `Studio.jsx`, and adjacent modules implement model loading, interaction, camera, materials, and inspection overlays. `src/stage/Stage.jsx` mounts the scene.

## Tests and quality checks

API tests live under `server/test/` and run against the test database configured by the server. Use `npm test`, `npm run lint`, and `npm run build` from the repository root. Do not point the test suite at a database containing data you need: the test setup clears its test database.

## Configuration and limits

`.env.example` documents local configuration; `.env` is private and gitignored. `docker-compose.yml` provides local MongoDB. The current demo uses placeholder product data, local image storage, console-based email logging, COD only, and the placeholder shipping rule. Gmail signup checks address format and uniqueness but does not verify mailbox ownership. The extension points for email, payment, and file storage are under `server/src/providers/`.
