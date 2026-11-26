# FitQueue — Smart Retail & Trial Room Operations System

**Don't wait in line or walk back to the rack. Scan, request, and checkout in seconds.**

FitQueue is a smart-retail demo for an Indian clothing store. Customers use product QR tags to check sizes, request help from a fitting room, and try a simulated self-checkout. Floor staff manage requests and verify exit passes, while store managers monitor inventory and store activity.

- **Live Web App (Render):** `https://<your-render-service>.onrender.com` *(deployment URL placeholder)*
- **Interactive Diagrams:** [GitDiagram](https://gitdiagram.com/) · [DeepWiki](https://deepwiki.com/) *(open a tool and provide the project repository URL)*

## Features

### Customer Smart Tag View — `public/scan.html`

- Scan a product QR tag without signing in.
- View product details, exact rack location, and live stock by size.
- Compare approximate chest and waist measurements in the Size & Fit Guide.
- Request another available size for Room 1–6 and follow the request status.
- Add products from multiple tags to a mobile bag and complete a simulated UPI checkout.
- Receive a single-use Digital Exit Pass to show at the store exit.

### Floor Staff Operations — `public/staff.html`

- Sign in as floor staff to access the live Fitting Room Queue.
- See the requested size, room, customer note, and exact rack location (`section`).
- Move a request through `Pending` → `On the way` → `Delivered`.
- Enable a Web Audio alert chime for new queue requests.
- Verify Digital Exit Passes at the gate; already-verified passes are rejected.

### Store Manager Dashboard — `public/admin.html`

- Review product, stock, trial-request, and checkout-revenue KPIs.
- Explore Chart.js charts for available units by category and store activity.
- Restock size-level inventory.
- Generate and print product tag QR codes that link to the customer view.
- Review self-checkout orders, payment totals, and exit-pass verification status.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Frontend | HTML5, CSS3, Vanilla JavaScript, Chart.js |
| Backend | Node.js, Express.js REST API |
| Database | SQLite (`fitqueue.db`) via `sql.js` (WebAssembly; no native Node addon) |
| Deployment | Render |

## System Architecture & How It Works

```text
Customer Phone QR / Store Portal
              |
              v
       HTML/CSS/JS Frontend
           (public/)
              |
          HTTP / JSON
              v
     Express REST API
        (server.js)
              |
       SQLite queries
              v
        fitqueue.db
```

The browser pages call the Express API with JSON requests. The server validates requests, updates inventory and orders inside SQLite transactions, and returns JSON for the interface to render.

### Project Files

- `server.js` — Serves the `public/` directory, handles the REST API, initializes the SQLite schema, and seeds default users and products when needed. It uses `sql.js` to load and export the SQLite file, and imports legacy `data.json` records when starting with an empty database.
- `fitqueue.db` — Local SQLite database containing the `users`, `products`, `trial_requests`, and `orders` tables. The server creates it on startup if it does not exist.
- `public/index.html` — Store portal login and quick-fill demo accounts.
- `public/scan.html` — Customer product tag, stock and fit guide, trial-room request, mobile bag, and checkout experience.
- `public/staff.html` — Staff fitting-room queue and exit-gate verifier.
- `public/admin.html` — Manager KPIs, analytics charts, inventory and QR tools, product form, and order history.
- `public/style.css` — Shared responsive layout and visual styles for all pages.

### API Reference

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/login` | Check demo credentials and return the user role and display name. |
| `GET` | `/api/products` | Return the product catalogue and size stock. |
| `GET` | `/api/products/:id` | Return one product by ID. |
| `POST` | `/api/products` | Add a product and generate its ID. |
| `PATCH` | `/api/products/:id/stock` | Update size-level inventory. |
| `GET` | `/api/trial-requests` | List trial-room requests, newest first. |
| `POST` | `/api/trial-requests` | Create a request with product and rack details. |
| `PATCH` | `/api/trial-requests/:id` | Update a request's status. |
| `GET` | `/api/orders` | List orders, newest first. |
| `POST` | `/api/orders` | Validate and deduct stock, create an order, and issue an exit-pass code. |
| `PATCH` | `/api/orders/verify/:code` | Verify an exit pass once; repeated verification is rejected. |

## Local Setup (VS Code / Windows)

1. Install [Node.js](https://nodejs.org/) and open the project folder in VS Code.
2. Open a PowerShell terminal at the project root.
3. Install dependencies:

   ```powershell
   npm install
   ```

4. Start the server:

   ```powershell
   npm start
   ```

5. Open **http://localhost:3000** in a browser. Stop the server with `Ctrl+C`.

The server uses `process.env.PORT` when provided and otherwise listens on port `3000`. On first startup, it creates the SQLite tables and initializes missing demo users and sample products. SQLite is provided by `sql.js`, avoiding a platform-specific native Node addon.

## Demo & Presentation Guide

### Demo accounts

| Role | Username | Password |
| --- | --- | --- |
| Store Manager | `manager` | `123` |
| Floor Staff | `staff` | `123` |

### Suggested walkthrough

1. Start the app and sign in to the Store Manager Dashboard with `manager` / `123`.
2. Show the KPIs and both analytics charts. Restock a product size, then refresh the dashboard to see the updated stock.
3. Open **QR** for a product and display or print its customer smart-tag QR.
4. On a customer phone, scan the QR, check size availability, and request a different size for a trial room.
5. On the staff page, sign in with `staff` / `123`, show the new queue request and rack location, then mark it **On the way** and **Delivered**.
6. On the phone, add one or more items to the bag, display the simulated UPI QR, and confirm the demo checkout.
7. Show the generated Digital Exit Pass and verify it once in the staff page. Attempting to verify it again demonstrates the pass-reuse warning.

### Using a laptop and phone on the same Wi-Fi

For a local two-device demo, use the laptop's reachable IPv4 address instead of `localhost`. Find it with `ipconfig`, then open the app on the laptop using `http://<laptop-ip>:3000`. Generate the tag QR from that same address and scan it with the phone. Both devices must be on the same network, and the laptop firewall must allow the connection. A phone opening `localhost` would connect to the phone itself, not the laptop.

For a hosted demo, use the Render URL in place of the local address.

## Scope & Limitations

- The UPI screen is a simulation; it does not charge a payment method or connect to a payment provider.
- QR images are generated through the external `qrserver.com` image service, so QR display requires an internet connection.
- Demo credentials are seeded for presentation. Passwords are stored as plain text, and role checks are performed in the frontend; the API does not provide production-grade authentication or authorization.
- On Render's free tier, an idle service may sleep. The first request after sleep can take around **50 seconds** to wake up; actual times vary.
- `fitqueue.db` is a local SQLite file. Free hosting filesystems may be ephemeral, so the database can be reset by a restart or redeploy. Use a persistent disk or a managed database for data that must survive deployments. Automatic database initialization recreates the schema and demo data when required.
- `sql.js` keeps the SQLite database in memory and exports the updated database file after committed writes. This is suitable for the demo's small workload; a larger production service should use a managed database with multi-instance support.
- If an empty database is started while a legacy `data.json` exists, the server can import that file. Keep backups before deploying or replacing database files.
