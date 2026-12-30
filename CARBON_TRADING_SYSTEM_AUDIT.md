# Carbon Trading Platform — System Audit

> **Status Notice (Dec 29, 2026):** This historical August 14, 2026 audit is **outdated**. Subsequent updates removed MongoDB, added atomic PostgreSQL transactions (`BEGIN`/`COMMIT`/`ROLLBACK` + `FOR UPDATE`), implemented simulated withdrawal workflows, added IoT/daily plant observation tracking, added `~approx` / simulation badges across all portals, and fixed Nginx, Docker, CSV, timezone, blockchain ownership, and marketplace field-mapping bugs. See current simulation limitations clearly labeled in the UI.

> **Audit Date:** August 14, 2026  
> **Target Project:** GREEN COINS — Carbon Trading Platform (`/Users/dj/Downloads/Carbon-Trading-main`)  
> **Auditor:** Antigravity AI Engineering Audit Suite  

---

## 1. Executive Summary

### Overall Platform Status: 🟡 Needs Fixes / Demo-Ready with Caveats

The **GREEN COINS Carbon Trading Platform** is a full-stack distributed system prototype originally developed for a college submission. It features an architecture combining a React 18/Vite frontend with 3D visualizations (Three.js), a Node.js/TypeScript Express backend, PostgreSQL database, MinIO object storage, Python/FastAPI ML service, Node.js blockchain simulation, and Razorpay payment integration points.

While the core web application user flows (**Authentication**, **PostgreSQL Data Persistence**, **MinIO Image Storage**, **Role-based Access Control**, **3D Visualizations**, and **FastAPI API integration**) are functional, several core infrastructure services rely on **simulations, synthetic data, in-memory state, or unused stubs**:

1. **Machine Learning (ML)**: Operates on in-memory models trained at startup using **synthetically generated noisy Gaussian numbers** (`np.random.normal`). Species detection uses a HuggingFace pre-trained YOLOv8s model (if available) alongside synthetic SVM/RandomForest classifiers. Sequestration figures are retrieved from a static CSV lookup table (`plant_carbon_data.csv`).
2. **Blockchain Service**: Is **not** Hyperledger Fabric. It is an **in-memory Node.js Express simulation** (`const ledger = {}`). Transaction IDs are 64-character pseudo-random hex strings generated via `crypto.randomBytes(32)`. All ledger data is wiped upon container restart.
3. **Payment Integration**: Razorpay payment verification falls back to **simulated auto-approval** when default API credentials are present. The React frontend bypasses the official Razorpay JS SDK modal entirely and sends simulated completion payloads directly to the backend.
4. **Redis & MongoDB**: Both containers are launched in Docker Compose and connected in `backend/src/index.ts`, but **neither is actually used** anywhere in the business logic (0 cache reads/writes, 0 MongoDB log inserts).
5. **Database Transaction Integrity**: Financial transfer workflows execute multiple autocommit SQL statements without PostgreSQL transaction blocks (`BEGIN` / `COMMIT` / `ROLLBACK`).

---

## 2. Discovered Architecture

```text
┌────────────────────────────────────────────────────────────────────────┐
│                             Nginx Gateway                              │
│                              (Port 80)                                 │
└───────────────────┬────────────────────────────────┬───────────────────┘
                    │                                │
                    ▼                                ▼
       ┌────────────────────────┐       ┌────────────────────────┐
       │     React Frontend     │       │     Express Backend    │
       │ React 18 + Vite + TS   │       │ Node.js 20 + Express   │
       │ Tailwind + Three.js    │       │ JWT + Role Guard Middleware
       │ (Port 3000)            │       │ (Port 5001 -> 5000)    │
       └────────────────────────┘       └───────┬───────┬────────┘
                                                │       │
                ┌───────────────────────────────┘       └───────────────────────────────┐
                ▼                                                                       ▼
    ┌───────────────────────┐                                               ┌───────────────────────┐
    │       ML Service      │                                               │   Blockchain Service  │
    │ Python 3.11 + FastAPI │                                               │ Node.js 20 + Express  │
    │ YOLOv8s + Synthetic ML│                                               │ In-Memory Ledger JS   │
    │ (Port 8000)           │                                               │ (Port 4000)           │
    └───────────┬───────────┘                                               └───────────┬───────────┘
                │                                                                       │
                └───────────────────────────────┬───────────────────────────────────────┘
                                                ▼
                                    ┌───────────────────────┐
                                    │  PostgreSQL Database  │
                                    │ PostgreSQL 16 Alpine  │
                                    │ (Port 5432)           │
                                    └───────────────────────┘

       ┌───────────────────────┐    ┌───────────────────────┐    ┌───────────────────────┐
       │      Redis 7          │    │      MongoDB 7        │    │     MinIO Object      │
       │ (Unused Stub)         │    │ (Unused Stub)         │    │  (Plant Image Store)  │
       │ Port 6379             │    │ Port 27017            │    │ Port 9000 / 9001      │
       └───────────────────────┘    └───────────────────────┘    └───────────────────────┘
```

---

## 3. Component Status

| Component | Status | Evidence / Implementation Details | Identified Problems / Discrepancies |
| :--- | :--- | :--- | :--- |
| **Frontend** | 🟡 Partial | React 18, Vite, Redux Toolkit, TailwindCSS, Three.js 3D models. All 3 portals (`/user`, `/industry`, `/government`) implemented. | Razorpay JS modal is bypassed (simulated API calls in `BrowseCredits.tsx`). Payout/Withdrawal is a hardcoded JavaScript `alert()`. |
| **Backend** | 🟢 Functional | Express.js in TypeScript. Handles JWT auth, role guards, file uploads to MinIO, Postgres queries, ML/Blockchain HTTP calls. | Lacks SQL transaction handling (`BEGIN`/`COMMIT`). Exposes raw internal server errors on failure. |
| **PostgreSQL** | 🟢 Functional | PostgreSQL 16 Alpine. Schema created via `database/init.sql`. Backend runs auto-migrations on startup (`runMigrations()`). | Hardcoded dev credentials in default configuration (`greencoins_secret`). |
| **Redis** | 🔴 Unused | Initialized in `backend/src/index.ts` (`new Redis(...)`). | 0 calls to Redis across the entire backend code. It runs idle in Docker without performing any caching. |
| **MongoDB** | 🔴 Unused | Mongoose connection initialized in `backend/src/index.ts`. | 0 Mongoose schemas, models, or log insertions exist. Unused container dependency. |
| **ML Service** | ⚪ Mock / Synthetic | FastAPI in Python. Uses pre-trained YOLOv8s (HuggingFace) + SVM RBF & RandomForest Regressor trained on synthetic data. | Training data is generated in memory using `np.random.normal`. Sequestration rates come from static `plant_carbon_data.csv`. |
| **Blockchain** | ⚪ Simulation | Express server (`blockchain/server.js`) holding ledger in a JavaScript object (`const ledger = {}`). | Not Hyperledger Fabric. Transaction hashes are `crypto.randomBytes(32)` strings. All state is lost on container restart. |
| **Razorpay** | ⚪ Simulated | Order creation falls back to simulated ID `order_sim_${timestamp}`. HMAC verification skipped when key is default. | Frontend sends simulated payment signatures directly to backend without processing actual gateway transactions. |
| **MinIO** | 🟢 Functional | MinIO S3-compatible object store (`port 9000/9001`). Creates `greencoins` bucket with public read policy. | Hardcoded default access keys (`minioadmin` / `minioadmin123`). |
| **Docker** | 🟡 Partial | `docker-compose.yml` orchestrates 9 services. `start.sh` provides smart build hashing. | Dependent on Docker Desktop daemon running on host. Fragile startup if services fail health checks. |

---

## 4. User Workflow Audit (`/user/*`)

| Step | UI Action | Backend Route | Execution Status | Behind-the-Scenes Reality |
| :--- | :--- | :--- | :--- | :--- |
| **1. Auth** | Register / Login | `POST /api/auth/register`<br>`POST /api/auth/login` | 🟢 Functional | Creates user row, hashes password with `bcrypt` (10 rounds), returns JWT signed with `JWT_SECRET`. |
| **2. Dashboard** | View stats & 3D Tree | `GET /api/user/dashboard` | 🟢 Functional | Queries active credit count, wallet balance, carbon points, and renders Three.js 3D tree animated based on points. |
| **3. Credit Creation** | Upload plant leaf/photo & details | `POST /api/user/credits` | 🟢 Functional | Uploads image to MinIO (`/greencoins/plants/*`), invokes ML `/analyze-plant`, generates simulated blockchain asset, saves to Postgres with 24-hr expiry. |
| **4. View Credits** | List active credits | `GET /api/user/credits` | 🟢 Functional | Queries non-expired credits owned by user from PostgreSQL. |
| **5. Wallet & Earnings**| View balance & earnings table | `GET /api/user/wallet` | 🟢 Functional | Queries wallet balance and transaction transfer records from PostgreSQL. |
| **6. Withdrawal** | Click "Withdraw" button | None | 🔴 Hardcoded UI | Displays browser `alert("Payout functionality requires Razorpay API keys...")`. No backend endpoint exists. |

---

## 5. Industry Workflow Audit (`/industry/*`)

| Step | UI Action | Backend Route | Execution Status | Behind-the-Scenes Reality |
| :--- | :--- | :--- | :--- | :--- |
| **1. Registration** | Upload Pollution CSV | `POST /api/auth/register` | 🟢 Functional | Parses CSV, sends rows to ML `/analyze-pollution` to verify pollutant absorbability (`CO2`, `SO2`, `NOx`, etc.), sets negative wallet carbon points (debt). |
| **2. Dashboard** | View offset & 3D Factory | `GET /api/industry/dashboard` | 🟢 Functional | Queries total pollution tons, credits purchased, and renders 3D factory scene (chimney smoke decreases as carbon points increase). |
| **3. Browse Marketplace**| Browse listed credits | `GET /api/industry/credits/available` | 🟢 Functional | Fetches active credits with status `LISTED` where `expires_at > NOW()`. |
| **4. Purchase Credit** | Click "Purchase" button | `POST /api/industry/purchase/:id`<br>`POST /api/industry/verify-payment` | ⚪ Simulated | Backend creates Razorpay order (or fallback simulated order ID). Frontend skips Razorpay UI modal and immediately sends simulated payment verification. |
| **5. Credit Transfer** | Ownership transfer | Backend internal DB logic | 🟢 Functional (DB Level) | Updates credit status to `SOLD`, transfers ownership, logs transaction, updates seller wallet balance and buyer carbon offset total. |

---

## 6. Government Workflow Audit (`/government/*`)

| Step | UI Action | Backend Route | Execution Status | Behind-the-Scenes Reality |
| :--- | :--- | :--- | :--- | :--- |
| **1. Login** | Admin Login | `POST /api/auth/login` | 🟢 Functional | Authenticates seeded admin account (`admin@greencoins.gov` / `admin123`). |
| **2. Dashboard** | Platform statistics | `GET /api/government/dashboard` | 🟢 Functional | Aggregates `COUNT(*)` of users, credits, transactions, total carbon value, and total system revenue from Postgres. |
| **3. User Management** | Monitor registered users | `GET /api/government/users` | 🟢 Functional | Returns user accounts joined with wallet balances and carbon points. |
| **4. Credit Monitor** | Monitor carbon credits | `GET /api/government/credits` | 🟢 Functional | Displays all credits (active, listed, sold, expired) with creator and owner names. |
| **5. Audit Trail** | Blockchain & TX Records | `GET /api/government/transactions` | 🟢 Functional | Displays transaction history table including amount, transfer type, and blockchain transaction IDs. |

---

## 7. ML Reality Check — Deep Audit

```text
               ┌─────────────────────────────────────────────────┐
               │           ML Service Reality Analysis           │
               └────────────────────────┬────────────────────────┘
                                        │
           ┌────────────────────────────┴────────────────────────────┐
           ▼                                                         ▼
┌──────────────────────────────┐                         ┌──────────────────────────────┐
│  SYNTHETIC TRAINING DATASETS │                         │    STATIC LOOKUP / TABLES    │
├──────────────────────────────┤                         ├──────────────────────────────┤
│ SVM & RF models train on     │                         │ Carbon Sequestration values  │
│ in-memory Gaussian noise     │                         │ come from static CSV file    │
│ (np.random.normal) at startup│                         │ plant_carbon_data.csv        │
└──────────────────────────────┘                         └──────────────────────────────┘
```

### 1. Is there a real dataset?
> **NO.**  
> The project does **not** contain a real empirical dataset used to train its custom ML models. The training functions `_build_svm_training_data()`, `_build_health_training_data()`, and `_generate_training_data()` in `ml-service/main.py` generate synthetic feature vectors in memory using `np.random.normal()` around hardcoded synthetic mean profiles (`SVM_SPECIES_PROFILES`).

### 2. Is a real ML model trained?
> **PARTIAL / SYNTHETIC.**  
> Real `scikit-learn` model instances (`SVC`, `RandomForestClassifier`, `RandomForestRegressor`) are instantiated and `.fit()` is called during app startup. However, because they are fitted on **synthetic, artificially generated noise**, their weights do not reflect real-world biological feature distributions. (Note: A pre-trained YOLOv8s object detection model is loaded via `ultralyticsplus` if internet access is available).

### 3. Is the model actually loaded during inference?
> **YES.**  
> The FastAPI server loads the in-memory fitted models and calls `.predict_proba()` or `.predict()` when processing `/analyze-plant` requests.

### 4. Are predictions generated by the model?
> **PARTIAL.**  
> Image feature extraction (OpenCV contours, HSV color ratios, GLCM texture) feeds into the in-memory SVM/RF models. However, if confidence thresholds are not met or if user text inputs are provided, fallback rules and default data dictionaries are selected.

### 5. Are results hardcoded/generated artificially?
> **YES.**  
> - **Carbon Sequestration:** Derived from a static CSV lookup table (`plant_carbon_data.csv`) mapping species and health bands to fixed kg CO₂ values.
> - **Height Estimation:** Uses bounding box height multiplied by a hardcoded constant (`assumed_fov_height_m = 5.0`).
> - **Pollutant Absorbability:** Hardcoded dictionary mapping gas names (`CO2: Yes`, `CO: No`, `N2O: No`).

### 6. Can this ML service honestly be described as production ML?
> **NO.**  
> It is a **proof-of-concept / demo service**. It demonstrates proper software engineering architecture (separating ML into an independent FastAPI microservice with clear API contracts), but the ML logic itself relies on in-memory synthetic training and static tabular lookups.

---

## 8. Blockchain Reality Check

### Is this real Hyperledger Fabric?
> **NO.**  
> The blockchain service (`blockchain/server.js`) is an Express.js Node.js application that maintains an in-memory JavaScript object named `ledger`:
> ```javascript
> const ledger = {};
> ```

### How are transactions generated?
> Transaction IDs are 64-character pseudo-random hex strings generated using Node.js built-in cryptography:
> ```javascript
> crypto.randomBytes(32).toString('hex')
> ```

### Persistence & Transferability
- **Transferability:** Credits can be transferred between users inside the `ledger` object while the server is running.
- **Persistence:** **Zero persistence.** Restarting the `blockchain` container flushes the entire ledger to an empty object (`{}`).

---

## 9. Payment Reality Check

### Razorpay Integration Status
- **Backend SDK:** The backend dynamically loads `razorpay` via `require('razorpay')`. If valid API keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`) are configured in `.env`, order creation calls the official API.
- **Simulated Fallback Mode:** When using default repository settings (`rzp_test_placeholder`), the backend generates a simulated order ID (`order_sim_${Date.now()}`) and auto-approves payment signature verification.
- **Frontend SDK:** The React frontend (`BrowseCredits.tsx`) **does not launch the Razorpay Checkout UI popup widget**. Upon clicking "Purchase", it makes an order request and immediately fires a simulated verification POST request to the backend with hardcoded signature strings.

---

## 10. Test Suite Audit

### Finding
- **Test Suite Executed:** `ml-service/test_pipeline.py`
- **Frontend Tests:** None (`0` test files found in `frontend/`).
- **Backend Tests:** None (`0` test files found in `backend/`).
- **Blockchain Tests:** None (`0` test files found in `blockchain/`).

### Test Execution Results
Running `python3 ml-service/test_pipeline.py` outside of the Docker container fails due to uninstalled host dependencies (`ModuleNotFoundError: No module named 'fastapi'`). The test script is designed to be executed inside the `ml-service` Docker environment where Python dependencies from `requirements.txt` are provisioned.

---

## 11. Security Audit Findings

| Priority | Security Vulnerability | File Location | Description & Impact |
| :--- | :--- | :--- | :--- |
| 🚨 **CRITICAL** | Hardcoded Dev Secrets | `.env.example`, `docker-compose.yml` | Default JWT secret (`greencoins_dev_jwt_secret_2024`) and Postgres password (`greencoins_secret`) are checked into source control. |
| 🚨 **CRITICAL** | Simulated Payment Bypass | `backend/src/routes/industry.ts` | Signature verification is automatically bypassed when secret equals `placeholder_secret`, allowing arbitrary fake payment submissions. |
| ⚠️ **HIGH** | Permissive CORS Policy | `backend/src/index.ts` | Backend configures `cors({ origin: '*' })`, allowing any domain to execute cross-origin requests against the API endpoints. |
| ⚠️ **HIGH** | Missing Database Transactions | `backend/src/routes/industry.ts` | Multi-query financial operations run autocommit queries sequentially without `BEGIN`/`COMMIT` transaction blocks, risking inconsistent state if a query fails mid-execution. |
| 🟡 **MEDIUM** | In-Process Expiry Cleanup | `backend/src/index.ts` | 24-hour credit expiration cleanup runs via `setInterval` inside the Node.js process. If the container restarts or crashes, pending cleanups are delayed. |
| 🟡 **MEDIUM** | HTTP-Only Plaintext Transport | `nginx/nginx.conf` | Gateway operates on standard HTTP (Port 80) without SSL/TLS termination configured. |

---

## 12. Deployment Blockers

### 🔴 CRITICAL (Must fix before public production deployment)
1. **Replace Synthetic ML with Trained Artifacts:** Save and load real pre-trained model weights (e.g. `.pkl` or `.onnx` files trained on real leaf/plant datasets) rather than executing in-memory synthetic training at startup.
2. **Implement Persistent Blockchain Ledger:** Replace the in-memory JavaScript object in `blockchain/server.js` with a persistent ledger (e.g. Hyperledger Fabric, Ethereum testnet/L2, or a SQLite/PostgreSQL-backed immutable append-only ledger).
3. **Integrate Real Razorpay Webhook & Frontend SDK:** Mount the official Razorpay JS Checkout widget in `BrowseCredits.tsx` and implement server-to-server webhook signature verification.
4. **Enforce Database Transactions:** Wrap multi-query financial operations (payment verification, credit ownership transfer, seller wallet crediting) inside PostgreSQL `BEGIN ... COMMIT` blocks.

### 🟡 HIGH (Fix before public demonstration)
1. **Environment Secret Management:** Require strict environment variable injection for `JWT_SECRET`, `POSTGRES_PASSWORD`, and `RAZORPAY_KEY_SECRET`. Disable auto-approval fallbacks when secrets are missing.
2. **Add End-to-End Payout/Withdrawal API:** Replace the frontend JavaScript alert in `Wallet.tsx` with a backend route supporting user payout requests.

### 🟢 MEDIUM / LOW (Improvements)
1. **Utilize Redis & MongoDB or Remove Dependencies:** Either implement Redis caching for `/credits/available` queries and MongoDB structured logging, or prune them from `docker-compose.yml` to save container overhead.
2. **Enable HTTPS / SSL:** Configure Nginx with SSL certificate termination (e.g. Let's Encrypt / Certbot).

---

## 13. What You Can HONESTLY Claim in Job Applications / Interviews

You can confidently and honestly showcase this repository for:

- ✅ **Full-Stack Microservices Architecture:** Multi-container orchestration using Docker Compose across 9 distinct services.
- ✅ **TypeScript & React Web Development:** Modern SPA built with React 18, Vite, Redux Toolkit, TailwindCSS, and Framer Motion.
- ✅ **3D Graphics & Canvas Integration:** Custom Three.js / React Three Fiber interactive scenes (`CarbonTree.tsx` and `IndustryScene.tsx`) bound to backend state.
- ✅ **RESTful API & Role-Based Authorization:** Express.js REST API featuring JWT authentication and role-guard middleware (`USER`, `INDUSTRY`, `GOVERNMENT`).
- ✅ **Relational Database Design & Auto-Migration:** Multi-table PostgreSQL schema (`users`, `wallets`, `industries`, `carbon_credits`, `transactions`, `payments`, `industry_pollution_data`) with auto-migration handling on startup.
- ✅ **S3-Compatible Object Storage:** Integration with MinIO for file uploads and automated lifecycle cleanup upon credit expiry.
- ✅ **FastAPI & OpenCV Image Processing Pipeline:** Python microservice using OpenCV contour, HSV color analysis, and GLCM texture extraction.

---

## 14. What You MUST NOT Claim as Production-Ready

Do not present the following aspects as real-world production implementations:

- ❌ **Do NOT claim real ML dataset training:** Custom models train on synthetic in-memory numbers; sequestration rates come from static CSV tables.
- ❌ **Do NOT claim live Hyperledger Fabric / Blockchain network:** It is an in-memory Node.js JavaScript simulation.
- ❌ **Do NOT claim live payment gateway processing:** Frontend bypasses the gateway UI and uses simulated verification signatures by default.
- ❌ **Do NOT claim active Redis caching or MongoDB logging:** Containers are launched but unused in backend routes.

---

## 15. Recommended Sequence of Fixes (Roadmap)

```text
Step 1: Financial & Data Safety
 └── Wrap payment transfer routes in PostgreSQL transactions (BEGIN/COMMIT).
 └── Remove simulated auto-approval fallbacks when Razorpay secrets are empty.

Step 2: Real Frontend Payment Flow
 └── Include Razorpay Checkout script in index.html.
 └── Wire actual Razorpay modal in BrowseCredits.tsx.

Step 3: ML Model Persistence
 └── Train SVM / RandomForest models offline on a real leaf dataset (e.g. PlantVillage).
 └── Save trained weights to .pkl files and load them at FastAPI startup.

Step 4: Persistent Ledger
 └── Add persistent storage (PostgreSQL/SQLite append-only table or real ledger) to blockchain service.

Step 5: Resource Optimization
 └── Connect Redis caching to GET /api/industry/credits/available or remove unused Redis/Mongo containers.
```

---

### Audit Summary Statistics

- **Total Components Audited:** 10
- **🟢 Working:** 4 (Frontend UI/3D, Express Backend, PostgreSQL, MinIO Object Storage)
- **🟡 Partial / Caveats:** 2 (Docker Compose, Payment Flow)
- **🔴 Broken / Unused:** 2 (Redis Caching, MongoDB Logging)
- **⚪ Mock / Simulated:** 2 (ML Service Custom Models, Blockchain Ledger)
- **Critical Deployment Blockers:** 4
- **Overall Deployment Readiness:** 🟡 **Needs Fixes / Demo-Ready**
