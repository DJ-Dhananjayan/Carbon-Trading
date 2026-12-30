# GREEN COINS — Carbon Trading Platform (Project Overview)

> **Type:** Full-Stack Carbon Credit Trading & Plant Monitoring Simulation Prototype  
> **Note:** Outputs derived from machine learning, allometric carbon formulas, payment gateways, and the blockchain ledger are clearly marked as **simulated / approximated (`~approx`)** for demonstration and academic submission purposes.

---

## 1. What Is GREEN COINS? (What It Actually Does)

**GREEN COINS** is a distributed web application that connects three roles in a single simulated carbon-credit ecosystem:

1. **Individuals / Farmers (`USER`)** register real plants via photos, track daily plant health/observations (manually or via registered IoT camera devices), mint approximate carbon credits on a **365-day claim cycle**, sell credits on the marketplace, and request simulated wallet payouts.
2. **Industries (`INDUSTRY`)** register by uploading a pollution emissions CSV, verify that at least one pollutant gas is plant-absorbable (`CO2`, `VOCs`, `SO2`, `NOx`, `NH3`, `O3`), visualize emission debt via a 3D factory scene, browse listed credits, and buy credits through a simulated checkout flow to offset their carbon debt.
3. **Government / Regulators (`GOVERNMENT`)** monitor registered users, all issued/listed/sold/expired carbon credits, total approximate carbon volume, simulated revenue, and transaction audit trails from one admin dashboard.

---

## 2. Tech Stack

| Layer | Technologies Used | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite 5, TailwindCSS, Redux Toolkit, React Router v6, Framer Motion, Axios | Single-page web app with 3 role-based portals, responsive dark UI, state management, and `~approx` simulation labeling |
| **3D Visualization** | Three.js, React Three Fiber, Drei | Interactive 3D tree (`CarbonTree`) and 3D factory (`IndustryScene`) scenes reacting live to carbon points |
| **Backend API** | Node.js 20, Express.js, TypeScript, `pg`, `jsonwebtoken`, `bcrypt`, `multer`, `minio`, `axios`, `uuid`, `dotenv`, `form-data` | REST API (43 routes), JWT authentication, RBAC guards, atomic PostgreSQL transactions, file uploads, auto-migrations, background schedulers |
| **Database** | PostgreSQL 16 (Alpine) | Persistent relational store for users, wallets, plants, claims, observations, IoT devices, credits, orders, withdrawals, and transactions |
| **Object Storage** | MinIO (S3-compatible) with dev-only local filesystem fallback | Stores uploaded plant and observation images (auto-cleans expired credit images) |
| **ML Microservice** | Python 3.11+, FastAPI, Uvicorn, Pydantic, scikit-learn, scikit-image, OpenCV (`opencv-python-headless`), NumPy, Pillow, Pandas | Extracts leaf/plant features (HSV color, contours, GLCM texture), runs species/health models, computes approximate CO₂e values from CSV lookup, and validates industry pollution CSVs |
| **Blockchain Service** | Node.js, Express.js, built-in `crypto` | Simulated in-memory Hyperledger-style ledger tracking asset creation, idempotent ownership transfers, ownership verification (`409` on mismatch), and history |
| **Gateway & DevOps** | Docker, Docker Compose (8 services), Nginx (Alpine), Bash (`start.sh` / `stop.sh`) | Multi-container orchestration, reverse proxy (`/api/`, `/greencoins/`, `/uploads/`), 20 MB upload limit, and smart build caching |
| **Cache (Reserved)** | Redis 7 (Alpine) | Container configured with lazy connection in backend; currently unused / reserved for future caching |

*(Note: MongoDB and the unused `razorpay` SDK have been removed from the backend.)*

---

## 3. System Architecture

```text
                       ┌────────────────────────────┐
                       │       Nginx Gateway        │
                       │    (Port 80 • 20M max)     │
                       └─────────────┬──────────────┘
               ┌─────────────────────┼─────────────────────┐
               ▼                     ▼                     ▼
     ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
     │  React Frontend  │  │ Express Backend  │  │   MinIO Store    │
     │  Vite + Three.js │  │  Node + TS API   │  │ /greencoins/*    │
     │   (Port 3000)    │  │ (5001 -> 5000)   │  │ (Port 9000/9001) │
     └──────────────────┘  └────┬────┬────┬───┘  └──────────────────┘
                                │    │    │
            ┌───────────────────┘    │    └───────────────────┐
            ▼                        ▼                        ▼
  ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐
  │    ML Service    │    │    Blockchain    │    │  PostgreSQL 16   │
  │ Python + FastAPI │    │ In-Memory Ledger │    │ Relational Store │
  │   (Port 8000)    │    │   (Port 4000)    │    │   (Port 5432)    │
  └──────────────────┘    └──────────────────┘    └──────────────────┘

  * Also in Compose: Redis 7 (Port 6379 — reserved/lazy-connected, currently unused)
  * Local dev fallback: /uploads/observations/* proxied to Backend when MinIO is offline
```

---

## 4. Complete Working Flow

### A. User / Plant Steward Flow (`/user/*`)
1. **Register / Login** → Account created with `bcrypt`-hashed password, wallet initialized (`balance = 0`, `carbon_points = 0`), JWT returned.
2. **Verify Plant & Create Credit** (`/user/create-credit`) → Uploads a plant/leaf photo → Image stored in MinIO (or local dev fallback) → ML service predicts species, health score, dry biomass, carbon stock, and approximate CO₂e → Perceptual fingerprint checks whether it matches an existing registered plant (`85%` threshold):
   - **New plant:** Creates a `registered_plants` container and issues **Cycle #1** immediately.
   - **Existing plant:** Enforces a **365-day claim lock** before allowing the next annual claim.
3. **Record Credit on Ledger** → `LedgerService` commits the asset (`ASSET-CLAIM-<id>`) to the simulated blockchain service and records it in PostgreSQL with a `24-hour` marketplace expiry.
4. **Daily Plant Monitoring & IoT Cameras** (`/user/plants` + `PlantDetailModal`) → Users can log one daily observation per calendar day manually or register IoT/ESP32 camera devices (`API key` auth hashed with SHA-256) with a scheduled capture time processed by the background scheduler.
5. **Wallet & Simulated Withdrawal** (`/user/wallet`) → Tracks earnings from credit sales, carbon points, complete transaction ledger, and atomic simulated payout requests (`BEGIN`/`COMMIT`/`ROLLBACK` + `FOR UPDATE` row lock + idempotency key).

### B. Industry Flow (`/industry/*`)
1. **Register with Pollution CSV** (`/register`) → Uploads CSV with `Year, Pollutant_Gas_Name, Pollutant_Total_tons, Manufactured_Product`.
   - Frontend (case-insensitive header parser), backend fallback, and ML `/analyze-pollution` **all reject** CSVs that contain no known plant-absorbable/partial pollutant (`CO2`, `VOCs`, `SO2`, `NOx`, `NH3`, `O3`).
   - Approved industries start with negative `carbon_points` representing emission offset debt.
2. **Industry Dashboard** (`/industry/dashboard`) → Displays credits purchased, total approximate offset (kg), carbon points, pollutant breakdown, and an interactive **3D factory scene** whose smoke level reflects offset progress.
3. **Browse & Buy Credits** (`/industry/browse`) → Fetches listed, unexpired credits → Creates a server-locked order (`FOR UPDATE` prevents double-buying/race conditions) → Runs **Mock Payment Gateway** (`SUCCESS`, `FAILURE`, or `CANCEL`) → On `SUCCESS`, atomically updates credit owner, transfers asset on the simulated blockchain ledger, credits seller wallet, reduces buyer pollution debt, and logs order/payment/transaction records.
4. **Pollution Report** (`/industry/pollution-report`) → Displays year-over-year bar chart, pollutant breakdown, absorbability status, and approximate offset cost at `₹100 / kg CO₂`.

### C. Government / Regulator Flow (`/government/*`)
1. **Admin Login** → Signs in with seeded `GOVERNMENT` role account.
2. **Dashboard** (`/government/dashboard`) → Aggregates total users, total credits, total transactions, total approximate carbon (kg), total simulated revenue (₹), and recent activity.
3. **Oversight Tables** → View all **Users** (`/government/users`), **Credits** (`/government/credits`), and **Transactions** (`/government/transactions`) with creator/owner mapping, status badges, and ledger transaction IDs.

### D. Automated Background Jobs
- **24-Hour Credit Expiry Cleanup** (every 30 min): Expires unsold credits past `expires_at`, deducts associated points from creator wallet, and removes expired images from MinIO.
- **Daily Ingestion Scheduler** (every 10 min): Generates and processes pending `ingestion_jobs` for active registered camera devices.

---

## 5. Modules Breakdown

### Frontend (`frontend/src/`) — 14 Pages + 6 Shared Components
- **Public Pages:** `HomePage.tsx` (`/`), `LoginPage.tsx` (`/login`), `RegisterPage.tsx` (`/register`)
- **User Portal:** `Dashboard.tsx`, `RegisteredPlants.tsx`, `CreateCredit.tsx`, `MyCredits.tsx`, `Wallet.tsx`
- **Industry Portal:** `Dashboard.tsx`, `BrowseCredits.tsx`, `PollutionReport.tsx`
- **Government Portal:** `Dashboard.tsx`, `Users.tsx`, `Credits.tsx`, `Transactions.tsx`
- **Components:** `ApproxTag.tsx` (`~approx` badge + tooltip), `Sidebar.tsx` (nav + simulation badge), `CarbonTree.tsx` (3D tree), `IndustryScene.tsx` (3D factory), `LiveCountdown.tsx` (365-day lock timer), `PlantDetailModal.tsx` (claims, daily observations, IoT devices, image quality/drift telemetry)

### Backend (`backend/src/`) — 6 Routers & 7 Services
- **Middleware:** `middleware/auth.ts` (JWT verification + role guard)
- **Routes (43 endpoints):** `routes/auth.ts`, `routes/user.ts`, `routes/device.ts`, `routes/ingest.ts`, `routes/industry.ts`, `routes/government.ts`
- **Services:**
  - `services/marketplace.ts` — Atomic order creation & settlement (`BEGIN`/`COMMIT`/`ROLLBACK`, `FOR UPDATE`)
  - `services/withdrawal.ts` — Atomic simulated payouts with idempotency & balance locking
  - `services/payment/mockProvider.ts` — Simulated payment gateway (`INITIATED` → `PAID` / `FAILED` / `CANCELLED`)
  - `services/ledger.ts` — Simulated blockchain client with deterministic asset IDs & reconciliation (`POST /api/blockchain/reconcile`)
  - `services/ingestion.ts` — Device-authenticated observation ingestion & ML call orchestration
  - `services/scheduler.ts` — Daily job creation & retry processor
  - `services/storage.ts` — MinIO object storage with dev-only local disk fallback

### Database Schema (`database/init.sql` + `runMigrations()`)
- **Core:** `users`, `wallets`, `industries`, `industry_pollution_data`
- **Trading & Ledger:** `carbon_credits`, `orders`, `payments`, `withdrawals`, `transactions`, `verification_requests`
- **Plant Lifecycle & IoT:** `registered_plants`, `plant_claims`, `plant_observations`, `plant_devices`, `ingestion_jobs`

### ML Service (`ml-service/`)
- **Part 1 (Species ID):** Optional pre-trained YOLOv8s (if `ultralyticsplus` is installed) + SVM RBF fallback trained on synthetic feature profiles for 56 species.
- **Part 2 (Health Score):** `RandomForestRegressor` (`50 trees, max_depth=10`) on 9 HSV color, coverage, edge density, and GLCM texture features.
- **Part 3 (Carbon Lookup):** Static table (`plant_carbon_data.csv` — 336 rows, 56 species × 6 health bands) combined with approximate allometric scaling (`Carbon Stock ≈ Dry Biomass × 0.47`, `CO₂e ≈ Carbon Stock × 44/12`).
- **Pollution Validator:** Checks uploaded industry emissions CSVs for absorbable/partial gases and computes approximate offset requirements (`₹100 / kg CO₂`).

### Blockchain Service (`blockchain/server.js`)
- `POST /api/credits` — Idempotent credit creation with 64-char random hex tx ID
- `POST /api/transfer` — Idempotent ownership transfer with `from_owner` verification (`409` on mismatch)
- `GET /api/credits/:assetId` — Asset lookup & history
- `GET /api/ledger` — List all in-memory assets
- `GET /api/health` — Service status & ledger size

---

## 6. Approximate Calculations & Pricing Model

All estimated values are flagged in the UI with a **`~approx`** badge and hover tooltip:
- **Dry Biomass & Health Score:** Approximated from image HSV/texture features via simulated ML models.
- **Carbon Stock (kg C):** `≈ Dry Biomass × 0.47` (IPCC 2006 wood carbon fraction guideline).
- **CO₂ Equivalent (kg CO₂e):** `≈ Carbon Stock × (44 / 12)`.
- **Carbon Points:** `~1 Point ≈ 1 kg CO₂e`.
- **Simulated Market Rate:** `1 kg CO₂e = 1 unit = ₹100`.
- **Industry Offset Cost:** `≈ Total Pollution (tons) × 1,000 × ₹100`.

---

## 7. Uses & Real-World Applications

- **Voluntary Carbon Market Simulation:** Demonstrates end-to-end credit minting, listing, buying, ownership transfer, and payout accounting.
- **Urban / Rural Plantation Incentive Programs:** Models rewarding individuals/farmers for maintaining verified trees and greenery over annual cycles.
- **Corporate ESG & Emissions Tracking:** Helps industries upload annual pollutant reports, calculate offset budgets, and track offset progress visually.
- **Regulatory Auditing Prototype:** Gives government bodies a centralized dashboard to inspect users, credit lifecycles, and transaction trails.
- **Academic & IoT Capstone Demonstration:** Combines microservices, computer vision, database transactions, object storage, IoT ingestion APIs, and 3D web visualization in one project.

---

## 8. How It Benefits Stakeholders

- **Individuals / Farmers:** Turns tree planting and maintenance into measurable, incentivized rewards with transparent claim cycles and earnings tracking.
- **Industries:** Simplifies emission CSV analysis, quantifies approximate offset obligations, and provides an auditable marketplace to offset absorbable pollutants.
- **Government / Regulators:** Centralizes visibility over participants, credit validity (anti-duplicate fingerprinting + 365-day lock), and transaction history.
- **Environment:** Encourages long-term plant care (daily monitoring + annual verification) rather than one-time planting claims, while raising awareness of non-absorbable gases (`CO`, `N2O`).

---

## 9. Honest Scope & Simulation Limitations

| Component | Status | Notes |
| :--- | :--- | :--- |
| React UI, 3D Scenes, RBAC, REST API | **Real** | Fully implemented and compiling cleanly |
| PostgreSQL Transactions & Locking | **Real** | Atomic `BEGIN`/`COMMIT`/`ROLLBACK` + `FOR UPDATE` locks |
| Plant Image Storage (MinIO + Fallback) | **Real** | Production blocks local fallback; dev falls back cleanly |
| ML Species/Health & CO₂e Estimates | **Simulated / `~approx`** | Synthetic training data + static CSV lookup; YOLOv8s optional & not bundled |
| Payment Gateway & Withdrawals | **Simulated** | `MockPaymentProvider` & demo payouts — **no real money** |
| Blockchain Ledger | **Simulated** | In-memory JS object with random hex tx IDs — resets on container restart |
| Redis Cache | **Unused** | Container reserved with lazy connection |

---

## 10. Quick Start & Demo Account

1. Start **Docker Desktop**.
2. Ensure port `5001` (and `80`, `3000`, `4000`, `5432`, `8000`, `9000`) are free.
3. Run:
   ```bash
   chmod +x start.sh && ./start.sh
   ```
4. Open `http://localhost` (Nginx gateway) or `http://localhost:3000`.
5. Seeded **Government Admin** account (`database/init.sql`):
   - **Email:** `admin@greencoins.gov`
   - **Password:** `admin123`
6. Register new **User** and **Industry** accounts directly from `/register`.
