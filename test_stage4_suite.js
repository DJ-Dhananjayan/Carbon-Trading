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
const API_URL = process.env.API_URL || 'http://localhost:5001/api';

function makeToken(id, email, role = 'USER') {
    return jwt.sign({ id, email, role }, JWT_SECRET, { expiresIn: '1h' });
}

async function cleanupTestData() {
    const userRes = await pool.query("SELECT id FROM users WHERE email IN ('stage4_user_a@test.com', 'stage4_user_b@test.com')");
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

async function runStage4Tests() {
    console.log('============================================================');
    console.log('  STAGE 4: REGISTERED PLANTS & CLAIM-CYCLE API TEST SUITE');
    console.log('============================================================\n');

    let passed = 0;
    let failed = 0;

    await cleanupTestData();

    // Create User A
    const resA = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('stage4_user_a@test.com', 'hash', 'Stage4 User A', 'USER') RETURNING id"
    );
    const userAId = resA.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [userAId]);
    const tokenA = makeToken(userAId, 'stage4_user_a@test.com', 'USER');

    // Create User B (for cross-user isolation verification)
    const resB = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('stage4_user_b@test.com', 'hash', 'Stage4 User B', 'USER') RETURNING id"
    );
    const userBId = resB.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [userBId]);
    const tokenB = makeToken(userBId, 'stage4_user_b@test.com', 'USER');

    let plantA1Id = null;

    // TEST 1 — GET /api/user/plants with 0 plants
    console.log('[TEST 1] GET /api/user/plants when user has no plants');
    try {
        const res = await axios.get(`${API_URL}/user/plants`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        if (Array.isArray(res.data.plants) && res.data.plants.length === 0) {
            console.log('  [PASS] Empty array returned correctly.');
            passed++;
        } else {
            throw new Error(`Expected empty plants array, got: ${JSON.stringify(res.data)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // TEST 2 — Seed 2 Registered Plants for User A and 1 for User B
    console.log('\n[TEST 2] Seed Registered Plants & Claims in Database');
    try {
        // Plant 1 for User A (Locked, next claim in 300 days)
        const p1 = await pool.query(
            `INSERT INTO registered_plants 
             (user_id, species, plant_name, original_image_url, image_fingerprint, created_at, last_claim_date, next_claim_date, current_health, current_biomass, current_carbon_stock, current_co2e, total_carbon_points, total_claims_count, status)
             VALUES ($1, 'bamboo', 'Bamboo Grove 1', 'https://minio/greencoins/bamboo1.jpg', 'fp_bamboo1', NOW() - INTERVAL '65 days', NOW() - INTERVAL '65 days', NOW() + INTERVAL '300 days', 85, 12.5, 5.875, 21.54, 21.54, 1, 'ACTIVE')
             RETURNING id`,
            [userAId]
        );
        plantA1Id = p1.rows[0].id;

        // Seed Claim Cycle 1 for Plant 1
        await pool.query(
            `INSERT INTO plant_claims
             (plant_container_id, user_id, cycle_number, claim_date, next_claim_date, health_score, biomass_kg, carbon_stock_kg, co2e_kg, carbon_points)
             VALUES ($1, $2, 1, NOW() - INTERVAL '65 days', NOW() + INTERVAL '300 days', 85, 12.5, 5.875, 21.54, 21.54)`,
            [plantA1Id, userAId]
        );

        // Plant 2 for User A (Eligible Now, next claim was 5 days ago)
        const p2 = await pool.query(
            `INSERT INTO registered_plants 
             (user_id, species, plant_name, original_image_url, image_fingerprint, created_at, last_claim_date, next_claim_date, current_health, current_biomass, current_carbon_stock, current_co2e, total_carbon_points, total_claims_count, status)
             VALUES ($1, 'oak', 'Mighty Oak 2', 'https://minio/greencoins/oak2.jpg', 'fp_oak2', NOW() - INTERVAL '370 days', NOW() - INTERVAL '370 days', NOW() - INTERVAL '5 days', 90, 45.0, 21.15, 77.55, 77.55, 1, 'ACTIVE')
             RETURNING id`,
            [userAId]
        );
        const plantA2Id = p2.rows[0].id;

        await pool.query(
            `INSERT INTO plant_claims
             (plant_container_id, user_id, cycle_number, claim_date, next_claim_date, health_score, biomass_kg, carbon_stock_kg, co2e_kg, carbon_points)
             VALUES ($1, $2, 1, NOW() - INTERVAL '370 days', NOW() - INTERVAL '5 days', 90, 45.0, 21.15, 77.55, 77.55)`,
            [plantA2Id, userAId]
        );

        // Plant 3 for User B
        await pool.query(
            `INSERT INTO registered_plants 
             (user_id, species, plant_name, original_image_url, image_fingerprint, created_at, last_claim_date, next_claim_date, current_health, current_biomass, current_carbon_stock, current_co2e, total_carbon_points, total_claims_count, status)
             VALUES ($1, 'mango', 'Mango Tree B', 'https://minio/greencoins/mango.jpg', 'fp_mango', NOW(), NOW(), NOW() + INTERVAL '365 days', 75, 8.0, 3.76, 13.78, 13.78, 1, 'ACTIVE')`,
            [userBId]
        );

        console.log(`  [PASS] Seeded Plant 1 (#${plantA1Id}) and Plant 2 (#${plantA2Id}) for User A, and 1 plant for User B.`);
        passed++;
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // TEST 3 — Verify GET /api/user/plants returns User A's plants with correct countdown calculations
    console.log('\n[TEST 3] GET /api/user/plants for User A');
    try {
        const res = await axios.get(`${API_URL}/user/plants`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        const plants = res.data.plants;

        if (plants.length !== 2) {
            throw new Error(`Expected 2 plants for User A, received ${plants.length}`);
        }

        const plant1 = plants.find(p => p.id === plantA1Id);
        const plant2 = plants.find(p => p.id !== plantA1Id);

        if (!plant1 || !plant2) {
            throw new Error('Could not find seeded plants in response');
        }

        // Check Plant 1: Locked
        if (plant1.is_claim_locked !== true || plant1.can_claim !== false || plant1.days_remaining <= 0) {
            throw new Error(`Plant 1 lock status failed: locked=${plant1.is_claim_locked}, days=${plant1.days_remaining}`);
        }

        // Check Plant 2: Eligible
        if (plant2.is_claim_locked !== false || plant2.can_claim !== true || plant2.days_remaining !== 0) {
            throw new Error(`Plant 2 eligible status failed: locked=${plant2.is_claim_locked}, can_claim=${plant2.can_claim}`);
        }

        // Check embedded claims array
        if (!Array.isArray(plant1.claims) || plant1.claims.length !== 1) {
            throw new Error(`Plant 1 claims array failed: length=${plant1.claims?.length}`);
        }

        console.log(`  [PASS] User A received 2 plants: Plant 1 (Locked, ${plant1.days_remaining}d remaining), Plant 2 (Eligible Now). Claims array embedded.`);
        passed++;
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // TEST 4 — Cross-user data isolation (User B only sees User B's plants)
    console.log('\n[TEST 4] Cross-user isolation: User B query');
    try {
        const res = await axios.get(`${API_URL}/user/plants`, {
            headers: { Authorization: `Bearer ${tokenB}` }
        });
        if (res.data.plants.length === 1 && res.data.plants[0].species === 'mango') {
            console.log('  [PASS] User B only sees their own 1 plant (mango). Zero leakage of User A plants.');
            passed++;
        } else {
            throw new Error(`User B saw unexpected data: count=${res.data.plants.length}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // TEST 5 — GET /api/user/plants/:id for single plant details & claim history
    console.log('\n[TEST 5] GET /api/user/plants/:id');
    try {
        const res = await axios.get(`${API_URL}/user/plants/${plantA1Id}`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        const p = res.data.plant;
        if (p.id === plantA1Id && p.species === 'bamboo' && p.claims.length === 1 && p.claims[0].cycle_number === 1) {
            console.log(`  [PASS] GET /plants/${plantA1Id} returned full details and claim history.`);
            passed++;
        } else {
            throw new Error(`Mismatched plant details: ${JSON.stringify(p)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // TEST 6 — Cross-user security on GET /api/user/plants/:id (User B requesting User A's plant)
    console.log('\n[TEST 6] Cross-user authorization on /plants/:id (User B -> User A plant)');
    try {
        await axios.get(`${API_URL}/user/plants/${plantA1Id}`, {
            headers: { Authorization: `Bearer ${tokenB}` }
        });
        throw new Error('Expected 404/403 for cross-user plant access, but request succeeded');
    } catch (err) {
        if (err.response && err.response.status === 404) {
            console.log('  [PASS] Correctly rejected with 404 Plant not found for unauthorized user.');
            passed++;
        } else {
            console.log(`  [FAIL] Unexpected error: ${err.message}`);
            failed++;
        }
    }

    // TEST 7 — GET /api/user/dashboard includes plants_summary
    console.log('\n[TEST 7] GET /api/user/dashboard includes plants_summary');
    try {
        const res = await axios.get(`${API_URL}/user/dashboard`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        const summary = res.data.plants_summary;
        if (summary && summary.total_plants === 2 && summary.eligible_now === 1 && summary.locked_plants === 1) {
            console.log(`  [PASS] Dashboard returns plants_summary: total=2, eligible=1, locked=1.`);
            passed++;
        } else {
            throw new Error(`Mismatched plants_summary: ${JSON.stringify(summary)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    await cleanupTestData();

    console.log('\n============================================================');
    console.log(`  Stage 4 Test Suite Results: ${passed} passed, ${failed} failed`);
    console.log('============================================================\n');

    if (failed > 0) process.exit(1);
}

runStage4Tests().catch(err => {
    console.error('Test execution fatal error:', err);
    process.exit(1);
});
