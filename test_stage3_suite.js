const axios = require('axios');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'postgres',
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
    database: process.env.POSTGRES_DB || 'greencoins',
    user: process.env.POSTGRES_USER || 'greencoins',
    password: process.env.POSTGRES_PASSWORD || 'greencoins_secret',
});

const JWT_SECRET = process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024';
const API_URL = process.env.API_URL || 'http://localhost:5000/api';

function makeToken(id, email, role = 'USER') {
    return jwt.sign({ id, email, role }, JWT_SECRET, { expiresIn: '1h' });
}

function makeTestLeafPng() {
    // 64-byte repeated pattern A
    const buf = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) buf[i] = (i * 7) % 256;
    return buf;
}

function makeTestLeafPng2() {
    // 64-byte repeated pattern B (distinct fingerprint)
    const buf = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) buf[i] = (i * 19 + 128) % 256;
    return buf;
}

async function cleanupTestData() {
    const userRes = await pool.query("SELECT id FROM users WHERE email IN ('usera@test.com', 'userb@test.com')");
    const userIds = userRes.rows.map(r => r.id);
    if (userIds.length > 0) {
        await pool.query("DELETE FROM transactions WHERE from_user_id = ANY($1) OR to_user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM carbon_credits WHERE creator_id = ANY($1) OR owner_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_claims WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM registered_plants WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM wallets WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
    }
}

async function runStage3Tests() {
    console.log('============================================================');
    console.log('  STAGE 3: REGISTERED PLANT & 365-DAY CLAIM ENGINE TEST SUITE');
    console.log('============================================================\n');

    let passed = 0;
    let failed = 0;

    await cleanupTestData();

    const resA = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('usera@test.com', 'hash', 'User A', 'USER') RETURNING id"
    );
    const userAId = resA.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [userAId]);
    const tokenA = makeToken(userAId, 'usera@test.com', 'USER');

    const resB = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('userb@test.com', 'hash', 'User B', 'USER') RETURNING id"
    );
    const userBId = resB.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [userBId]);
    const tokenB = makeToken(userBId, 'userb@test.com', 'USER');

    const FormData = require('form-data');
    let plantContainerId1 = null;

    // TEST 1 — NEW PLANT
    console.log('[TEST 1] User A uploads Plant X (New Plant)');
    try {
        const form1 = new FormData();
        form1.append('plant_name', 'Oak Tree Alpha');
        form1.append('leaf_image', makeTestLeafPng(), { filename: 'leaf1.png', contentType: 'image/png' });

        const resp1 = await axios.post(`${API_URL}/user/credits`, form1, {
            headers: Object.assign({}, form1.getHeaders(), { Authorization: `Bearer ${tokenA}` }),
        });

        const data1 = resp1.data;
        if (
            data1.status === 'new_plant' &&
            data1.claim_allowed === true &&
            data1.cycle_number === 1 &&
            data1.plant_container_id
        ) {
            plantContainerId1 = data1.plant_container_id;
            const plantsCount = await pool.query('SELECT COUNT(*) FROM registered_plants WHERE user_id = $1', [userAId]);
            const claimsCount = await pool.query('SELECT COUNT(*) FROM plant_claims WHERE user_id = $1', [userAId]);
            const creditsCount = await pool.query('SELECT COUNT(*) FROM carbon_credits WHERE creator_id = $1', [userAId]);
            const walletA = await pool.query('SELECT carbon_points FROM wallets WHERE user_id = $1', [userAId]);

            if (
                parseInt(plantsCount.rows[0].count) === 1 &&
                parseInt(claimsCount.rows[0].count) === 1 &&
                parseInt(creditsCount.rows[0].count) === 1 &&
                parseFloat(walletA.rows[0].carbon_points) > 0
            ) {
                console.log(`  [PASS] Registered Plants=1, Claims=1, Credits=1, Wallet Points=${walletA.rows[0].carbon_points}`);
                passed++;
            } else {
                throw new Error(`DB counts mismatched: plants=${plantsCount.rows[0].count}, claims=${claimsCount.rows[0].count}, credits=${creditsCount.rows[0].count}`);
            }
        } else {
            throw new Error(`Unexpected response: ${JSON.stringify(data1)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 2 — SAME PLANT IMMEDIATELY (<365 days)
    console.log('\n[TEST 2] User A uploads Plant X again immediately (<365 days)');
    try {
        const form2 = new FormData();
        form2.append('plant_name', 'Oak Tree Alpha');
        form2.append('leaf_image', makeTestLeafPng(), { filename: 'leaf1_copy.png', contentType: 'image/png' });

        const resp2 = await axios.post(`${API_URL}/user/credits`, form2, {
            headers: Object.assign({}, form2.getHeaders(), { Authorization: `Bearer ${tokenA}` }),
        });

        const data2 = resp2.data;
        if (
            data2.status === 'existing_plant' &&
            data2.claim_allowed === false &&
            data2.days_remaining > 0
        ) {
            const plantsCount = await pool.query('SELECT COUNT(*) FROM registered_plants WHERE user_id = $1', [userAId]);
            const claimsCount = await pool.query('SELECT COUNT(*) FROM plant_claims WHERE user_id = $1', [userAId]);
            const creditsCount = await pool.query('SELECT COUNT(*) FROM carbon_credits WHERE creator_id = $1', [userAId]);

            if (
                parseInt(plantsCount.rows[0].count) === 1 &&
                parseInt(claimsCount.rows[0].count) === 1 &&
                parseInt(creditsCount.rows[0].count) === 1
            ) {
                console.log(`  [PASS] Duplicate claim rejected! Days remaining: ${data2.days_remaining}. No new plant/claim/credit created.`);
                passed++;
            } else {
                throw new Error(`Duplicate created downstream records! plants=${plantsCount.rows[0].count}, claims=${claimsCount.rows[0].count}`);
            }
        } else {
            throw new Error(`Expected rejected existing_plant status, got: ${JSON.stringify(data2)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 3 — DIFFERENT PLANT
    console.log('\n[TEST 3] User A uploads Plant Y (Different Plant)');
    try {
        const form3 = new FormData();
        form3.append('plant_name', 'Bamboo Forest Beta');
        form3.append('leaf_image', makeTestLeafPng2(), { filename: 'bamboo.png', contentType: 'image/png' });

        const resp3 = await axios.post(`${API_URL}/user/credits`, form3, {
            headers: Object.assign({}, form3.getHeaders(), { Authorization: `Bearer ${tokenA}` }),
        });

        const data3 = resp3.data;
        if (data3.status === 'new_plant' && data3.claim_allowed === true) {
            const plantsCount = await pool.query('SELECT COUNT(*) FROM registered_plants WHERE user_id = $1', [userAId]);
            const claimsCount = await pool.query('SELECT COUNT(*) FROM plant_claims WHERE user_id = $1', [userAId]);

            if (parseInt(plantsCount.rows[0].count) === 2 && parseInt(claimsCount.rows[0].count) === 2) {
                console.log(`  [PASS] Distinct plant container created! Registered Plants=2, Claims=2`);
                passed++;
            } else {
                throw new Error(`Expected 2 plants & claims, got plants=${plantsCount.rows[0].count}`);
            }
        } else {
            throw new Error(`Unexpected response: ${JSON.stringify(data3)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 4 — SAME PLANT BELONGING TO DIFFERENT USER
    console.log('\n[TEST 4] User B uploads matching Plant X image (Multi-User Ownership Scope)');
    try {
        const form4 = new FormData();
        form4.append('plant_name', 'Oak Tree Alpha');
        form4.append('leaf_image', makeTestLeafPng(), { filename: 'leaf1.png', contentType: 'image/png' });

        const resp4 = await axios.post(`${API_URL}/user/credits`, form4, {
            headers: Object.assign({}, form4.getHeaders(), { Authorization: `Bearer ${tokenB}` }),
        });

        const data4 = resp4.data;
        if (data4.status === 'new_plant' && data4.claim_allowed === true) {
            const plantsA = await pool.query('SELECT COUNT(*) FROM registered_plants WHERE user_id = $1', [userAId]);
            const plantsB = await pool.query('SELECT COUNT(*) FROM registered_plants WHERE user_id = $1', [userBId]);

            if (parseInt(plantsA.rows[0].count) === 2 && parseInt(plantsB.rows[0].count) === 1) {
                console.log(`  [PASS] User B created their OWN Registered Plant! User A plants=2, User B plants=1.`);
                passed++;
            } else {
                throw new Error(`User B matched User A container! User A plants=${plantsA.rows[0].count}, User B plants=${plantsB.rows[0].count}`);
            }
        } else {
            throw new Error(`Unexpected response for User B: ${JSON.stringify(data4)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 5 & 6 — SAME PLANT AFTER 365 DAYS & BOUNDARY CHECK
    console.log('\n[TEST 5 & 6] User A uploads Plant X after seeding last_claim_date = 366 days ago');
    try {
        await pool.query(
            `UPDATE registered_plants
             SET last_claim_date = NOW() - INTERVAL '366 days',
                 next_claim_date = NOW() - INTERVAL '1 day'
             WHERE id = $1`,
            [plantContainerId1]
        );

        const form5 = new FormData();
        form5.append('plant_name', 'Oak Tree Alpha');
        form5.append('leaf_image', makeTestLeafPng(), { filename: 'leaf1.png', contentType: 'image/png' });

        const resp5 = await axios.post(`${API_URL}/user/credits`, form5, {
            headers: Object.assign({}, form5.getHeaders(), { Authorization: `Bearer ${tokenA}` }),
        });

        const data5 = resp5.data;
        if (
            data5.status === 'annual_cycle' &&
            data5.claim_allowed === true &&
            data5.cycle_number === 2
        ) {
            const claimsCount = await pool.query('SELECT COUNT(*) FROM plant_claims WHERE plant_container_id = $1', [plantContainerId1]);
            const creditsCount = await pool.query('SELECT COUNT(*) FROM carbon_credits WHERE plant_container_id = $1', [plantContainerId1]);

            if (
                parseInt(claimsCount.rows[0].count) === 2 &&
                parseInt(creditsCount.rows[0].count) === 2
            ) {
                console.log(`  [PASS] Annual Claim Cycle 2 granted for SAME plant! Container Claims=2, Container Credits=2.`);
                passed++;
            } else {
                throw new Error(`Mismatched cycle counts: claims=${claimsCount.rows[0].count}, credits=${creditsCount.rows[0].count}`);
            }
        } else {
            throw new Error(`Expected annual_cycle status, got: ${JSON.stringify(data5)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 7 — GOVERNMENT API AUDIT INTEGRITY
    console.log('\n[TEST 7] Government API Audit & Multi-Portal Join Inspection');
    try {
        const govToken = makeToken(1, 'admin@greencoins.gov', 'GOVERNMENT');
        const govResp = await axios.get(`${API_URL}/government/dashboard`, {
            headers: { Authorization: `Bearer ${govToken}` },
        });

        if (govResp.status === 200 && govResp.data.total_credits > 0) {
            const joinResult = await pool.query(
                `SELECT u.name as user_name, rp.plant_name, pc.cycle_number, cc.id as credit_id, t.id as tx_id
                 FROM users u
                 JOIN registered_plants rp ON rp.user_id = u.id
                 JOIN plant_claims pc ON pc.plant_container_id = rp.id
                 JOIN carbon_credits cc ON cc.claim_id = pc.id
                 JOIN transactions t ON t.credit_id = cc.id`
            );
            if (joinResult.rows.length > 0) {
                console.log(`  [PASS] Government dashboard functional! Full lineage join verified (${joinResult.rows.length} rows traceable).`);
                passed++;
            } else {
                throw new Error('Traceability join returned 0 rows!');
            }
        } else {
            throw new Error(`Government dashboard returned: ${JSON.stringify(govResp.data)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 8 — INDUSTRY MARKETPLACE DISCOVERY
    console.log('\n[TEST 8] Industry Marketplace Available Credits Discovery');
    try {
        const indToken = makeToken(99, 'industry@test.com', 'INDUSTRY');
        const indResp = await axios.get(`${API_URL}/industry/credits/available`, {
            headers: { Authorization: `Bearer ${indToken}` },
        });

        if (indResp.status === 200 && indResp.data.credits.length > 0) {
            console.log(`  [PASS] Industry marketplace functional! (${indResp.data.credits.length} listed credits available).`);
            passed++;
        } else {
            throw new Error(`Industry available credits returned: ${JSON.stringify(indResp.data)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    // TEST 9 — TRANSACTION ROLLBACK ON FAILURE
    console.log('\n[TEST 9] Database Transaction Atomic Rollback on Error');
    try {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query("INSERT INTO registered_plants (user_id, species) VALUES ($1, 'rollback_test')", [userAId]);
            await client.query("INSERT INTO plant_claims (plant_container_id, user_id, cycle_number, next_claim_date) VALUES (999999, $1, 1, NOW())", [userAId]);
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK');
        } finally {
            client.release();
        }

        const checkRollback = await pool.query("SELECT COUNT(*) FROM registered_plants WHERE species = 'rollback_test'");
        if (parseInt(checkRollback.rows[0].count) === 0) {
            console.log(`  [PASS] Transaction rollback succeeded! Zero orphaned records left behind.`);
            passed++;
        } else {
            throw new Error('Rollback failed! Orphaned registered_plants row found.');
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response ? JSON.stringify(err.response.data) : err.stack || err.message}`);
        failed++;
    }

    await cleanupTestData();
    await pool.end();

    console.log('\n============================================================');
    console.log(`  Stage 3 Test Suite Results: ${passed} passed, ${failed} failed`);
    console.log('============================================================');

    if (failed > 0) {
        process.exit(1);
    }
}

runStage3Tests().catch(err => {
    console.error('Test suite runner error:', err);
    process.exit(1);
});
