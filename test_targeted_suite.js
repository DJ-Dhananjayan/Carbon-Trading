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

const API_URL = process.env.API_URL || 'http://localhost:5001/api';
const JWT_SECRET = process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024';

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

async function runTargetedTests() {
    console.log('══════════════════════════════════════════════════════════════════════');
    console.log('  TARGETED VERIFICATION TEST SUITE (INDUSTRY, AUTH, WITHDRAWAL, UI)  ');
    console.log('══════════════════════════════════════════════════════════════════════\n');

    const timestamp = Date.now();
    const industryEmail = `industry.test.${timestamp}@greencoins.test`;
    const userEmail = `user.test.${timestamp}@greencoins.test`;
    const testPassword = 'Password@123';

    const validPollutionData = [
        { Year: 2021, Pollutant_Gas_Name: 'CO2', Pollutant_Total_tons: 4551.5, Manufactured_Product: 'Copper Sheets & Wires' },
        { Year: 2022, Pollutant_Gas_Name: 'CO2', Pollutant_Total_tons: 4257.0, Manufactured_Product: 'Copper Sheets & Wires' },
        { Year: 2023, Pollutant_Gas_Name: 'CO2', Pollutant_Total_tons: 4161.0, Manufactured_Product: 'Copper Sheets & Wires' },
        { Year: 2024, Pollutant_Gas_Name: 'CO2', Pollutant_Total_tons: 4015.0, Manufactured_Product: 'Copper Sheets & Wires' },
        { Year: 2025, Pollutant_Gas_Name: 'CO2', Pollutant_Total_tons: 3871.0, Manufactured_Product: 'Copper Sheets & Wires' },
    ];

    const unabsorbablePollutionData = [
        { Year: 2021, Pollutant_Gas_Name: 'CO', Pollutant_Total_tons: 500, Manufactured_Product: 'Steel' },
        { Year: 2022, Pollutant_Gas_Name: 'N2O', Pollutant_Total_tons: 300, Manufactured_Product: 'Steel' },
    ];

    console.log('═══ 1. INDUSTRY REGISTRATION & AUTHENTICATION ═══');

    // 1.1 Unabsorbable / invalid CSV rejected
    try {
        await axios.post(`${API_URL}/auth/register`, {
            name: 'Dirty Industry',
            email: `dirty.${timestamp}@greencoins.test`,
            password: testPassword,
            role: 'INDUSTRY',
            company_name: 'Dirty Inc',
            sector: 'Heavy Industry',
            pollution_data_json: JSON.stringify(unabsorbablePollutionData),
        });
        assert(false, 'Unabsorbable pollutant CSV should be rejected');
    } catch (err) {
        assert(err.response && err.response.status === 400, 'Unabsorbable pollutant CSV rejected with 400');
    }

    // 1.2 Missing pollution data for INDUSTRY rejected
    try {
        await axios.post(`${API_URL}/auth/register`, {
            name: 'No CSV Industry',
            email: `nocsv.${timestamp}@greencoins.test`,
            password: testPassword,
            role: 'INDUSTRY',
            company_name: 'No CSV Inc',
            sector: 'Chemicals',
        });
        assert(false, 'Industry registration without pollution data should be rejected');
    } catch (err) {
        assert(err.response && err.response.status === 400, 'Missing pollution data rejected with 400');
    }

    // 1.3 Valid Industry registration
    let indRes;
    try {
        indRes = await axios.post(`${API_URL}/auth/register`, {
            name: 'Green Tech Corp',
            email: industryEmail,
            password: testPassword,
            role: 'INDUSTRY',
            company_name: 'Green Tech Corp',
            sector: 'Manufacturing',
            pollution_data_json: JSON.stringify(validPollutionData),
        });
        assert(indRes.status === 201, 'Industry registered with valid CSV (201 Created)');
        assert(indRes.data.user.role === 'INDUSTRY', 'Registered role is INDUSTRY');
        assert(indRes.data.token != null, 'JWT token returned on registration');
    } catch (err) {
        assert(false, `Industry registration failed: ${err.response?.data?.error || err.message}`);
    }

    // 1.4 Duplicate email registration rejected
    try {
        await axios.post(`${API_URL}/auth/register`, {
            name: 'Duplicate Industry',
            email: industryEmail,
            password: testPassword,
            role: 'INDUSTRY',
            company_name: 'Duplicate Corp',
            sector: 'Manufacturing',
            pollution_data_json: JSON.stringify(validPollutionData),
        });
        assert(false, 'Duplicate email should be rejected');
    } catch (err) {
        assert(err.response && (err.response.status === 400 || err.response.status === 409), 'Duplicate email rejected with 400/409 Conflict');
    }

    // 1.5 Industry Login
    let indLoginRes;
    try {
        indLoginRes = await axios.post(`${API_URL}/auth/login`, {
            email: industryEmail,
            password: testPassword,
        });
        assert(indLoginRes.status === 200, 'Industry login successful (200 OK)');
        assert(indLoginRes.data.user.email === industryEmail, 'Logged in user matches industry email');
        assert(indLoginRes.data.token != null, 'New JWT token received on login');
    } catch (err) {
        assert(false, `Industry login failed: ${err.message}`);
    }

    const industryToken = indLoginRes?.data?.token;

    // 1.6 Industry re-login
    try {
        const reloginRes = await axios.post(`${API_URL}/auth/login`, {
            email: industryEmail,
            password: testPassword,
        });
        assert(reloginRes.status === 200, 'Industry re-login successful (200 OK)');
    } catch (err) {
        assert(false, `Industry re-login failed: ${err.message}`);
    }

    // 1.7 Industry Dashboard access
    try {
        const dashRes = await axios.get(`${API_URL}/industry/dashboard`, {
            headers: { Authorization: `Bearer ${industryToken}` },
        });
        assert(dashRes.status === 200, 'Industry dashboard accessible (200 OK)');
        assert(dashRes.data.industry.company_name === 'Green Tech Corp', 'Industry dashboard returns correct company_name');
        assert(dashRes.data.total_pollution_tons > 0, 'Total pollution tons displayed in dashboard');
    } catch (err) {
        assert(false, `Industry dashboard failed: ${err.message}`);
    }

    console.log('\n═══ 2. USER AUTHENTICATION & CROSS-ROLE AUTHORIZATION ═══');

    // 2.1 User registration & login
    let userRes;
    try {
        userRes = await axios.post(`${API_URL}/auth/register`, {
            name: 'Eco Citizen',
            email: userEmail,
            password: testPassword,
            role: 'USER',
        });
        assert(userRes.status === 201, 'User registered (201 Created)');
        assert(userRes.data.user.role === 'USER', 'Registered role is USER');
    } catch (err) {
        assert(false, `User registration failed: ${err.message}`);
    }

    const userToken = userRes?.data?.token;

    // 2.2 User re-login
    try {
        const uRelogin = await axios.post(`${API_URL}/auth/login`, {
            email: userEmail,
            password: testPassword,
        });
        assert(uRelogin.status === 200, 'User re-login successful (200 OK)');
    } catch (err) {
        assert(false, `User re-login failed: ${err.message}`);
    }

    // 2.3 User CANNOT access Industry endpoints (403 Forbidden)
    try {
        await axios.get(`${API_URL}/industry/dashboard`, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(false, 'User should not be able to access /industry/dashboard');
    } catch (err) {
        assert(err.response && err.response.status === 403, 'User blocked from /industry/dashboard (403 Forbidden)');
    }

    // 2.4 Industry CANNOT access User withdrawal endpoint (403 Forbidden)
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 10,
            destination_account: 'test@upi',
        }, {
            headers: { Authorization: `Bearer ${industryToken}` },
        });
        assert(false, 'Industry should not be able to access /user/wallet/withdraw');
    } catch (err) {
        assert(err.response && err.response.status === 403, 'Industry blocked from user withdrawal (403 Forbidden)');
    }

    // 2.5 Expired JWT token rejected (401)
    const expiredToken = jwt.sign(
        { id: 99999, email: 'expired@test.com', role: 'USER' },
        JWT_SECRET,
        { expiresIn: '-1s' }
    );
    try {
        await axios.get(`${API_URL}/user/dashboard`, {
            headers: { Authorization: `Bearer ${expiredToken}` },
        });
        assert(false, 'Expired JWT should be rejected');
    } catch (err) {
        assert(err.response && err.response.status === 401, 'Expired JWT rejected with 401');
    }

    // 2.6 Invalid JWT signature rejected (401)
    const invalidSignatureToken = jwt.sign(
        { id: 99999, email: 'fake@test.com', role: 'USER' },
        'wrong_secret_key',
        { expiresIn: '1h' }
    );
    try {
        await axios.get(`${API_URL}/user/dashboard`, {
            headers: { Authorization: `Bearer ${invalidSignatureToken}` },
        });
        assert(false, 'Invalid JWT signature should be rejected');
    } catch (err) {
        assert(err.response && err.response.status === 401, 'Invalid JWT signature rejected with 401');
    }

    console.log('\n═══ 3. WITHDRAWAL & WALLET FINANCIAL SIMULATION ═══');

    const userId = userRes?.data?.user?.id;
    // Fund user wallet with 500 for testing
    await pool.query('UPDATE wallets SET balance = 500.00 WHERE user_id = $1', [userId]);

    // 3.1 Successful simulated withdrawal
    const idempotencyKey1 = `test_withdraw_${timestamp}_1`;
    let withRes1;
    try {
        withRes1 = await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 100.00,
            destination_account: 'user@okaxis',
            payment_method: 'SIMULATED_UPI',
            idempotency_key: idempotencyKey1,
        }, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(withRes1.status === 201, 'Valid simulated withdrawal created (201 Created)');
        assert(withRes1.data.status === 'COMPLETED', 'Simulated withdrawal status is COMPLETED');
        assert(withRes1.data.demo_mode === true || String(withRes1.data.note).toLowerCase().includes('demo'), 'Demo mode notice included in response');
        assert(parseFloat(withRes1.data.new_balance) === 400.00, 'Balance accurately reduced from 500 to 400');
    } catch (err) {
        assert(false, `Withdrawal failed: ${err.message}`);
    }

    // 3.2 Idempotent duplicate withdrawal request (same idempotency_key)
    try {
        const dupRes = await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 100.00,
            destination_account: 'user@okaxis',
            payment_method: 'SIMULATED_UPI',
            idempotency_key: idempotencyKey1,
        }, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(dupRes.status === 200 || dupRes.status === 201, 'Duplicate withdrawal handled safely');
        const { rows: wRows } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
        assert(parseFloat(wRows[0].balance) === 400.00, 'Zero additional funds deducted on replay request (idempotent)');
    } catch (err) {
        assert(false, `Duplicate withdrawal failed: ${err.message}`);
    }

    // 3.3 Insufficient balance rejected (overdraw)
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 99999.00,
            destination_account: 'user@okaxis',
        }, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(false, 'Overdrawing balance should be rejected');
    } catch (err) {
        assert(err.response && err.response.status === 400, 'Insufficient balance rejected with 400');
    }

    // 3.4 Negative withdrawal amount rejected
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: -50.00,
            destination_account: 'user@okaxis',
        }, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(false, 'Negative withdrawal amount should be rejected');
    } catch (err) {
        assert(err.response && err.response.status === 400, 'Negative amount rejected with 400');
    }

    // 3.5 Simulated payment failure tests atomic rollback
    const idempotencyKeyFail = `test_withdraw_fail_${timestamp}`;
    try {
        await axios.post(`${API_URL}/user/wallet/withdraw`, {
            amount: 50.00,
            destination_account: 'user@okaxis',
            simulate_failure: true,
            idempotency_key: idempotencyKeyFail,
        }, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        // Might return 400 or mark as FAILED
    } catch (err) {
        // Expected if gateway simulation fails with error
    }
    const { rows: wRowsAfterFail } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
    assert(parseFloat(wRowsAfterFail[0].balance) === 400.00, 'Balance preserved upon simulated failure (atomic rollback)');

    // 3.6 Check withdrawal history
    try {
        const histRes = await axios.get(`${API_URL}/user/wallet/withdrawals`, {
            headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(histRes.status === 200, 'Withdrawal history accessible (200 OK)');
        assert(Array.isArray(histRes.data.withdrawals), 'Withdrawals returned as array');
        assert(histRes.data.withdrawals.length >= 1, 'At least 1 withdrawal recorded');
    } catch (err) {
        assert(false, `Withdrawal history query failed: ${err.message}`);
    }

    // 3.7 Database non-negative constraints
    const { rows: negBalances } = await pool.query('SELECT COUNT(*) as count FROM wallets WHERE balance < 0');
    assert(parseInt(negBalances[0].count) === 0, 'Zero negative wallet balances in system');
    const { rows: negPoints } = await pool.query('SELECT COUNT(*) as count FROM wallets WHERE carbon_points < 0');
    assert(parseInt(negPoints[0].count) === 0, 'Zero negative carbon points in system');

    console.log('\n═══ 4. FRONTEND UI & INTEGRATION ═══');

    // 4.1 Frontend server response
    try {
        const feRes = await axios.get('http://localhost:3000');
        assert(feRes.status === 200, 'Frontend server running and serves 200 OK at http://localhost:3000');
        assert(feRes.data.includes('<div id="root">'), 'Frontend root element present in HTML');
    } catch (err) {
        assert(false, `Frontend check failed: ${err.message}`);
    }

    console.log('\n══════════════════════════════════════════════════════════════════════');
    console.log(`  TARGETED RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log('══════════════════════════════════════════════════════════════════════\n');

    await pool.end();
    if (failed > 0) {
        process.exit(1);
    }
}

runTargetedTests().catch((err) => {
    console.error('Test execution fatal error:', err);
    process.exit(1);
});
