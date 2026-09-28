const axios = require('axios');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const FormData = require('form-data');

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

// 1x1 transparent PNG sample buffer
const VALID_PNG_BUFFER = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);

async function cleanupTestData() {
    const userRes = await pool.query("SELECT id FROM users WHERE email IN ('stage5_user_a@test.com', 'stage5_user_b@test.com')");
    const userIds = userRes.rows.map(r => r.id);
    if (userIds.length > 0) {
        await pool.query("DELETE FROM plant_observations WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM transactions WHERE from_user_id = ANY($1) OR to_user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM carbon_credits WHERE creator_id = ANY($1) OR owner_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_claims WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM registered_plants WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM wallets WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
    }
}

async function runStage5Tests() {
    console.log('============================================================');
    console.log('  STAGE 5: DAILY PLANT OBSERVATION & ML API TEST SUITE');
    console.log('============================================================\n');

    let passed = 0;
    let failed = 0;

    await cleanupTestData();

    // 1. Create Test User A
    const resA = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('stage5_user_a@test.com', 'hash', 'Stage5 User A', 'USER') RETURNING id"
    );
    const userAId = resA.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 100, 50)', [userAId]);
    const tokenA = makeToken(userAId, 'stage5_user_a@test.com', 'USER');

    // 2. Create Test User B (for cross-user isolation verification)
    const resB = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('stage5_user_b@test.com', 'hash', 'Stage5 User B', 'USER') RETURNING id"
    );
    const userBId = resB.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 0, 0)', [userBId]);
    const tokenB = makeToken(userBId, 'stage5_user_b@test.com', 'USER');

    // 3. Create Registered Plant for User A
    const plantARes = await pool.query(
        `INSERT INTO registered_plants (
            user_id, species, plant_name, original_image_url, image_fingerprint,
            created_at, last_claim_date, next_claim_date,
            current_health, current_biomass, current_carbon_stock, current_co2e,
            total_carbon_points, total_claims_count, status
        ) VALUES (
            $1, 'Neem', 'User A Mature Neem Tree', 'https://storage/plants/neem.jpg', 'fp_neem_a',
            NOW() - INTERVAL '30 days', NOW() - INTERVAL '30 days', NOW() + INTERVAL '335 days',
            80.0, 5.0, 2.35, 8.6165,
            8.62, 1, 'ACTIVE'
        ) RETURNING id`,
        [userAId]
    );
    const plantAId = plantARes.rows[0].id;

    // 4. Create Registered Plant for User B
    const plantBRes = await pool.query(
        `INSERT INTO registered_plants (
            user_id, species, plant_name, original_image_url, image_fingerprint,
            created_at, last_claim_date, next_claim_date,
            current_health, current_biomass, current_carbon_stock, current_co2e,
            total_carbon_points, total_claims_count, status
        ) VALUES (
            $1, 'Banyan', 'User B Sacred Banyan', 'https://storage/plants/banyan.jpg', 'fp_banyan_b',
            NOW() - INTERVAL '10 days', NOW() - INTERVAL '10 days', NOW() + INTERVAL '355 days',
            90.0, 12.0, 5.64, 20.68,
            20.68, 1, 'ACTIVE'
        ) RETURNING id`,
        [userBId]
    );
    const plantBId = plantBRes.rows[0].id;

    let observation1Id = null;

    // -------------------------------------------------------------------------
    // TEST 1 — User creates daily observation for owned plant
    // -------------------------------------------------------------------------
    console.log('[TEST 1] User creates daily observation for owned plant');
    try {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, {
            filename: 'today_observation_neem.png',
            contentType: 'image/png',
        });

        const res = await axios.post(`${API_URL}/user/plants/${plantAId}/observations`, form, {
            headers: {
                Authorization: `Bearer ${tokenA}`,
                ...form.getHeaders(),
            },
        });

        if (res.status === 201 && res.data.observation) {
            observation1Id = res.data.observation.id;
            console.log(`  [PASS] Daily observation created (ID: ${observation1Id}, Status: ${res.data.observation.processing_status})`);
            passed++;
        } else {
            throw new Error(`Unexpected response: ${JSON.stringify(res.data)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response?.data?.error || err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 2 — Observation image is stored (URL generated)
    // -------------------------------------------------------------------------
    console.log('\n[TEST 2] Observation image is stored');
    try {
        const obsCheck = await pool.query('SELECT image_url FROM plant_observations WHERE id = $1', [observation1Id]);
        const imgUrl = obsCheck.rows[0]?.image_url;
        if (imgUrl && (imgUrl.includes('observations') || imgUrl.includes('greencoins') || imgUrl.includes('uploads'))) {
            console.log(`  [PASS] Observation image URL stored: ${imgUrl}`);
            passed++;
        } else {
            throw new Error(`Invalid or missing image URL: ${imgUrl}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 3 — ML analysis is invoked & model version recorded
    // -------------------------------------------------------------------------
    console.log('\n[TEST 3] ML analysis is invoked and model telemetry recorded');
    try {
        const obsCheck = await pool.query('SELECT * FROM plant_observations WHERE id = $1', [observation1Id]);
        const row = obsCheck.rows[0];
        if (row.model_version && row.raw_ml_response) {
            console.log(`  [PASS] ML model telemetry present: ${row.model_version}, Confidence: ${row.ml_confidence}`);
            passed++;
        } else {
            throw new Error(`Missing ML metadata: model_version=${row.model_version}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 4 — Observation result is stored & NO carbon credits created
    // -------------------------------------------------------------------------
    console.log('\n[TEST 4] Observation result stored & verify NO carbon credits automatically issued');
    try {
        const obsCheck = await pool.query('SELECT * FROM plant_observations WHERE id = $1', [observation1Id]);
        const row = obsCheck.rows[0];
        if (Number(row.health_score) > 0 && Number(row.co2e_kg) > 0 && row.processing_status === 'COMPLETED') {
            console.log(`  [PASS] Growth metrics stored: Health=${row.health_score}%, CO2e=${row.co2e_kg}kg, Biomass=${row.biomass_kg}kg`);
        } else {
            throw new Error(`Invalid growth metrics in observation row`);
        }

        // Verify rule 13: NO carbon credits created for daily observation!
        const creditsCheck = await pool.query('SELECT COUNT(*) as count FROM carbon_credits WHERE creator_id = $1', [userAId]);
        if (parseInt(creditsCheck.rows[0].count) === 0) {
            console.log('  [PASS] Business Rule #13 verified: No carbon credits created for daily observation.');
            passed++;
        } else {
            throw new Error(`Violation: Carbon credit was erroneously created during daily observation!`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 5 — Duplicate same-day observation is rejected
    // -------------------------------------------------------------------------
    console.log('\n[TEST 5] Duplicate same-day observation is rejected');
    try {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, {
            filename: 'duplicate_today.png',
            contentType: 'image/png',
        });

        await axios.post(`${API_URL}/user/plants/${plantAId}/observations`, form, {
            headers: {
                Authorization: `Bearer ${tokenA}`,
                ...form.getHeaders(),
            },
        });

        console.log('  [FAIL] Expected 409 Conflict for duplicate observation on same calendar day.');
        failed++;
    } catch (err) {
        if (err.response && err.response.status === 409 && err.response.data.already_observed) {
            console.log('  [PASS] Duplicate rejected with 409 Conflict and already_observed=true.');
            passed++;
        } else {
            console.log(`  [FAIL] Unexpected error response: status=${err.response?.status}, msg=${err.message}`);
            failed++;
        }
    }

    // -------------------------------------------------------------------------
    // TEST 6 — Next-day observation is accepted
    // -------------------------------------------------------------------------
    console.log('\n[TEST 6] Next-day observation is accepted');
    try {
        // Shift observation 1 to yesterday
        await pool.query(
            "UPDATE plant_observations SET observation_date = CURRENT_DATE - INTERVAL '1 day' WHERE id = $1",
            [observation1Id]
        );

        // Submit new observation for today
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, {
            filename: 'day2_observation.png',
            contentType: 'image/png',
        });

        const res = await axios.post(`${API_URL}/user/plants/${plantAId}/observations`, form, {
            headers: {
                Authorization: `Bearer ${tokenA}`,
                ...form.getHeaders(),
            },
        });

        if (res.status === 201 && res.data.observation) {
            const countRes = await pool.query('SELECT COUNT(*) as count FROM plant_observations WHERE plant_container_id = $1', [plantAId]);
            if (parseInt(countRes.rows[0].count) === 2) {
                console.log('  [PASS] Next-day observation accepted successfully (total observations: 2).');
                passed++;
            } else {
                throw new Error(`Expected 2 observations in DB, found ${countRes.rows[0].count}`);
            }
        } else {
            throw new Error(`Unexpected response: ${JSON.stringify(res.data)}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.response?.data?.error || err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 7 — User cannot submit observation for another user's plant
    // -------------------------------------------------------------------------
    console.log("\n[TEST 7] User cannot submit observation for another user's plant");
    try {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, {
            filename: 'unauthorized_obs.png',
            contentType: 'image/png',
        });

        // User A attempts to observe User B's plant
        await axios.post(`${API_URL}/user/plants/${plantBId}/observations`, form, {
            headers: {
                Authorization: `Bearer ${tokenA}`,
                ...form.getHeaders(),
            },
        });

        console.log('  [FAIL] Expected 404/403 for unauthorized plant observation attempt.');
        failed++;
    } catch (err) {
        if (err.response && (err.response.status === 404 || err.response.status === 403)) {
            console.log(`  [PASS] Cross-user submission rejected with HTTP ${err.response.status}.`);
            passed++;
        } else {
            console.log(`  [FAIL] Unexpected response: ${err.message}`);
            failed++;
        }
    }

    // -------------------------------------------------------------------------
    // TEST 8 — User cannot retrieve another user's observation
    // -------------------------------------------------------------------------
    console.log("\n[TEST 8] User cannot retrieve another user's observation");
    try {
        // Create an observation on Plant B by User B
        const obsBRes = await pool.query(
            `INSERT INTO plant_observations (
                plant_container_id, user_id, observation_date, image_url, species,
                health_score, biomass_kg, carbon_stock_kg, co2e_kg, ml_confidence,
                model_version, processing_status, created_at, updated_at
            ) VALUES (
                $1, $2, CURRENT_DATE, '/greencoins/obs-b.jpg', 'Banyan',
                88.0, 12.5, 5.875, 21.54, 0.85,
                'v5.0.0-fao-ipcc-observation', 'COMPLETED', NOW(), NOW()
            ) RETURNING id`,
            [plantBId, userBId]
        );
        const obsBId = obsBRes.rows[0].id;

        // User A tries to fetch User B's plant observations
        let plantObsDenied = false;
        try {
            await axios.get(`${API_URL}/user/plants/${plantBId}/observations`, {
                headers: { Authorization: `Bearer ${tokenA}` }
            });
        } catch (e) {
            if (e.response?.status === 404 || e.response?.status === 403) {
                plantObsDenied = true;
            }
        }

        // User A tries to fetch User B's specific observation by ID
        let singleObsDenied = false;
        try {
            await axios.get(`${API_URL}/user/observations/${obsBId}`, {
                headers: { Authorization: `Bearer ${tokenA}` }
            });
        } catch (e) {
            if (e.response?.status === 404 || e.response?.status === 403) {
                singleObsDenied = true;
            }
        }

        if (plantObsDenied && singleObsDenied) {
            console.log('  [PASS] Cross-user observation queries securely blocked with 404.');
            passed++;
        } else {
            throw new Error(`Access leak: plantObsDenied=${plantObsDenied}, singleObsDenied=${singleObsDenied}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 9 — ML failure does not create an invalid completed observation
    // -------------------------------------------------------------------------
    console.log('\n[TEST 9] ML failure does not create an invalid completed observation');
    try {
        // Create an unobserved plant C for user A
        const plantCRes = await pool.query(
            `INSERT INTO registered_plants (
                user_id, species, plant_name, original_image_url, image_fingerprint,
                created_at, last_claim_date, next_claim_date,
                current_health, current_biomass, current_carbon_stock, current_co2e,
                total_carbon_points, total_claims_count, status
            ) VALUES (
                $1, 'Tulsi', 'User A Small Tulsi', 'https://storage/plants/tulsi.jpg', 'fp_tulsi_c',
                NOW() - INTERVAL '10 days', NOW() - INTERVAL '10 days', NOW() + INTERVAL '355 days',
                70.0, 0.5, 0.235, 0.86,
                0.86, 1, 'ACTIVE'
            ) RETURNING id`,
            [userAId]
        );
        const plantCId = plantCRes.rows[0].id;

        // Upload corrupt non-image file
        const form = new FormData();
        form.append('image', Buffer.from('NOT_AN_IMAGE_RANDOM_CORRUPT_BYTES_XYZ'), {
            filename: 'corrupted_file.txt',
            contentType: 'text/plain',
        });

        let rejected = false;
        try {
            await axios.post(`${API_URL}/user/plants/${plantCId}/observations`, form, {
                headers: {
                    Authorization: `Bearer ${tokenA}`,
                    ...form.getHeaders(),
                },
            });
        } catch (e) {
            if (e.response?.status === 400) {
                rejected = true;
            }
        }

        const countRes = await pool.query('SELECT COUNT(*) as count FROM plant_observations WHERE plant_container_id = $1', [plantCId]);
        if (rejected && parseInt(countRes.rows[0].count) === 0) {
            console.log('  [PASS] Invalid/corrupt payload rejected with 400 and NO observation record created.');
            passed++;
        } else {
            throw new Error(`Invalid record created or bad request not returned: count=${countRes.rows[0].count}`);
        }
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // -------------------------------------------------------------------------
    // TEST 10 — Dashboard & Plants List integration
    // -------------------------------------------------------------------------
    console.log('\n[TEST 10] Dashboard & Plants List reflect daily observation telemetry');
    try {
        const plantListRes = await axios.get(`${API_URL}/user/plants`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        const plantAData = plantListRes.data.plants.find(p => p.id === plantAId);
        if (!plantAData || !plantAData.today_observed || plantAData.total_observations !== 2) {
            throw new Error(`Plant list observation status mismatch: ${JSON.stringify(plantAData)}`);
        }

        const dashRes = await axios.get(`${API_URL}/user/dashboard`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        const obsSummary = dashRes.data.daily_observations_summary;
        if (!obsSummary || obsSummary.today_completed < 1 || obsSummary.total_observations < 2) {
            throw new Error(`Dashboard daily observations summary mismatch: ${JSON.stringify(obsSummary)}`);
        }

        console.log(`  [PASS] Telemetry visible on Dashboard (Completed: ${obsSummary.today_completed}, Total: ${obsSummary.total_observations}) and Plant List.`);
        passed++;
    } catch (err) {
        console.log(`  [FAIL] ${err.message}`);
        failed++;
    }

    // Cleanup
    await cleanupTestData();
    await pool.end();

    console.log('\n============================================================');
    console.log(`  STAGE 5 TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log('============================================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runStage5Tests().catch(err => {
    console.error('Test runner fatal error:', err);
    process.exit(1);
});
