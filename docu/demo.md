# SANVI Audio demo

This walkthrough uses the local seed data. It does not charge a card or send email.

## Start

1. Copy `.env.example` to `.env`. Set `SESSION_SECRET` to a random value at least 32 characters long. Set `MONGODB_URI` to the database you want to use (the example points to local MongoDB).
2. Optionally set `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The defaults are `admin@example.com` and an empty password. If you set `ADMIN_PASSWORD`, use at least 12 characters.
3. Start MongoDB, then run `npm run seed` from the repository root.
4. Save the admin password from the seed output. If `ADMIN_PASSWORD` was empty, the seed generated a strong password and prints it only when it creates the admin account. If you supplied a password, use that value.
5. Start the app with `npm run dev`.

## Sign in as admin

There is no separate admin login page. Use **Sign in** in the storefront navbar and enter `ADMIN_EMAIL` and the admin password. After sign-in, admins can open `/admin` or use the **Admin** link in the account menu. A signed-out visitor who opens `/admin` is shown the same sign-in modal and returns to the admin area after an admin signs in.

The seed does not change an existing admin's password or print it again. If the admin already exists and its password is unknown, use **Forgot password** in the sign-in modal. Outside production, the API prints the reset link in its console for local testing; production logs only a generic reset-request event. A real email provider is required before going live. Do not put a real production password in the repository or commit `.env`.

If MongoDB is unavailable, the API remains available but database-backed requests return a temporary-service error. Start MongoDB with `docker compose up -d` or start a local `mongod`; the API retries automatically.

## Admin user management

1. Open **Users** in the admin navigation. Search by name/email, filter by role or status, change the page size, and sort by created date, name, or last order. The filters and page are stored in the URL.
2. Open a user to review profile, saved addresses, order history, reviews, and audit entries.
3. Choose **Create user**. Use a valid Gmail address and either enter a password of at least 12 characters or choose **Generate password**. Copy the generated password from the one-time dialog before closing it.
4. Edit a non-admin user's phone, email, role, or active status. Duplicate canonical Gmail addresses return a conflict. An email address that is not Gmail can remain on an existing legacy account unless the email is changed.
5. Use **Reset password** to issue a one-time password and sign out the user's existing sessions.
6. To demonstrate deletion, prefer a seeded/demo account. Type its email in the confirmation dialog. An account with orders is anonymized and retains its order snapshots; one with no orders is permanently removed. Both lose their sessions and saved cart.

The current admin cannot change their own role, deactivate themselves, or delete themselves. The last active admin is protected from demotion, deactivation, and deletion.

## Cash on Delivery checkout

1. In the shop, add an in-stock item to the cart and continue to checkout.
2. Enter contact details, a Philippine mobile number (`09XXXXXXXXX` or `+639XXXXXXXXX`), and the full shipping address.
3. Confirm the server-calculated total and the **Cash on Delivery** option, then place the order. The cart is reserved using server-side stock and pricing; the API records no online charge.
4. Open the order in admin. Move it through `confirmed`, `packed`, `shipped`, and `delivered`.
5. Once delivered, choose **Mark as paid (cash collected)**. The order records the collection time and appears in paid revenue.
6. For a cancellation example, cancel a separate unshipped order and confirm its reserved stock is restored once.

The order confirmation shows that the amount is due in cash on arrival. The console email log uses the same wording.

## Checks

Run `npm test`, `npm run lint`, and `npm run build` from the repository root. See README.md for the current known limitations, including Gmail format-only checks, manual COD collection, console email logging, and placeholder shipping rates.
