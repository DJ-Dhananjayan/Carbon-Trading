const axios = require('axios');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

const BACKEND_URL = 'http://localhost:5001/api';
const BLOCKCHAIN_URL = 'http://localhost:4000/api';

async function runTests() {
    console.log('======================================================================');
    console.log('  STAGE 9: LEDGER & BLOCKCHAIN INTEGRATION TEST SUITE');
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

    try {
        // 1. Create a dummy user
        const testUserEmail = `seller_${uuidv4().substring(0, 8)}@test.com`;
        await axios.post(`${BACKEND_URL}/auth/register`, {
            name: 'Ledger Test Seller',
            email: testUserEmail,
            password: 'password123',
            role: 'USER'
        });
        const loginRes = await axios.post(`${BACKEND_URL}/auth/login`, {
            email: testUserEmail,
            password: 'password123'
        });
        const sellerToken = loginRes.data.token;
        const sellerHeaders = { Authorization: `Bearer ${sellerToken}` };

        console.log('[TEST 1] Atomic Consistency & Idempotency of Creation');
        
        // 2. Stop or simulate failing blockchain?
        // We can simulate an unsynced creation by manually inserting a local-tx into DB,
        // or we just trigger the normal flow and check if the asset is in the ledger.
        
        // The API to create a plant and claim is POST /api/user/credits
        const FormData = require('form-data');
        const form = new FormData();
        form.append('species', 'Monstera Deliciosa');
        form.append('plant_image', Buffer.from('mock image data'), { filename: 'test.jpg', contentType: 'image/jpeg' });
        // The endpoint usually expects ML response or processes it.
        // If ML is mocked, it will pass. Let's try calling it.
        
        const claimRes = await axios.post(`${BACKEND_URL}/user/credits`, form, {
            headers: { ...sellerHeaders, ...form.getHeaders() }
        });

        assert(claimRes.status === 201, 'Claim creation successful');
        const credit = claimRes.data.credit;
        
        assert(credit.blockchain_tx_id !== null, 'Blockchain Tx ID is assigned');
        assert(credit.blockchain_asset_id.startsWith('ASSET-CLAIM-'), 'Blockchain Asset ID is deterministically generated based on claim');

        // Verify with ledger
        try {
            const bcCheck = await axios.get(`${BLOCKCHAIN_URL}/credits/${credit.blockchain_asset_id}`);
            assert(bcCheck.status === 200, 'Blockchain service has the created asset');
            assert(bcCheck.data.status === 'ACTIVE', 'Blockchain asset is ACTIVE');
            assert(bcCheck.data.history[0].tx_id === credit.blockchain_tx_id, 'Blockchain Tx ID matches database');
        } catch(e) {
            assert(false, 'Blockchain asset not found in ledger');
        }

        // 3. Test Reconciliation mechanism
        console.log('\n[TEST 2] Reconciliation mechanism');
        
        // Let's forcefully break the DB sync status for this credit to simulate failure
        const { Pool } = require('pg');
        const pool = new Pool({
            user: process.env.POSTGRES_USER || 'dj',
            host: 'localhost',
            database: 'greencoins',
            password: process.env.POSTGRES_PASSWORD || '',
            port: 5432,
        });
        
        await pool.query(
            "UPDATE carbon_credits SET blockchain_tx_id = 'local-test-fail-123' WHERE id = $1",
            [credit.id]
        );
        
        // Trigger reconcile
        const reconcileRes = await axios.post(`${BACKEND_URL}/blockchain/reconcile`);
        assert(reconcileRes.status === 200, '/api/blockchain/reconcile successful');
        assert(reconcileRes.data.synced_credits >= 1, 'Reconciliation processed at least 1 credit');

        // Check if DB is updated back to the correct tx ID
        const dbCheck = await pool.query("SELECT blockchain_tx_id FROM carbon_credits WHERE id = $1", [credit.id]);
        assert(!dbCheck.rows[0].blockchain_tx_id.startsWith('local-'), 'DB blockchain_tx_id synced successfully');

        console.log('\n[TEST 3] Marketplace Transfer Idempotency');
        
        // Setup Industry Buyer directly via DB
        const jwt = require('jsonwebtoken');
        const industryEmail = `industry_${uuidv4().substring(0, 8)}@test.com`;
        
        const resInd = await pool.query(
            "INSERT INTO users (email, password_hash, name, role, company_name) VALUES ($1, 'hash', 'Ledger Test Buyer', 'INDUSTRY', 'Tech Corp') RETURNING id",
            [industryEmail]
        );
        const indId = resInd.rows[0].id;
        await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 10000.00, 0)', [indId]);
        await pool.query('INSERT INTO industries (user_id, company_name, carbon_offset_total, total_pollution_tons) VALUES ($1, $2, 0, 500)', [indId, 'Tech Corp']);
        
        const indToken = jwt.sign({ id: indId, email: industryEmail, role: 'INDUSTRY' }, process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024', { expiresIn: '1h' });
        const indHeaders = { Authorization: `Bearer ${indToken}` };

        const orderRes = await axios.post(`${BACKEND_URL}/industry/orders`, {
            credit_id: credit.id,
            quantity: 1
        }, { headers: indHeaders });
        const orderId = orderRes.data.order.id;
        
        const payRes = await axios.post(`${BACKEND_URL}/industry/orders/${orderId}/simulate-payment`, {
            payment_session_id: orderRes.data.paymentIntent.paymentSessionId,
            action: 'SUCCESS'
        }, { headers: indHeaders });

        assert(payRes.status === 200, 'Purchase successful');
        assert(payRes.data.status === 'COMPLETED', 'Order completed');
        assert(payRes.data.blockchain_tx_id !== null, 'Transfer Tx ID generated');
        assert(!payRes.data.blockchain_tx_id.startsWith('local-'), 'Transfer synced successfully to simulated blockchain');

        try {
            const bcCheck2 = await axios.get(`${BLOCKCHAIN_URL}/credits/${credit.blockchain_asset_id}`);
            const buyerIdNum = payRes.data.purchased_credit.new_owner_id;
            assert(bcCheck2.data.owner_id === buyerIdNum, 'Blockchain ledger owner updated to buyer');
            assert(bcCheck2.data.history.length === 2, 'Blockchain history contains 2 events (create + transfer)');
            const transferTx = bcCheck2.data.history[1];
            assert(transferTx.idempotency_key === `ORDER-${orderId}`, 'Idempotency key recorded on blockchain');
        } catch (e) {
            console.error('Blockchain check error:', e.message);
            assert(false, 'Blockchain ledger verification failed for transfer');
        }

        await pool.end();

    } catch (err) {
        console.error('Test execution error:', err.response?.data || err.message);
        failed++;
    }

    console.log('\n======================================================================');
    console.log(`  STAGE 9 RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log('======================================================================\n');
    process.exit(failed > 0 ? 1 : 0);
}

runTests();
