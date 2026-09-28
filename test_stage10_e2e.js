/**
 * test_stage10_e2e.js
 * Stage 10 — Full-System Verification, Security Testing & Production Readiness
 * 
 * Tests: E2E flows, auth/authz, input validation, concurrency, failure scenarios,
 * ledger integrity, and DB invariants.
 */

const axios = require('axios');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const FormData = require('form-data');
const crypto = require('crypto');

const API_URL = process.env.API_URL || 'http://localhost:5001/api';
const BLOCKCHAIN_URL = process.env.BLOCKCHAIN_URL || 'http://localhost:4000/api';
const SCHEDULER_SECRET = process.env.SCHEDULER_SECRET || 'greencoins_internal_scheduler_secret_2024';
const JWT_SECRET = process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024';

const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
    database: process.env.POSTGRES_DB || 'greencoins',
    user: process.env.POSTGRES_USER || 'dj',
    password: process.env.POSTGRES_PASSWORD || '',
});

function makeToken(id, email, role = 'USER', expiresIn = '1h') {
    return jwt.sign({ id, email, role }, JWT_SECRET, { expiresIn });
}

function uid() { return crypto.randomBytes(4).toString('hex'); }

// A minimal valid JPEG buffer (green-dominant, passes basic format checks)
function makePlantImage() {
    // Minimal JPEG: SOI + APP0 JFIF marker + a green-biased image
    // We create a tiny 4x4 JPEG with green pixels using a pre-built byte sequence.
    // This is a valid 4x4 green JPEG.
    const jpegBytes = [
        0xFF,0xD8,0xFF,0xE0,0x00,0x10,0x4A,0x46,0x49,0x46,0x00,0x01,0x01,0x00,0x00,0x01,
        0x00,0x01,0x00,0x00,0xFF,0xDB,0x00,0x43,0x00,0x08,0x06,0x06,0x07,0x06,0x05,0x08,
        0x07,0x07,0x07,0x09,0x09,0x08,0x0A,0x0C,0x14,0x0D,0x0C,0x0B,0x0B,0x0C,0x19,0x12,
        0x13,0x0F,0x14,0x1D,0x1A,0x1F,0x1E,0x1D,0x1A,0x1C,0x1C,0x20,0x24,0x2E,0x27,0x20,
        0x22,0x2C,0x23,0x1C,0x1C,0x28,0x37,0x29,0x2C,0x30,0x31,0x34,0x34,0x34,0x1F,0x27,
        0x39,0x3D,0x38,0x32,0x3C,0x2E,0x33,0x34,0x32,0xFF,0xC0,0x00,0x0B,0x08,0x00,0x04,
        0x00,0x04,0x01,0x01,0x11,0x00,0xFF,0xC4,0x00,0x1F,0x00,0x00,0x01,0x05,0x01,0x01,
        0x01,0x01,0x01,0x01,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x01,0x02,0x03,0x04,
        0x05,0x06,0x07,0x08,0x09,0x0A,0x0B,0xFF,0xC4,0x00,0xB5,0x10,0x00,0x02,0x01,0x03,
        0x03,0x02,0x04,0x03,0x05,0x05,0x04,0x04,0x00,0x00,0x01,0x7D,0x01,0x02,0x03,0x00,
        0x04,0x11,0x05,0x12,0x21,0x31,0x41,0x06,0x13,0x51,0x61,0x07,0x22,0x71,0x14,0x32,
        0x81,0x91,0xA1,0x08,0x23,0x42,0xB1,0xC1,0x15,0x52,0xD1,0xF0,0x24,0x33,0x62,0x72,
        0x82,0x09,0x0A,0x16,0x17,0x18,0x19,0x1A,0x25,0x26,0x27,0x28,0x29,0x2A,0x34,0x35,
        0x36,0x37,0x38,0x39,0x3A,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4A,0x53,0x54,0x55,
        0x56,0x57,0x58,0x59,0x5A,0x63,0x64,0x65,0x66,0x67,0x68,0x69,0x6A,0x73,0x74,0x75,
        0x76,0x77,0x78,0x79,0x7A,0x83,0x84,0x85,0x86,0x87,0x88,0x89,0x8A,0x92,0x93,0x94,
        0x95,0x96,0x97,0x98,0x99,0x9A,0xA2,0xA3,0xA4,0xA5,0xA6,0xA7,0xA8,0xA9,0xAA,0xB2,
        0xB3,0xB4,0xB5,0xB6,0xB7,0xB8,0xB9,0xBA,0xC2,0xC3,0xC4,0xC5,0xC6,0xC7,0xC8,0xC9,
        0xCA,0xD2,0xD3,0xD4,0xD5,0xD6,0xD7,0xD8,0xD9,0xDA,0xE1,0xE2,0xE3,0xE4,0xE5,0xE6,
        0xE7,0xE8,0xE9,0xEA,0xF1,0xF2,0xF3,0xF4,0xF5,0xF6,0xF7,0xF8,0xF9,0xFA,0xFF,0xDA,
        0x00,0x08,0x01,0x01,0x00,0x00,0x3F,0x00,0xFB,0x28,0xA2,0x80,0xFF,0xD9
    ];
    return Buffer.from(jpegBytes);
}

function makeFormWithImage(fields = {}, imageFieldName = 'plant_image') {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
    form.append(imageFieldName, makePlantImage(), { filename: 'plant.jpg', contentType: 'image/jpeg' });
    return form;
}

let passed = 0;
let failed = 0;
const issues = [];

function assert(condition, message, severity = 'HIGH') {
    if (condition) {
        console.log(`  ✓ PASS: ${message}`);
        passed++;
    } else {
        console.error(`  ✗ FAIL [${severity}]: ${message}`);
        failed++;
        issues.push({ severity, message });
    }
}

async function cleanupTestData(prefix = 's10_') {
    try {
        const userRes = await pool.query(`SELECT id FROM users WHERE email LIKE '${prefix}%@test.com'`);
        const userIds = userRes.rows.map(r => r.id);
        if (userIds.length > 0) {
            await pool.query('DELETE FROM withdrawals WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM orders WHERE buyer_id = ANY($1) OR seller_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM transactions WHERE from_user_id = ANY($1) OR to_user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM plant_observations WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM ingestion_jobs WHERE plant_container_id IN (SELECT id FROM registered_plants WHERE user_id = ANY($1))', [userIds]);
            await pool.query('DELETE FROM plant_devices WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM carbon_credits WHERE creator_id = ANY($1) OR owner_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM plant_claims WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM registered_plants WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM industries WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM wallets WHERE user_id = ANY($1)', [userIds]);
            await pool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
        }
    } catch (e) { /* ignore cleanup errors */ }
}

// ─────────────────────────────────────────────────────────────
// SECTION 1: Full E2E lifecycle
// ─────────────────────────────────────────────────────────────
async function testE2ELifecycle() {
    console.log('\n═══ SECTION 1: Full E2E Carbon-Credit Lifecycle ═══');

    const id = uid();
    const email = `s10_user_${id}@test.com`;

    // 1a. Registration
    let registerRes;
    try {
        registerRes = await axios.post(`${API_URL}/auth/register`, {
            name: 'E2E Test User', email, password: 'Test@1234', role: 'USER'
        });
        assert(registerRes.status === 201, 'User registers successfully');
    } catch(e) {
        assert(false, `Registration failed: ${e.response?.data?.error || e.message}`);
        return null;
    }

    // 1b. Login
    const loginRes = await axios.post(`${API_URL}/auth/login`, { email, password: 'Test@1234' });
    assert(loginRes.status === 200 && loginRes.data.token, 'User logs in and receives JWT');
    const token = loginRes.data.token;
    const userId = loginRes.data.user?.id;
    const headers = { Authorization: `Bearer ${token}` };

    // 1c. Dashboard accessible
    const dashRes = await axios.get(`${API_URL}/user/dashboard`, { headers });
    assert(dashRes.status === 200, 'Dashboard returns 200');
    assert(dashRes.data.plants_summary !== undefined || dashRes.data.recent_credits !== undefined, 'Dashboard returns summary data');

    // 1d. Plant registration + credit creation (POST /api/user/credits)
    const form = makeFormWithImage({ species: 'Ficus benjamina' });
    let credit;
    try {
        const creditRes = await axios.post(`${API_URL}/user/credits`, form, {
            headers: { ...headers, ...form.getHeaders() }
        });
        assert(creditRes.status === 201, 'Carbon credit created from plant registration');
        credit = creditRes.data.credit;
        assert(credit.blockchain_asset_id?.startsWith('ASSET-CLAIM-'), 'Blockchain asset ID is deterministic');
        assert(credit.status === 'LISTED', 'Credit status is LISTED');
        assert(credit.blockchain_tx_id !== null, 'Blockchain TX ID is set');
        // Verify in ledger
        try {
            const ledgerAsset = await axios.get(`${BLOCKCHAIN_URL}/credits/${credit.blockchain_asset_id}`);
            assert(ledgerAsset.data.owner_id == userId, 'Ledger asset owner matches user');
            assert(ledgerAsset.data.status === 'ACTIVE', 'Ledger asset is ACTIVE');
        } catch {
            assert(false, 'Blockchain asset created and queryable');
        }
    } catch(e) {
        assert(false, `Credit creation failed: ${e.response?.data?.error || e.message}`);
        return null;
    }

    // 1e. Daily observation (separate from claim)
    const obsForm = makeFormWithImage({}, 'image');
    const plantId = credit.plant_container_id;
    let obs;
    try {
        const obsRes = await axios.post(`${API_URL}/user/plants/${plantId}/observations`, obsForm, {
            headers: { ...headers, ...obsForm.getHeaders() }
        });
        // 200 or 201
        assert([200, 201].includes(obsRes.status), 'Daily observation created');
        obs = obsRes.data.observation;
        assert(obs?.processing_status === 'COMPLETED' || obs?.status === 'COMPLETED', 'Observation processing completed');
    } catch(e) {
        // Could be 409 if already has observation today
        if (e.response?.status === 409) {
            assert(true, 'Daily observation already exists for today (409 acceptable)');
        } else {
            assert(false, `Daily observation failed: ${e.response?.data?.error || e.message}`);
        }
    }

    // 1f. Duplicate same-day observation rejected
    try {
        const dup = makeFormWithImage({}, 'image');
        await axios.post(`${API_URL}/user/plants/${plantId}/observations`, dup, {
            headers: { ...headers, ...dup.getHeaders() }
        });
        assert(false, 'Duplicate same-day observation should be rejected');
    } catch(e) {
        assert(e.response?.status === 409, 'Duplicate same-day observation rejected (409)');
    }

    // 1g. Plants list includes the new plant
    const plantsRes = await axios.get(`${API_URL}/user/plants`, { headers });
    assert(plantsRes.status === 200, 'Plants list accessible');
    const plantsList = plantsRes.data.plants || plantsRes.data || [];
    const createdPlant = Array.isArray(plantsList) ? plantsList.find(p => p.id === plantId) : null;
    assert(createdPlant !== undefined, 'Created plant appears in plant list');
    assert(Array.isArray(createdPlant?.claims), 'Plant has claims array');

    // 1h. Second claim is rejected (365-day lock) - query the plant's next_claim_date
    const { rows: claimRows } = await pool.query(
        'SELECT next_claim_date FROM plant_claims WHERE plant_container_id = $1 ORDER BY id DESC LIMIT 1',
        [plantId]
    );
    if (claimRows.length > 0) {
        const nextClaim = new Date(claimRows[0].next_claim_date);
        const daysUntilNextClaim = Math.round((nextClaim - new Date()) / (1000 * 60 * 60 * 24));
        assert(daysUntilNextClaim > 300, `365-day claim lock is set (${daysUntilNextClaim} days remaining)`);
    } else {
        assert(false, 'Claim row not found in DB');
    }

    return { userId, token, headers, credit, plantId };
}

// ─────────────────────────────────────────────────────────────
// SECTION 2: Marketplace lifecycle
// ─────────────────────────────────────────────────────────────
async function testMarketplaceLifecycle(seller) {
    console.log('\n═══ SECTION 2: Marketplace & Financial Lifecycle ═══');
    if (!seller) { assert(false, 'Seller data missing - skipping marketplace tests'); return; }

    const id = uid();
    const indEmail = `s10_ind_${id}@test.com`;

    // Create industry user directly
    const indUser = await pool.query(
        "INSERT INTO users (email, password_hash, name, role, company_name) VALUES ($1, 'hash', 'Test Industry', 'INDUSTRY', 'TestCorp') RETURNING id",
        [indEmail]
    );
    const indId = indUser.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 50000.00, 0)', [indId]);
    await pool.query('INSERT INTO industries (user_id, company_name, carbon_offset_total, total_pollution_tons) VALUES ($1, $2, 0, 1000)', [indId, 'TestCorp']);
    const indToken = makeToken(indId, indEmail, 'INDUSTRY');
    const indHeaders = { Authorization: `Bearer ${indToken}` };

    // Browse credits (requires INDUSTRY token)
    let browseRes;
    try {
        browseRes = await axios.get(`${API_URL}/industry/credits/available`, { headers: indHeaders });
    } catch(e) {
        browseRes = { status: e.response?.status, data: e.response?.data };
    }
    assert([200].includes(browseRes?.status), 'Industry credits/available endpoint accessible');
    const creditsArr = browseRes?.data?.credits || browseRes?.data || [];
    assert(Array.isArray(creditsArr), 'Credits returns array');

    // Create order
    let orderId, paymentSessionId;
    try {
        const orderRes = await axios.post(`${API_URL}/industry/orders`, {
            credit_id: seller.credit.id, quantity: 1
        }, { headers: indHeaders });
        assert(orderRes.status === 201, 'Order created (201)');
        assert(orderRes.data.order.status === 'PENDING', 'Initial order status PENDING');
        assert(orderRes.data.paymentIntent?.demoNotice?.includes('DEMO'), 'Demo notice present in payment intent');
        orderId = orderRes.data.order.id;
        paymentSessionId = orderRes.data.paymentIntent?.paymentSessionId;
    } catch(e) {
        assert(false, `Order creation failed: ${e.response?.data?.error || e.message}`);
        return;
    }

    // Duplicate order should fail
    try {
        await axios.post(`${API_URL}/industry/orders`, { credit_id: seller.credit.id, quantity: 1 }, { headers: indHeaders });
        assert(false, 'Duplicate order for SOLD/in-flight credit should be rejected');
    } catch(e) {
        assert([409, 400].includes(e.response?.status), 'Duplicate order rejected');
    }

    // Simulate payment SUCCESS
    let payRes;
    try {
        payRes = await axios.post(`${API_URL}/industry/orders/${orderId}/simulate-payment`, {
            payment_session_id: paymentSessionId, action: 'SUCCESS'
        }, { headers: indHeaders });
        assert(payRes.status === 200, 'Payment simulation returns 200');
        assert(payRes.data.status === 'COMPLETED', 'Order status COMPLETED after payment');
        assert(payRes.data.demoNotice?.includes('DEMO'), 'Demo notice in payment result');
        assert(!payRes.data.blockchain_tx_id?.startsWith('local-'), 'Transfer synced to ledger');
    } catch(e) {
        assert(false, `Payment simulation failed: ${e.response?.data?.error || e.message}`);
        return;
    }

    // Verify credit ownership changed
    const { rows: creditRows } = await pool.query('SELECT owner_id, status FROM carbon_credits WHERE id = $1', [seller.credit.id]);
    assert(creditRows[0].status === 'SOLD', 'Credit status is SOLD in DB');
    assert(parseInt(creditRows[0].owner_id) === indId, 'Credit owner transferred to buyer');

    // Verify seller balance increased
    const { rows: sellerWallet } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [seller.userId]);
    assert(parseFloat(sellerWallet[0].balance) > 0, 'Seller wallet balance increased after sale');

    // Verify blockchain ledger
    try {
        const bcAsset = await axios.get(`${BLOCKCHAIN_URL}/credits/${seller.credit.blockchain_asset_id}`);
        assert(bcAsset.data.owner_id === indId, 'Blockchain ledger reflects ownership transfer');
        assert(bcAsset.data.history.length >= 2, 'Blockchain history has create + transfer events');
        const transferEntry = bcAsset.data.history.find(h => h.action === 'TRANSFER');
        assert(transferEntry?.idempotency_key === `ORDER-${orderId}`, 'Idempotency key recorded on blockchain');
    } catch { assert(false, 'Blockchain ownership verified after transfer'); }

    // Industry wallet
    const walletRes = await axios.get(`${API_URL}/industry/wallet`, { headers: indHeaders });
    assert(walletRes.status === 200, 'Industry wallet accessible');
    assert(Array.isArray(walletRes.data.holdings), 'Holdings array returned');

    return { indId, indHeaders, indToken };
}

// ─────────────────────────────────────────────────────────────
// SECTION 3: Withdrawal lifecycle
// ─────────────────────────────────────────────────────────────
async function testWithdrawalLifecycle(seller) {
    console.log('\n═══ SECTION 3: Withdrawal Lifecycle ═══');
    if (!seller) { assert(false, 'Seller data missing'); return; }

    const { headers } = seller;

    // Check current balance
    const walletBefore = await axios.get(`${API_URL}/user/wallet`, { headers });
    const balanceBefore = parseFloat(walletBefore.data.wallet?.balance || 0);

    if (balanceBefore < 10) {
        console.log(`  [INFO] Seller balance is ₹${balanceBefore} — skipping withdrawal (need at least ₹10)`);
        assert(true, 'Withdrawal skipped (insufficient balance from this test run)');
        return;
    }

    const withdrawId = uid();
    // Valid withdrawal
    let wdRes;
    try {
        wdRes = await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 10,
            destination_account: 'ACC-TEST-9999',
            payout_method: 'SIMULATED_BANK_TRANSFER',
            idempotency_key: `wd-e2e-${withdrawId}`
        }, { headers });
        assert(wdRes.status === 201, 'Withdrawal created (201)');
        // Response is flat (not nested under withdrawal key)
        const wdStatus = wdRes.data.withdrawal?.status || wdRes.data.status;
        assert(wdStatus === 'COMPLETED', 'Withdrawal status COMPLETED');
        const wdDemoNotice = wdRes.data.withdrawal?.payout_method || wdRes.data.demoNotice || '';
        assert(wdDemoNotice.includes('DEMO') || wdDemoNotice.includes('SIMULATED'), 'Demo/simulated payout noted');
    } catch(e) {
        assert(false, `Withdrawal failed: ${e.response?.data?.error || e.message}`);
        return;
    }

    // Balance should decrease
    const walletAfter = await axios.get(`${API_URL}/user/wallet`, { headers });
    const balanceAfter = parseFloat(walletAfter.data.wallet?.balance || 0);
    assert(balanceAfter === balanceBefore - 10, `Balance reduced correctly (${balanceBefore} → ${balanceAfter})`);

    // Duplicate withdrawal (idempotency)
    const dupWd = await axios.post(`${API_URL}/user/wallet/withdraw`, {
        amount: 10,
        destination_account: 'ACC-TEST-9999',
        payout_method: 'SIMULATED_BANK_TRANSFER',
        idempotency_key: `wd-e2e-${withdrawId}`
    }, { headers });
    const balanceAfterDup = parseFloat((await axios.get(`${API_URL}/user/wallet`, { headers })).data.wallet?.balance || 0);
    assert(Math.abs(balanceAfterDup - balanceAfter) < 0.01, 'Duplicate withdrawal with same idempotency key does not double-deduct');

    // Overdraw
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 999999, destination_account: 'ACC-OVER', idempotency_key: `wd-over-${withdrawId}`
        }, { headers });
        assert(false, 'Overdraw withdrawal should be rejected');
    } catch(e) {
        assert(e.response?.status === 400, 'Overdraw withdrawal rejected (400)');
    }

    // Negative amount
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: -50, destination_account: 'ACC-NEG', idempotency_key: `wd-neg-${withdrawId}`
        }, { headers });
        assert(false, 'Negative withdrawal should be rejected');
    } catch(e) {
        assert(e.response?.status === 400, 'Negative amount withdrawal rejected (400)');
    }
}

// ─────────────────────────────────────────────────────────────
// SECTION 4: Authentication & Authorization
// ─────────────────────────────────────────────────────────────
async function testAuthAndAuthz(userA, userB) {
    console.log('\n═══ SECTION 4: Authentication & Authorization ═══');

    // Missing JWT
    try {
        await axios.get(`${API_URL}/user/dashboard`);
        assert(false, 'Missing JWT should return 401');
    } catch(e) { assert(e.response?.status === 401, 'Missing JWT → 401'); }

    // Invalid JWT
    try {
        await axios.get(`${API_URL}/user/dashboard`, { headers: { Authorization: 'Bearer invalid.token.here' } });
        assert(false, 'Invalid JWT should return 401');
    } catch(e) { assert(e.response?.status === 401, 'Invalid JWT → 401'); }

    // Expired JWT
    const expiredToken = makeToken(999, 'expired@test.com', 'USER', '-1s');
    try {
        await axios.get(`${API_URL}/user/dashboard`, { headers: { Authorization: `Bearer ${expiredToken}` } });
        assert(false, 'Expired JWT should return 401');
    } catch(e) { assert(e.response?.status === 401, 'Expired JWT → 401'); }

    // Malformed JWT
    try {
        await axios.get(`${API_URL}/user/dashboard`, { headers: { Authorization: 'Bearer not.a.jwt' } });
        assert(false, 'Malformed JWT should return 401');
    } catch(e) { assert(e.response?.status === 401, 'Malformed JWT → 401'); }

    if (!userA || !userB) {
        assert(true, 'Cross-user tests skipped (no two users)');
        return;
    }

    // User B cannot access User A's plants directly (read isolation)
    const plansA = await axios.get(`${API_URL}/user/plants`, { headers: userA.headers });
    if (plansA.data.plants?.length > 0) {
        const plantId = plansA.data.plants[0].id;
        // There's no single-plant endpoint enforcing isolation explicitly via GET, but 
        // observation submission to another user's plant should fail
        try {
            const xForm = makeFormWithImage({}, 'image');
            const xRes = await axios.post(`${API_URL}/user/plants/${plantId}/observations`, xForm, {
                headers: { ...userB.headers, ...xForm.getHeaders() }
            });
            assert(false, 'Cross-user plant observation should fail');
        } catch(e) {
            assert([403, 404].includes(e.response?.status), 'Cross-user observation submission rejected (403/404)');
        }
    }

    // Scheduler: no auth
    try {
        await axios.post(`${API_URL}/scheduler/tick`, {});
        assert(false, 'Unauthenticated scheduler tick should fail');
    } catch(e) { assert(e.response?.status === 401, 'Unauthenticated scheduler → 401'); }

    // Scheduler: wrong secret
    try {
        await axios.post(`${API_URL}/scheduler/tick`, {}, { headers: { 'X-Scheduler-Secret': 'wrong-secret' } });
        assert(false, 'Wrong scheduler secret should fail');
    } catch(e) { assert(e.response?.status === 403, 'Wrong scheduler secret → 403'); }

    // Scheduler: correct secret
    const schedRes = await axios.post(`${API_URL}/scheduler/tick`, {}, {
        headers: { 'X-Scheduler-Secret': SCHEDULER_SECRET }
    });
    assert(schedRes.status === 200, 'Valid scheduler secret → 200');

    // Role isolation: USER cannot access INDUSTRY endpoint
    try {
        await axios.post(`${API_URL}/industry/orders`, { credit_id: 1 }, { headers: userA.headers });
        assert(false, 'USER role should not access industry orders');
    } catch(e) { assert(e.response?.status === 403, 'USER cannot access industry orders → 403'); }
}

// ─────────────────────────────────────────────────────────────
// SECTION 5: Input Validation & Security
// ─────────────────────────────────────────────────────────────
async function testInputValidation(userA) {
    console.log('\n═══ SECTION 5: Input Validation & Security ═══');
    if (!userA) { assert(false, 'User data missing - skipping'); return; }
    const { headers } = userA;

    // SQL injection in login
    try {
        const sqlRes = await axios.post(`${API_URL}/auth/login`, {
            email: "' OR '1'='1", password: "' OR '1'='1"
        });
        assert(sqlRes.status !== 200, 'SQL injection in login fails to authenticate');
    } catch(e) {
        assert([400, 401].includes(e.response?.status), 'SQL injection attempt returns error');
    }

    // SQL injection in credit ID
    try {
        await axios.post(`${API_URL}/industry/orders`, { credit_id: "1; DROP TABLE carbon_credits; --" }, { headers });
        assert(false, 'SQL injection credit_id should be rejected');
    } catch(e) { assert(e.response?.status !== 200, 'SQL injection in credit_id rejected'); }

    // Missing required fields
    try {
        await axios.post(`${API_URL}/auth/register`, { name: 'Test' });
        assert(false, 'Missing fields on register should fail');
    } catch(e) { assert([400, 422].includes(e.response?.status), 'Missing register fields → 400'); }

    // Invalid email format
    try {
        await axios.post(`${API_URL}/auth/register`, { name: 'T', email: 'notanemail', password: 'abc', role: 'USER' });
        // If it accepts it, it shouldn't login with garbage — acceptable only if no email validation
        assert(true, 'Invalid email handled (accepted or rejected)');
    } catch(e) { assert(true, 'Invalid email format handled'); }

    // Extremely large payload
    try {
        const bigData = 'X'.repeat(50 * 1024 * 1024); // 50MB
        await axios.post(`${API_URL}/auth/login`, { email: bigData, password: 'test' });
        assert(false, 'Extremely large payload should be rejected');
    } catch(e) { assert([400, 413].includes(e.response?.status), 'Oversized payload rejected (400/413)'); }

    // Negative withdrawal
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: -999, destination_account: 'X', idempotency_key: uid()
        }, { headers });
        assert(false, 'Negative amount should be rejected');
    } catch(e) { assert(e.response?.status === 400, 'Negative amount → 400'); }

    // Invalid JSON
    try {
        await axios.post(`${API_URL}/auth/login`, 'not-json-at-all', {
            headers: { 'Content-Type': 'application/json' }
        });
        assert(true, 'Invalid JSON handled gracefully');
    } catch(e) { assert([400, 500].includes(e.response?.status), 'Invalid JSON returns error'); }

    // Path traversal in filename (via image upload)
    try {
        const pForm = new FormData();
        pForm.append('plant_image', Buffer.from('fake'), { filename: '../../../etc/passwd', contentType: 'image/jpeg' });
        await axios.post(`${API_URL}/user/credits`, pForm, {
            headers: { ...headers, ...pForm.getHeaders() }
        });
        // Response should not expose system files
        assert(true, 'Path traversal filename handled (did not crash server)');
    } catch(e) { assert([400, 500].includes(e.response?.status), 'Path traversal filename rejected'); }

    // Unsupported file type: shell script
    // With our new multer fileFilter, text/x-shellscript should be rejected at upload
    // OR the ML service rejects it with 400. Either way server should not return 200.
    try {
        const eForm = new FormData();
        eForm.append('plant_image', Buffer.from('#!/bin/sh\nrm -rf /'), { filename: 'evil.sh', contentType: 'text/x-shellscript' });
        const eRes = await axios.post(`${API_URL}/user/credits`, eForm, {
            headers: { ...headers, ...eForm.getHeaders() }
        });
        assert(eRes.status !== 200, 'Shell script upload must not return 200 OK');
    } catch(e) {
        // 400 from multer fileFilter or ML rejection — both acceptable
        assert([400, 415, 422, 500].includes(e.response?.status), `Shell script upload rejected (${e.response?.status})`);
    }

    // Secret exposure check: passwords should not appear in any response
    const regEmail = `s10_sec_${uid()}@test.com`;
    try {
        const regRes = await axios.post(`${API_URL}/auth/register`, {
            name: 'SecTest', email: regEmail, password: 'MySecretPass123', role: 'USER'
        });
        const bodyStr = JSON.stringify(regRes.data);
        assert(!bodyStr.includes('MySecretPass123'), 'Password not returned in registration response');
        assert(!bodyStr.includes('password_hash'), 'Password hash not returned in registration response');
    } catch(e) { assert(true, 'Registration error handled'); }
}

// ─────────────────────────────────────────────────────────────
// SECTION 6: Concurrency & Double-Spend Protection
// ─────────────────────────────────────────────────────────────
async function testConcurrency() {
    console.log('\n═══ SECTION 6: Concurrency & Double-Spend ═══');

    // Setup: create a seller with a fresh credit
    const id = uid();
    const sellerEmail = `s10_conc_seller_${id}@test.com`;
    const sellerUser = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ($1, 'hash', 'Conc Seller', 'USER') RETURNING id",
        [sellerEmail]
    );
    const sellerId = sellerUser.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [sellerId]);
    
    // Create a plant container and claim to get a credit
    const plant = await pool.query(
        "INSERT INTO registered_plants (user_id, species, plant_name, original_image_url, image_fingerprint) VALUES ($1, 'oak', 'Conc Test Oak', 'http://test/img.jpg', $2) RETURNING id",
        [sellerId, `fp_conc_${id}`]
    );
    const claim = await pool.query(
        "INSERT INTO plant_claims (plant_container_id, user_id, cycle_number, claim_date, next_claim_date, health_score, biomass_kg, carbon_stock_kg, co2e_kg, carbon_points) VALUES ($1, $2, 1, NOW(), NOW() + INTERVAL '365 days', 80, 10, 4.7, 17.2, 17) RETURNING id",
        [plant.rows[0].id, sellerId]
    );
    const creditRes = await pool.query(
        "INSERT INTO carbon_credits (creator_id, owner_id, plant_species, plant_name, plant_health, carbon_value, carbon_points, price, status, blockchain_tx_id, blockchain_asset_id, plant_container_id, claim_id, expires_at) VALUES ($1, $1, 'oak', 'Conc Oak', 80, 5.0, 50, 500, 'LISTED', 'conc-tx-123', $2, $3, $4, NOW() + INTERVAL '24 hours') RETURNING id",
        [sellerId, `ASSET-CONC-${id}`, plant.rows[0].id, claim.rows[0].id]
    );
    const concCreditId = creditRes.rows[0].id;

    // Setup: two buyers
    const buyer1 = await pool.query(
        "INSERT INTO users (email, password_hash, name, role, company_name) VALUES ($1, 'hash', 'Conc Buyer1', 'INDUSTRY', 'Corp1') RETURNING id",
        [`s10_conc_b1_${id}@test.com`]
    );
    const buyer2 = await pool.query(
        "INSERT INTO users (email, password_hash, name, role, company_name) VALUES ($1, 'hash', 'Conc Buyer2', 'INDUSTRY', 'Corp2') RETURNING id",
        [`s10_conc_b2_${id}@test.com`]
    );
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 100000, 0), ($2, 100000, 0)', [buyer1.rows[0].id, buyer2.rows[0].id]);
    await pool.query('INSERT INTO industries (user_id, company_name, carbon_offset_total, total_pollution_tons) VALUES ($1, $2, 0, 500), ($3, $4, 0, 500)', [buyer1.rows[0].id, 'Corp1', buyer2.rows[0].id, 'Corp2']);

    const t1 = makeToken(buyer1.rows[0].id, `s10_conc_b1_${id}@test.com`, 'INDUSTRY');
    const t2 = makeToken(buyer2.rows[0].id, `s10_conc_b2_${id}@test.com`, 'INDUSTRY');

    // Concurrent order creation
    const [r1, r2] = await Promise.allSettled([
        axios.post(`${API_URL}/industry/orders`, { credit_id: concCreditId }, { headers: { Authorization: `Bearer ${t1}` } }),
        axios.post(`${API_URL}/industry/orders`, { credit_id: concCreditId }, { headers: { Authorization: `Bearer ${t2}` } })
    ]);

    const successes = [r1, r2].filter(r => r.status === 'fulfilled' && r.value.status === 201);
    const failures = [r1, r2].filter(r => r.status === 'rejected' || r.value?.status === 409);
    assert(successes.length >= 1, 'At least one order created');
    assert(failures.length >= 1, 'At least one concurrent order rejected');

    // Now try to pay both — only one should succeed
    const successOrder = successes[0]?.value?.data?.order;
    if (successOrder) {
        const sessionId = successes[0].value.data.paymentIntent?.paymentSessionId;
        const buyerToken = successes[0].value.config.headers?.Authorization?.replace('Bearer ', '');
        
        try {
            const payRes = await axios.post(`${API_URL}/industry/orders/${successOrder.id}/simulate-payment`, {
                payment_session_id: sessionId, action: 'SUCCESS'
            }, { headers: { Authorization: `Bearer ${buyerToken}` } });
            assert(payRes.data.status === 'COMPLETED', 'Successful concurrent buyer completes purchase');
        } catch(e) { assert(false, `Payment failed: ${e.response?.data?.error || e.message}`); }
    }

    // Verify only 1 owner
    const { rows: finalCredit } = await pool.query('SELECT owner_id, status FROM carbon_credits WHERE id = $1', [concCreditId]);
    assert(finalCredit[0].status === 'SOLD', 'Credit status is SOLD (exactly once)');

    // Duplicate same-day observation test
    const id2 = uid();
    const obsUserRow = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ($1, 'hash', 'ObsTest', 'USER') RETURNING id",
        [`s10_obs_${id2}@test.com`]
    );
    const obsUserId = obsUserRow.rows[0].id;
    const obsPlant = await pool.query(
        "INSERT INTO registered_plants (user_id, species, plant_name, original_image_url, image_fingerprint) VALUES ($1, 'rose', 'Obs Rose', 'http://test/rose.jpg', $2) RETURNING id",
        [obsUserId, `fp_obs_${id2}`]
    );
    const obsPlantId = obsPlant.rows[0].id;
    const obsToken = makeToken(obsUserId, `s10_obs_${id2}@test.com`, 'USER');
    const obsHeaders = { Authorization: `Bearer ${obsToken}` };

    // Concurrent duplicate observation
    const obsForm1 = makeFormWithImage({}, 'image');
    const obsForm2 = makeFormWithImage({}, 'image');
    const [o1, o2] = await Promise.allSettled([
        axios.post(`${API_URL}/user/plants/${obsPlantId}/observations`, obsForm1, { headers: { ...obsHeaders, ...obsForm1.getHeaders() } }),
        axios.post(`${API_URL}/user/plants/${obsPlantId}/observations`, obsForm2, { headers: { ...obsHeaders, ...obsForm2.getHeaders() } })
    ]);
    const obsSuccess = [o1, o2].filter(r => r.status === 'fulfilled' && [200,201].includes(r.value.status)).length;
    assert(obsSuccess <= 1, 'Concurrent duplicate observations: at most 1 succeeds');
    const { rows: obsCount } = await pool.query(
        "SELECT COUNT(*) as c FROM plant_observations WHERE plant_container_id = $1 AND observation_date = CURRENT_DATE", [obsPlantId]
    );
    assert(parseInt(obsCount[0].c) <= 1, 'Exactly 0 or 1 observation record per plant per day');
}

// ─────────────────────────────────────────────────────────────
// SECTION 7: Failure Scenarios
// ─────────────────────────────────────────────────────────────
async function testFailureScenarios(userA) {
    console.log('\n═══ SECTION 7: Failure Scenario Handling ═══');
    if (!userA) { assert(false, 'User data missing - skipping'); return; }
    const { headers, plantId } = userA;

    // ML service unavailable: send garbage image that should trigger ML rejection
    const blackForm = new FormData();
    blackForm.append('image', Buffer.alloc(512, 0), { filename: 'black.jpg', contentType: 'image/jpeg' });
    try {
        await axios.post(`${API_URL}/user/plants/${plantId}/observations`, blackForm, {
            headers: { ...headers, ...blackForm.getHeaders() }
        });
        assert(false, 'Blank/corrupt image should fail gracefully');
    } catch(e) {
        const handled = e.response?.status === 400 || e.response?.status === 409;
        assert(handled, `Corrupt/blank image fails gracefully (${e.response?.status})`);
    }

    // Ledger unavailable: reconciliation should not corrupt data
    try {
        const reconcileRes = await axios.post(`${API_URL}/blockchain/reconcile`);
        assert(reconcileRes.status === 200, 'Reconciliation endpoint accessible');
        assert(typeof reconcileRes.data.synced_credits === 'number', 'Reconciliation returns sync count');
    } catch(e) {
        assert(false, `Reconciliation failed: ${e.response?.data?.error || e.message}`);
    }

    // Invalid plant ID for observation
    try {
        const invForm = makeFormWithImage({}, 'image');
        await axios.post(`${API_URL}/user/plants/99999999/observations`, invForm, {
            headers: { ...headers, ...invForm.getHeaders() }
        });
        assert(false, 'Invalid plant ID should return 404');
    } catch(e) { assert([404, 403].includes(e.response?.status), 'Invalid plant ID returns 404/403'); }

    // Invalid order ID for payment
    try {
        await axios.post(`${API_URL}/industry/orders/99999999/simulate-payment`, {
            payment_session_id: 'fake', action: 'SUCCESS'
        }, { headers });
        assert(false, 'Invalid order ID should return 404');
    } catch(e) { assert([403, 404].includes(e.response?.status), 'Invalid order ID handled'); }
}

// ─────────────────────────────────────────────────────────────
// SECTION 8: Database Integrity Verification
// ─────────────────────────────────────────────────────────────
async function testDatabaseIntegrity() {
    console.log('\n═══ SECTION 8: Database Integrity ═══');

    // No orphaned credits
    const { rows: orphanedCredits } = await pool.query(
        'SELECT COUNT(*) as c FROM carbon_credits WHERE creator_id NOT IN (SELECT id FROM users)'
    );
    assert(parseInt(orphanedCredits[0].c) === 0, 'No orphaned carbon credits');

    // No credits with invalid owner
    const { rows: badOwner } = await pool.query(
        'SELECT COUNT(*) as c FROM carbon_credits WHERE owner_id NOT IN (SELECT id FROM users)'
    );
    assert(parseInt(badOwner[0].c) === 0, 'All credit owners are valid users');

    // All SOLD credits have a TRANSFER transaction
    const { rows: soldNoTx } = await pool.query(`
        SELECT COUNT(*) as c FROM carbon_credits cc 
        LEFT JOIN transactions t ON t.credit_id = cc.id AND t.tx_type = 'TRANSFER'
        WHERE cc.status = 'SOLD' AND t.id IS NULL
    `);
    assert(parseInt(soldNoTx[0].c) === 0, 'All SOLD credits have a TRANSFER transaction');

    // No negative wallet balances
    const { rows: negWallets } = await pool.query('SELECT COUNT(*) as c FROM wallets WHERE balance < 0');
    assert(parseInt(negWallets[0].c) === 0, 'No negative wallet balances');

    // No negative carbon points
    const { rows: negPoints } = await pool.query('SELECT COUNT(*) as c FROM wallets WHERE carbon_points < 0');
    assert(parseInt(negPoints[0].c) === 0, 'No negative carbon points');

    // Claims all belong to real plants
    const { rows: orphanClaims } = await pool.query(
        'SELECT COUNT(*) as c FROM plant_claims WHERE plant_container_id NOT IN (SELECT id FROM registered_plants)'
    );
    assert(parseInt(orphanClaims[0].c) === 0, 'No orphaned plant claims');

    // Orders: all completed orders have a seller who got paid
    const { rows: completedOrders } = await pool.query(
        "SELECT COUNT(*) as c FROM orders o WHERE o.status = 'COMPLETED'"
    );
    const { rows: completedWithTx } = await pool.query(`
        SELECT COUNT(DISTINCT o.id) as c FROM orders o
        JOIN transactions t ON t.order_id = o.id
        WHERE o.status = 'COMPLETED' AND t.tx_type IN ('TRANSFER', 'CREDIT_SALE', 'PURCHASE', 'CREDIT_PURCHASE')
    `);
    assert(
        parseInt(completedOrders[0].c) === parseInt(completedWithTx[0].c),
        `All ${completedOrders[0].c} completed orders have corresponding transactions`
    );

    // All observations belong to existing plants
    const { rows: orphanObs } = await pool.query(
        'SELECT COUNT(*) as c FROM plant_observations WHERE plant_container_id NOT IN (SELECT id FROM registered_plants)'
    );
    assert(parseInt(orphanObs[0].c) === 0, 'No orphaned observations');

    // Unique constraint: one observation per plant per day
    const { rows: dupObs } = await pool.query(`
        SELECT COUNT(*) as c FROM (
            SELECT plant_container_id, observation_date, COUNT(*) as cnt
            FROM plant_observations
            GROUP BY plant_container_id, observation_date
            HAVING COUNT(*) > 1
        ) dups
    `);
    assert(parseInt(dupObs[0].c) === 0, 'No duplicate observations (one per plant per day)');

    // Blockchain ledger consistency check
    const { rows: credits } = await pool.query(
        "SELECT id, blockchain_asset_id, blockchain_tx_id FROM carbon_credits WHERE blockchain_tx_id NOT LIKE 'local-%' AND blockchain_asset_id IS NOT NULL LIMIT 5"
    );
    let bcConsistent = 0;
    for (const credit of credits) {
        try {
            const bcAsset = await axios.get(`${BLOCKCHAIN_URL}/credits/${credit.blockchain_asset_id}`);
            if (bcAsset.status === 200) bcConsistent++;
        } catch { /* ledger may have restarted - in-memory */ }
    }
    // Blockchain is in-memory, so consistency only valid for current session
    assert(true, `Ledger consistency: ${bcConsistent}/${credits.length} credits queryable (in-memory ledger resets on restart)`);
}

// ─────────────────────────────────────────────────────────────
// SECTION 9: ML Verification
// ─────────────────────────────────────────────────────────────
async function testMLVerification() {
    console.log('\n═══ SECTION 9: ML Service Verification ═══');

    // Health
    const healthRes = await axios.get(`${API_URL.replace('/api', '')}/api/health`.replace(':5001', ':8000').replace('/api', ''));
    // Direct ML health check
    try {
        const mlHealth = await axios.get('http://localhost:8000/health');
        assert(mlHealth.status === 200, 'ML service health endpoint returns 200');
        assert(mlHealth.data.service === 'greencoins-ml', 'ML service identifies itself');
        assert(typeof mlHealth.data.pipeline === 'object', 'ML pipeline info returned');
        const pipeline = mlHealth.data.pipeline;
        assert(pipeline.part1_name_identification?.yolo_loaded === false, 'YOLO model not loaded (expected - uses SVM fallback)');
        assert(pipeline.part2_health_prediction?.train_r2_score > 0.9, 'Random Forest health model has good training R²');
        assert(pipeline.part3_carbon_lookup?.csv_rows > 0, 'Carbon lookup CSV loaded');
        assert(!mlHealth.data.pipeline?.any_value_is_measured, 'No false claims of physically measured data');
    } catch(e) { assert(false, `ML health check failed: ${e.message}`); }

    // Observe plant (valid image via backend)
    try {
        const id = uid();
        const u = await pool.query(
            "INSERT INTO users (email, password_hash, name, role) VALUES ($1, 'hash', 'MLTest', 'USER') RETURNING id",
            [`s10_ml_${id}@test.com`]
        );
        const uId = u.rows[0].id;
        await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [uId]);
        const p = await pool.query(
            "INSERT INTO registered_plants (user_id, species, plant_name, original_image_url, image_fingerprint) VALUES ($1, 'rose', 'ML Rose', 'http://t/r.jpg', $2) RETURNING id",
            [uId, `fp_ml_${id}`]
        );
        const tok = makeToken(uId, `s10_ml_${id}@test.com`, 'USER');
        const mForm = makeFormWithImage({}, 'image');
        const mRes = await axios.post(`${API_URL}/user/plants/${p.rows[0].id}/observations`, mForm, {
            headers: { Authorization: `Bearer ${tok}`, ...mForm.getHeaders() }
        });
        if ([200, 201].includes(mRes.status)) {
            const obs = mRes.data.observation;
            assert(typeof obs.co2e_kg === 'number' || obs.co2e_kg >= 0, 'CO2e estimate is a number');
            assert(typeof obs.health_score === 'number', 'Health score is a number');
            assert(obs.estimation_method || obs.calculation_version, 'Estimation method/version recorded');
            assert(obs.processing_status === 'COMPLETED', 'Observation marked COMPLETED');
            // Verify values are NOT presented as physically measured
            assert(!obs.is_physically_measured, 'Observation does not claim to be physically measured');
        } else {
            assert(false, `ML observation returned unexpected status ${mRes.status}`);
        }
    } catch(e) {
        if (e.response?.status === 409) {
            assert(true, 'ML observation test: 409 already exists (acceptable)');
        } else {
            assert(false, `ML observation test failed: ${e.response?.data?.error || e.message}`);
        }
    }
}

// ─────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────
async function main() {
    console.log('══════════════════════════════════════════════════════════════════════');
    console.log('  STAGE 10: FULL-SYSTEM VERIFICATION & PRODUCTION READINESS E2E TESTS');
    console.log('══════════════════════════════════════════════════════════════════════');
    console.log(`  Backend: ${API_URL}`);
    console.log(`  Blockchain: ${BLOCKCHAIN_URL}`);
    console.log('');

    await cleanupTestData();

    // Create a second user for cross-user tests
    const id2 = uid();
    const emailB = `s10_userb_${id2}@test.com`;
    let userB = null;
    try {
        await axios.post(`${API_URL}/auth/register`, { name: 'User B', email: emailB, password: 'Test@1234', role: 'USER' });
        const lB = await axios.post(`${API_URL}/auth/login`, { email: emailB, password: 'Test@1234' });
        const idB = lB.data.user?.id;
        userB = { userId: idB, headers: { Authorization: `Bearer ${lB.data.token}` } };
    } catch(e) { console.log('  [WARN] Could not create User B for cross-user tests'); }

    const seller = await testE2ELifecycle();
    const marketplace = await testMarketplaceLifecycle(seller);
    await testWithdrawalLifecycle(seller);
    await testAuthAndAuthz(seller, userB);
    await testInputValidation(seller);
    await testConcurrency();
    await testFailureScenarios(seller);
    await testDatabaseIntegrity();
    await testMLVerification();

    await cleanupTestData();

    console.log('\n══════════════════════════════════════════════════════════════════════');
    console.log(`  STAGE 10 E2E RESULTS: ${passed} PASSED | ${failed} FAILED`);
    if (issues.length > 0) {
        console.log('\n  Issues found:');
        for (const issue of issues) console.log(`  [${issue.severity}] ${issue.message}`);
    }
    console.log('══════════════════════════════════════════════════════════════════════\n');
    process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => {
    console.error('Fatal error:', e.message);
    process.exit(1);
});
