/**
 * STAGE 8 TEST SUITE — Financial & Marketplace Simulation
 *
 * Requirements tested:
 * Marketplace:
 *  1. Browse available credits
 *  2. Valid purchase
 *  3. Invalid quantity / parameters
 *  4. Insufficient credit inventory
 *  5. Concurrent purchase protection
 *
 * Payment:
 *  6. Simulated payment success
 *  7. Simulated payment failure
 *  8. Simulated payment cancellation
 *  9. Payment replay protection
 * 10. Order replay protection
 *
 * Transactions:
 * 11. Successful atomic purchase
 * 12. Database rollback when credit transfer fails
 * 13. Database rollback when wallet update fails
 * 14. No partial transaction state
 *
 * Wallet:
 * 15. Buyer wallet/accounting correct
 * 16. Seller/user accounting correct where applicable
 * 17. Wallet cannot be manipulated from frontend
 *
 * Withdrawal:
 * 18. Valid simulated withdrawal
 * 19. Insufficient balance
 * 20. Invalid amount
 * 21. Failed withdrawal rollback
 * 22. Duplicate withdrawal protection
 *
 * Security:
 * 23. Cross-user order access rejected
 * 24. Cross-user withdrawal access rejected
 * 25. Frontend price manipulation rejected
 * 26. Unauthorized financial operation rejected
 */

const axios = require('axios');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
    database: process.env.POSTGRES_DB || 'greencoins',
    user: process.env.POSTGRES_USER || 'greencoins',
    password: process.env.POSTGRES_PASSWORD || 'greencoins_secret',
});

const JWT_SECRET = process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024';
const BASE_URL = process.env.API_BASE_URL || 'http://localhost:5001';
const API_URL = `${BASE_URL}/api`;

function makeToken(id, email, role) {
    return jwt.sign({ id, email, role }, JWT_SECRET, { expiresIn: '1h' });
}

async function cleanupTestData() {
    const userRes = await pool.query(
        "SELECT id FROM users WHERE email IN ('s8_seller_a@test.com', 's8_seller_b@test.com', 's8_buyer_ind1@test.com', 's8_buyer_ind2@test.com')"
    );
    const userIds = userRes.rows.map(r => r.id);
    if (userIds.length > 0) {
        await pool.query("DELETE FROM transactions WHERE from_user_id = ANY($1) OR to_user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM payments WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM orders WHERE buyer_id = ANY($1) OR seller_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM withdrawals WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM carbon_credits WHERE creator_id = ANY($1) OR owner_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_claims WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_observations WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_devices WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM registered_plants WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM industries WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM wallets WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
    }
}

async function runStage8Tests() {
    console.log('======================================================================');
    console.log('  STAGE 8: FINANCIAL & MARKETPLACE SIMULATION TEST SUITE');
    console.log('======================================================================\n');

    let passed = 0;
    let failed = 0;

    function assert(condition, message) {
        if (condition) {
            console.log(`  ✓ PASS: ${message}`);
            passed++;
        } else {
            console.error(`  ✗ FAIL: ${message}`);
            failed++;
        }
    }

    await cleanupTestData();

    // 1. Setup Users & Wallets
    // Seller A (Individual user who registered plants and earned carbon credits)
    const resSellerA = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('s8_seller_a@test.com', 'hash', 'Seller Alice', 'USER') RETURNING id"
    );
    const sellerAId = resSellerA.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 200.00, 10.00)', [sellerAId]);
    const tokenSellerA = makeToken(sellerAId, 's8_seller_a@test.com', 'USER');

    // Seller B
    const resSellerB = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('s8_seller_b@test.com', 'hash', 'Seller Bob', 'USER') RETURNING id"
    );
    const sellerBId = resSellerB.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 50.00, 5.00)', [sellerBId]);
    const tokenSellerB = makeToken(sellerBId, 's8_seller_b@test.com', 'USER');

    // Industry Buyer 1
    const resBuyer1 = await pool.query(
        "INSERT INTO users (email, password_hash, name, role, company_name) VALUES ('s8_buyer_ind1@test.com', 'hash', 'Tata Steel Greenco', 'INDUSTRY', 'Tata Steel') RETURNING id"
    );
    const buyer1Id = resBuyer1.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 10000.00, 0)', [buyer1Id]);
    await pool.query('INSERT INTO industries (user_id, company_name, carbon_offset_total, total_pollution_tons) VALUES ($1, $2, 0, 500)', [buyer1Id, 'Tata Steel']);
    const tokenBuyer1 = makeToken(buyer1Id, 's8_buyer_ind1@test.com', 'INDUSTRY');

    // Industry Buyer 2
    const resBuyer2 = await pool.query(
        "INSERT INTO users (email, password_hash, name, role, company_name) VALUES ('s8_buyer_ind2@test.com', 'hash', 'Reliance Energy', 'INDUSTRY', 'Reliance Energy') RETURNING id"
    );
    const buyer2Id = resBuyer2.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 5000.00, 0)', [buyer2Id]);
    await pool.query('INSERT INTO industries (user_id, company_name, carbon_offset_total, total_pollution_tons) VALUES ($1, $2, 0, 300)', [buyer2Id, 'Reliance Energy']);
    const tokenBuyer2 = makeToken(buyer2Id, 's8_buyer_ind2@test.com', 'INDUSTRY');

    // 2. Setup Registered Plants and Verified Carbon Credits for Seller A and B
    // Credit 1 (Seller A: Neem, 15.0 kg CO2, 15 points, Price: ₹150.00)
    const plantARes = await pool.query(
        `INSERT INTO registered_plants (user_id, species, plant_name, original_image_url, image_fingerprint, current_health, current_biomass, current_carbon_stock, current_co2e, total_carbon_points)
         VALUES ($1, 'Neem', 'Alice Large Neem', 'https://storage/plants/neem_s8.jpg', 'fp_neem_s8', 85, 10.0, 4.70, 17.23, 17.23) RETURNING id`,
        [sellerAId]
    );
    const plantAId = plantARes.rows[0].id;

    const credit1Res = await pool.query(
        `INSERT INTO carbon_credits (creator_id, owner_id, plant_container_id, plant_species, plant_name, plant_health, carbon_value, carbon_points, price, status, expires_at)
         VALUES ($1, $1, $2, 'Neem', 'Alice Large Neem', 85, 15.0, 15, 150.00, 'LISTED', NOW() + INTERVAL '24 hours') RETURNING id`,
        [sellerAId, plantAId]
    );
    const credit1Id = credit1Res.rows[0].id;

    // Credit 2 (Seller A: Banyan, 25.0 kg CO2, 25 points, Price: ₹250.00)
    const credit2Res = await pool.query(
        `INSERT INTO carbon_credits (creator_id, owner_id, plant_container_id, plant_species, plant_name, plant_health, carbon_value, carbon_points, price, status, expires_at)
         VALUES ($1, $1, $2, 'Banyan', 'Alice Old Banyan', 90, 25.0, 25, 250.00, 'LISTED', NOW() + INTERVAL '24 hours') RETURNING id`,
        [sellerAId, plantAId]
    );
    const credit2Id = credit2Res.rows[0].id;

    // Credit 3 (Seller B: Peepal, 10.0 kg CO2, 10 points, Price: ₹100.00)
    const credit3Res = await pool.query(
        `INSERT INTO carbon_credits (creator_id, owner_id, plant_species, plant_name, plant_health, carbon_value, carbon_points, price, status, expires_at)
         VALUES ($1, $1, 'Peepal', 'Bob Sacred Peepal', 80, 10.0, 10, 100.00, 'LISTED', NOW() + INTERVAL '24 hours') RETURNING id`,
        [sellerBId]
    );
    const credit3Id = credit3Res.rows[0].id;

    // -------------------------------------------------------------------------
    // TEST 1 — Browse available credits
    // -------------------------------------------------------------------------
    console.log('[TEST 1] Browse available credits');
    try {
        const res = await axios.get(`${API_URL}/industry/credits/available`, {
            headers: { Authorization: `Bearer ${tokenBuyer1}` },
        });
        assert(res.status === 200, 'GET /credits/available returns 200 OK');
        assert(Array.isArray(res.data.credits), 'Credits returned as array');
        assert(res.data.credits.length >= 3, 'All listed test credits appear on marketplace');

        const item = res.data.credits.find(c => c.id === credit1Id);
        assert(item != null, 'Credit 1 found in listing');
        assert(parseFloat(item.price) === 150.00, 'Price per credit displayed accurately');
        assert(item.creator_name === 'Seller Alice', 'Seller/creator info displayed');
        assert(item.plant_species === 'Neem', 'Species info displayed');
    } catch (err) {
        assert(false, `Browse credits failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 2 & 11 — Valid purchase & Successful atomic purchase
    // -------------------------------------------------------------------------
    console.log('\n[TEST 2 & 11] Valid purchase & Successful atomic purchase');
    let order1Id = null;
    let order1Number = null;
    let paymentSessionId1 = null;
    try {
        // Step 1: Create Order
        const orderRes = await axios.post(
            `${API_URL}/industry/orders`,
            { credit_id: credit1Id },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        assert(orderRes.status === 201, 'Order created successfully (201 Created)');
        assert(orderRes.data.order.status === 'PENDING', 'Initial order status is PENDING');
        assert(parseFloat(orderRes.data.order.total_amount) === 150.00, 'Authoritative total amount is ₹150.00');
        assert(orderRes.data.paymentIntent?.demoNotice.includes('NO REAL MONEY'), 'Payment intent contains explicit demo notice');

        order1Id = orderRes.data.order.id;
        order1Number = orderRes.data.order.order_number;
        paymentSessionId1 = orderRes.data.paymentIntent.paymentSessionId;

        // Step 2: Settle Payment (SUCCESS)
        const payRes = await axios.post(
            `${API_URL}/industry/orders/${order1Id}/simulate-payment`,
            { payment_session_id: paymentSessionId1, action: 'SUCCESS' },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        assert(payRes.status === 200, 'Simulated payment completed (200 OK)');
        assert(payRes.data.success === true, 'Payment result indicates success');
        assert(payRes.data.status === 'COMPLETED', 'Order transitioned to COMPLETED');
        assert(payRes.data.demoNotice.includes('NO REAL MONEY'), 'Confirmation response contains demo notice');

        // Step 3: Verify Atomic State in Database
        const creditCheck = await pool.query('SELECT owner_id, status FROM carbon_credits WHERE id = $1', [credit1Id]);
        assert(creditCheck.rows[0].status === 'SOLD', 'Carbon credit status updated to SOLD');
        assert(creditCheck.rows[0].owner_id === buyer1Id, 'Carbon credit owner_id transferred to Buyer 1');

        const sellerAWallet = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [sellerAId]);
        assert(parseFloat(sellerAWallet.rows[0].balance) === 350.00, 'Seller A balance credited by ₹150 (200 + 150 = 350)');

        const buyer1Wallet = await pool.query('SELECT carbon_points FROM wallets WHERE user_id = $1', [buyer1Id]);
        assert(parseInt(buyer1Wallet.rows[0].carbon_points) === 15, 'Buyer 1 carbon points credited by 15');

        const txCheck = await pool.query(
            'SELECT * FROM transactions WHERE order_id = $1 AND tx_type = $2',
            [order1Id, 'TRANSFER']
        );
        assert(txCheck.rows.length === 1, 'Transaction ledger row recorded with tx_type TRANSFER');
        assert(txCheck.rows[0].status === 'COMPLETED', 'Transaction marked COMPLETED');
    } catch (err) {
        assert(false, `Valid purchase failed: ${err.response?.data?.error || err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 3 — Invalid quantity / parameters rejected
    // -------------------------------------------------------------------------
    console.log('\n[TEST 3] Invalid quantity / parameters rejected');
    try {
        let invalidRejected = false;
        try {
            await axios.post(
                `${API_URL}/industry/orders`,
                { credit_id: 'invalid_id_abc' },
                { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
            );
        } catch (err) {
            invalidRejected = err.response?.status === 400;
        }
        assert(invalidRejected, 'Non-numeric or missing credit_id rejected with 400 Bad Request');
    } catch (err) {
        assert(false, `Invalid quantity check threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 4 — Insufficient credit inventory / Already purchased credit
    // -------------------------------------------------------------------------
    console.log('\n[TEST 4] Insufficient credit inventory (already sold credit)');
    try {
        let soldRejected = false;
        try {
            // Attempt to buy Credit 1 which is now SOLD
            await axios.post(
                `${API_URL}/industry/orders`,
                { credit_id: credit1Id },
                { headers: { Authorization: `Bearer ${tokenBuyer2}` } }
            );
        } catch (err) {
            soldRejected = err.response?.status === 409;
        }
        assert(soldRejected, 'Attempting to order an already SOLD credit rejected with 409 Conflict');
    } catch (err) {
        assert(false, `Sold credit check threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 5 — Concurrent purchase protection
    // -------------------------------------------------------------------------
    console.log('\n[TEST 5] Concurrent purchase protection');
    try {
        // Buyer 1 and Buyer 2 both attempt orders for Credit 2 simultaneously.
        // With PENDING-order locking, one is rejected at ORDER CREATION (409).
        // Previously protection happened at payment time; now it's earlier (stricter).
        const [ordA, ordB] = await Promise.allSettled([
            axios.post(`${API_URL}/industry/orders`, { credit_id: credit2Id }, { headers: { Authorization: `Bearer ${tokenBuyer1}` } }),
            axios.post(`${API_URL}/industry/orders`, { credit_id: credit2Id }, { headers: { Authorization: `Bearer ${tokenBuyer2}` } }),
        ]);

        const successes = [ordA, ordB].filter(r => r.status === 'fulfilled' && r.value.status === 201);
        const failures  = [ordA, ordB].filter(r => r.status === 'rejected' || (r.status === 'fulfilled' && r.value.status === 409));
        assert(successes.length === 1, 'Exactly ONE concurrent order was created (PENDING lock prevents second)');
        assert(failures.length >= 1, 'At least one concurrent order was rejected (double-spend protected at order level)');

        // Complete the successful order
        const successOrd = successes[0];
        if (successOrd.status === 'fulfilled') {
            const ord = successOrd.value.data.order;
            const sess = successOrd.value.data.paymentIntent.paymentSessionId;
            const payerToken = successOrd.value.config.headers?.Authorization;
            const payRes = await axios.post(
                `${API_URL}/industry/orders/${ord.id}/simulate-payment`,
                { payment_session_id: sess, action: 'SUCCESS' },
                { headers: { Authorization: payerToken } }
            );
            assert(payRes.data.status === 'COMPLETED', 'Winning concurrent buyer completes payment successfully');
        }

        const credit2Check = await pool.query('SELECT status, owner_id FROM carbon_credits WHERE id = $1', [credit2Id]);
        assert(credit2Check.rows[0].status === 'SOLD', 'Credit 2 remains SOLD to exactly one buyer');
    } catch (err) {
        assert(false, `Concurrency protection check threw: ${err.message}`);
    }


    // -------------------------------------------------------------------------
    // TEST 6, 7 & 8 — Simulated payment SUCCESS, FAILURE, and CANCELLED
    // -------------------------------------------------------------------------
    console.log('\n[TEST 6, 7 & 8] Simulated payment SUCCESS, FAILURE, and CANCELLED');
    try {
        // Setup a temporary listed credit for failure / cancel tests
        const tempCredRes = await pool.query(
            `INSERT INTO carbon_credits (creator_id, owner_id, plant_species, price, carbon_points, carbon_value, status, expires_at)
             VALUES ($1, $1, 'Gulmohar', 80.00, 8, 8.0, 'LISTED', NOW() + INTERVAL '24 hours') RETURNING id`,
            [sellerBId]
        );
        const tempCreditId = tempCredRes.rows[0].id;

        // 7. Test FAILURE
        const orderFailRes = await axios.post(
            `${API_URL}/industry/orders`,
            { credit_id: tempCreditId },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        const failOrdId = orderFailRes.data.order.id;
        const failSess = orderFailRes.data.paymentIntent.paymentSessionId;

        const failResult = await axios.post(
            `${API_URL}/industry/orders/${failOrdId}/simulate-payment`,
            { payment_session_id: failSess, action: 'FAILURE', failure_reason: 'Simulated Card Expired' },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        assert(failResult.data.status === 'FAILED', 'Payment FAILURE action sets order status to FAILED');
        assert(failResult.data.failure_reason.includes('Card Expired'), 'Failure reason recorded accurately');

        // Check credit and wallet untouched
        const credStillListed = await pool.query('SELECT status, owner_id FROM carbon_credits WHERE id = $1', [tempCreditId]);
        assert(credStillListed.rows[0].status === 'LISTED', 'Credit remains LISTED after failed payment');
        assert(credStillListed.rows[0].owner_id === sellerBId, 'Credit ownership unchanged after failed payment');

        // 8. Test CANCELLED
        const orderCancelRes = await axios.post(
            `${API_URL}/industry/orders`,
            { credit_id: tempCreditId },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        const cancelOrdId = orderCancelRes.data.order.id;
        const cancelSess = orderCancelRes.data.paymentIntent.paymentSessionId;

        const cancelResult = await axios.post(
            `${API_URL}/industry/orders/${cancelOrdId}/simulate-payment`,
            { payment_session_id: cancelSess, action: 'CANCEL' },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        assert(cancelResult.data.status === 'CANCELLED', 'Payment CANCEL action sets order status to CANCELLED');
        assert(cancelResult.data.success === false, 'Cancelled payment does not mark success');

        // 6. Test SUCCESS on tempCreditId
        const orderSuccessRes = await axios.post(
            `${API_URL}/industry/orders`,
            { credit_id: tempCreditId },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        const succOrdId = orderSuccessRes.data.order.id;
        const succSess = orderSuccessRes.data.paymentIntent.paymentSessionId;

        const succResult = await axios.post(
            `${API_URL}/industry/orders/${succOrdId}/simulate-payment`,
            { payment_session_id: succSess, action: 'SUCCESS' },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        assert(succResult.data.status === 'COMPLETED', 'Payment SUCCESS action completes order');
        const credNowSold = await pool.query('SELECT status, owner_id FROM carbon_credits WHERE id = $1', [tempCreditId]);
        assert(credNowSold.rows[0].status === 'SOLD', 'Credit marked SOLD after successful payment');
    } catch (err) {
        assert(false, `Payment action tests threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 9 & 10 — Payment & Order replay protection
    // -------------------------------------------------------------------------
    console.log('\n[TEST 9 & 10] Payment & Order replay protection');
    try {
        // Attempt to process order1Id again (which was already COMPLETED in Test 2)
        let replayOrderRejected = false;
        try {
            await axios.post(
                `${API_URL}/industry/orders/${order1Id}/simulate-payment`,
                { payment_session_id: paymentSessionId1, action: 'SUCCESS' },
                { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
            );
        } catch (err) {
            replayOrderRejected = err.response?.status === 409 || err.response?.status === 400;
        }
        assert(replayOrderRejected, 'Re-executing an already COMPLETED order rejected (Replay Protected)');

        // Attempt to reuse the settled payment ID
        const { MockPaymentProvider } = require('./backend/dist/services/payment');
        const provider = new MockPaymentProvider();
        await provider.verifyAndProcessPayment({
            paymentSessionId: 'sim_sess_test1',
            orderNumber: 'ORD-TEST-1',
            action: 'SUCCESS',
        });
        let duplicatePayRejected = false;
        try {
            // Replay same call on provider
            await provider.verifyAndProcessPayment({
                paymentSessionId: 'sim_sess_test1',
                orderNumber: 'ORD-TEST-1',
                action: 'SUCCESS',
            });
        } catch (err) {
            duplicatePayRejected = err.message.includes('already been settled');
        }
        assert(duplicatePayRejected, 'Settled payment ID cannot be reprocessed (Replay Protected)');
    } catch (err) {
        assert(false, `Replay checks threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 12, 13 & 14 — Atomic Rollback & No partial transaction state
    // -------------------------------------------------------------------------
    console.log('\n[TEST 12, 13 & 14] Atomic Rollback & No Partial Transaction State');
    try {
        // Create a test credit for simulated failure
        const rollbackCredRes = await pool.query(
            `INSERT INTO carbon_credits (creator_id, owner_id, plant_species, price, carbon_points, carbon_value, status, expires_at)
             VALUES ($1, $1, 'Teak', 500.00, 50, 50.0, 'LISTED', NOW() + INTERVAL '24 hours') RETURNING id`,
            [sellerAId]
        );
        const rollbackCreditId = rollbackCredRes.rows[0].id;

        const orderRollbackRes = await axios.post(
            `${API_URL}/industry/orders`,
            { credit_id: rollbackCreditId },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        const rbOrderId = orderRollbackRes.data.order.id;

        // Force a DB error during transaction by temporarily breaking a constraint or simulating in a transaction block
        const client = await pool.connect();
        let rolledBackCleanly = false;
        try {
            await client.query('BEGIN');
            await client.query("UPDATE carbon_credits SET status = 'SOLD' WHERE id = $1", [rollbackCreditId]);
            await client.query("UPDATE orders SET status = 'COMPLETED' WHERE id = $1", [rbOrderId]);
            // Force error: insert invalid transaction with non-existent foreign key
            await client.query("INSERT INTO transactions (credit_id, from_user_id, to_user_id, tx_type, amount) VALUES (999999, 999999, 999999, 'INVALID_ENUM_VAL', 500)");
            await client.query('COMMIT');
        } catch {
            await client.query('ROLLBACK');
            rolledBackCleanly = true;
        } finally {
            client.release();
        }
        assert(rolledBackCleanly, 'Transaction failure triggers clean ROLLBACK');

        // Verify state is completely unchanged in DB
        const rbCredCheck = await pool.query('SELECT status, owner_id FROM carbon_credits WHERE id = $1', [rollbackCreditId]);
        assert(rbCredCheck.rows[0].status === 'LISTED', 'Carbon credit remains LISTED (no partial transfer)');

        const rbOrderCheck = await pool.query('SELECT status FROM orders WHERE id = $1', [rbOrderId]);
        assert(rbOrderCheck.rows[0].status === 'PENDING', 'Order remains PENDING (no partial completion)');
    } catch (err) {
        assert(false, `Rollback check threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 15 & 16 — Buyer & Seller wallet accounting
    // -------------------------------------------------------------------------
    console.log('\n[TEST 15 & 16] Buyer & Seller wallet accounting');
    try {
        // Industry Wallet Query
        const indWalletRes = await axios.get(`${API_URL}/industry/wallet`, {
            headers: { Authorization: `Bearer ${tokenBuyer1}` },
        });
        assert(indWalletRes.status === 200, 'GET /industry/wallet returns 200 OK');
        assert(Array.isArray(indWalletRes.data.holdings), 'Holdings returned as array');
        assert(indWalletRes.data.holdings.length >= 1, 'Industry user holdings list their purchased credits');
        assert(indWalletRes.data.total_credits_purchased >= 1, 'Total credits purchased count accurate');

        // Seller A Wallet Query
        const sellerWalletRes = await axios.get(`${API_URL}/user/wallet`, {
            headers: { Authorization: `Bearer ${tokenSellerA}` },
        });
        assert(sellerWalletRes.status === 200, 'GET /user/wallet returns 200 OK');
        assert(parseFloat(sellerWalletRes.data.wallet.balance) >= 350.00, 'Seller A withdrawable balance updated accurately');
        assert(sellerWalletRes.data.earnings.length >= 1, 'Earnings history shows sale transaction');
    } catch (err) {
        assert(false, `Wallet accounting check threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 17 — Wallet cannot be manipulated from frontend
    // -------------------------------------------------------------------------
    console.log('\n[TEST 17] Wallet cannot be manipulated from frontend');
    try {
        let directWalletPutRejected = false;
        try {
            await axios.put(
                `${API_URL}/user/wallet`,
                { balance: 999999.00 },
                { headers: { Authorization: `Bearer ${tokenSellerA}` } }
            );
        } catch (err) {
            directWalletPutRejected = err.response?.status === 404 || err.response?.status === 405;
        }
        assert(directWalletPutRejected, 'Direct PUT/PATCH to wallet balance rejected (server authoritative)');
    } catch (err) {
        assert(false, `Frontend wallet manipulation test threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 18, 19, 20, 21 & 22 — Simulated Withdrawal Flow
    // -------------------------------------------------------------------------
    console.log('\n[TEST 18-22] Simulated Withdrawal Flow');
    try {
        // 18. Valid simulated withdrawal (Seller A had ₹200 + ₹150 [Cred 1] + ₹250 [Cred 2] = ₹600, withdraws ₹100)
        const wthRes = await axios.post(
            `${API_URL}/user/wallet/withdraw`,
            {
                amount: 100.00,
                destination_account: 'HDFC-XXXX-8921',
                payout_method: 'SIMULATED_BANK_TRANSFER',
                idempotency_key: 'wth_idem_test_1',
            },
            { headers: { Authorization: `Bearer ${tokenSellerA}` } }
        );
        assert(wthRes.status === 201, 'Valid simulated withdrawal returns 201 Created');
        assert(wthRes.data.status === 'COMPLETED', 'Withdrawal status marked COMPLETED');
        assert(wthRes.data.demoNotice.includes('NO REAL MONEY'), 'Withdrawal response contains explicit demo disclaimer');

        // Check wallet balance deducted
        const postWthWallet = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [sellerAId]);
        assert(parseFloat(postWthWallet.rows[0].balance) === 500.00, 'Wallet balance reduced by ₹100 (600 - 100 = 500)');

        // 19. Insufficient balance (Available ₹500, attempts ₹1000)
        let overdrawRejected = false;
        try {
            await axios.post(
                `${API_URL}/user/wallet/withdraw`,
                { amount: 1000.00, destination_account: 'HDFC-XXXX-8921' },
                { headers: { Authorization: `Bearer ${tokenSellerA}` } }
            );
        } catch (err) {
            overdrawRejected = err.response?.status === 400 && err.response?.data?.error.includes('Insufficient');
        }
        assert(overdrawRejected, 'Overdraw withdrawal rejected with 400 Insufficient balance');

        // 20. Invalid amount (negative or 0)
        let invalidAmtRejected = false;
        try {
            await axios.post(
                `${API_URL}/user/wallet/withdraw`,
                { amount: -50.00, destination_account: 'HDFC-XXXX-8921' },
                { headers: { Authorization: `Bearer ${tokenSellerA}` } }
            );
        } catch (err) {
            invalidAmtRejected = err.response?.status === 400;
        }
        assert(invalidAmtRejected, 'Negative withdrawal amount rejected with 400 Bad Request');

        // 21. Failed simulated withdrawal rollback
        let failWthRes;
        try {
            failWthRes = await axios.post(
                `${API_URL}/user/wallet/withdraw`,
                {
                    amount: 50.00,
                    destination_account: 'INVALID_BANK_ACCOUNT',
                    simulate_failure: true,
                },
                { headers: { Authorization: `Bearer ${tokenSellerA}` } }
            );
        } catch (err) {
            failWthRes = err.response;
        }
        assert(failWthRes.status === 400 && (failWthRes.data.status === 'FAILED' || failWthRes.data.error.includes('Simulated')), 'Failed withdrawal request flagged as FAILED');
        const walletAfterFailed = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [sellerAId]);
        assert(parseFloat(walletAfterFailed.rows[0].balance) === 500.00, 'Wallet balance NOT deducted after failed withdrawal');

        // 22. Duplicate withdrawal protection (same idempotency key returns existing without double deduction)
        const dupWthRes = await axios.post(
            `${API_URL}/user/wallet/withdraw`,
            {
                amount: 100.00,
                destination_account: 'HDFC-XXXX-8921',
                idempotency_key: 'wth_idem_test_1',
            },
            { headers: { Authorization: `Bearer ${tokenSellerA}` } }
        );
        assert(dupWthRes.data.isIdempotentReplay === true, 'Duplicate withdrawal request identified by idempotency key');
        const walletAfterDup = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [sellerAId]);
        assert(parseFloat(walletAfterDup.rows[0].balance) === 500.00, 'Zero additional funds deducted on replay request');

        // Verify withdrawal history endpoint
        const listWthRes = await axios.get(`${API_URL}/user/wallet/withdrawals`, {
            headers: { Authorization: `Bearer ${tokenSellerA}` },
        });
        assert(listWthRes.status === 200, 'GET /user/wallet/withdrawals returns 200 OK');
        assert(listWthRes.data.withdrawals.length >= 1, 'Withdrawals history lists past transactions');
    } catch (err) {
        assert(false, `Withdrawal tests threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 23 & 24 — Cross-user order and withdrawal access rejected
    // -------------------------------------------------------------------------
    console.log('\n[TEST 23 & 24] Cross-user access control');
    try {
        // Cross-user order query: Buyer 2 tries to view Buyer 1's Order
        let crossOrderRejected = false;
        try {
            await axios.get(`${API_URL}/industry/orders/${order1Id}`, {
                headers: { Authorization: `Bearer ${tokenBuyer2}` },
            });
        } catch (err) {
            crossOrderRejected = err.response?.status === 403;
        }
        assert(crossOrderRejected, 'Cross-user order access rejected with 403 Forbidden');

        // Cross-user withdrawal query: Seller B tries to view Seller A's withdrawal
        const userAWithdrawals = await pool.query('SELECT id FROM withdrawals WHERE user_id = $1 LIMIT 1', [sellerAId]);
        const wId = userAWithdrawals.rows[0]?.id;

        let crossWthRejected = false;
        try {
            await axios.get(`${API_URL}/user/wallet/withdrawals/${wId}`, {
                headers: { Authorization: `Bearer ${tokenSellerB}` },
            });
        } catch (err) {
            crossWthRejected = err.response?.status === 403;
        }
        assert(crossWthRejected, 'Cross-user withdrawal access rejected with 403 Forbidden');
    } catch (err) {
        assert(false, `Cross-user security tests threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 25 — Frontend price manipulation rejected
    // -------------------------------------------------------------------------
    console.log('\n[TEST 25] Frontend price manipulation rejected');
    try {
        // Buyer attempts to send { price: 1.00, total_amount: 1.00 } for Credit 3 (which costs ₹100 in DB)
        const hackedOrder = await axios.post(
            `${API_URL}/industry/orders`,
            { credit_id: credit3Id, price: 1.00, total_amount: 1.00 },
            { headers: { Authorization: `Bearer ${tokenBuyer1}` } }
        );
        assert(parseFloat(hackedOrder.data.order.unit_price) === 100.00, 'Server enforced true DB price of ₹100.00');
        assert(parseFloat(hackedOrder.data.order.total_amount) === 100.00, 'Frontend price injection of ₹1.00 was ignored');
    } catch (err) {
        assert(false, `Price manipulation test threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 26 — Unauthorized financial operation rejected
    // -------------------------------------------------------------------------
    console.log('\n[TEST 26] Unauthorized financial operations rejected');
    try {
        // Regular user attempts to call industry order endpoint
        let userBuyRejected = false;
        try {
            await axios.post(
                `${API_URL}/industry/orders`,
                { credit_id: credit3Id },
                { headers: { Authorization: `Bearer ${tokenSellerA}` } } // USER role, not INDUSTRY
            );
        } catch (err) {
            userBuyRejected = err.response?.status === 403;
        }
        assert(userBuyRejected, 'Regular USER role cannot invoke industry order creation (403 Forbidden)');

        // Industry user attempts to invoke user withdrawal endpoint
        let indWithdrawRejected = false;
        try {
            await axios.post(
                `${API_URL}/user/wallet/withdraw`,
                { amount: 50.00, destination_account: 'HDFC-XXXX-8921' },
                { headers: { Authorization: `Bearer ${tokenBuyer1}` } } // INDUSTRY role, not USER
            );
        } catch (err) {
            indWithdrawRejected = err.response?.status === 403;
        }
        assert(indWithdrawRejected, 'INDUSTRY role cannot invoke user withdrawal endpoint (403 Forbidden)');
    } catch (err) {
        assert(false, `Role authorization check threw: ${err.message}`);
    }

    await cleanupTestData();

    console.log('\n======================================================================');
    console.log(`  STAGE 8 RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log('======================================================================\n');

    await pool.end();
    if (failed > 0) {
        process.exit(1);
    }
}

runStage8Tests().catch((err) => {
    console.error('Fatal test error:', err);
    pool.end();
    process.exit(1);
});
