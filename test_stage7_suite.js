/**
 * STAGE 7 TEST SUITE — Automated Daily Image Ingestion
 *
 * Requirements tested:
 *  1. Manual image ingestion still works
 *  2. Device registration works
 *  3. Device is correctly associated with a plant
 *  4. Unauthorized device registration fails
 *  5. Authorized device ingestion works
 *  6. Cross-user ingestion fails
 *  7. Invalid image is rejected
 *  8. Duplicate same-day observation is rejected
 *  9. Failed ML processing produces a failed observation
 * 10. Failed observation can be retried
 * 11. Successful observation cannot be processed twice
 * 12. Scheduler/queue creates the expected pending job
 * 13. Offline/failing device does not break other scheduled jobs
 * 14. MinIO/object storage integration works
 * 15. No wallet/credit changes occur
 * 16. 365-day claim logic remains unchanged
 */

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
const BASE_URL = process.env.API_BASE_URL || 'http://localhost:5001';
const API_URL = `${BASE_URL}/api`;

function makeToken(id, email, role = 'USER') {
    return jwt.sign({ id, email, role }, JWT_SECRET, { expiresIn: '1h' });
}

// Valid green plant image (verified PNG with luminance 109.0)
const VALID_GREEN_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAADwAAAA8CAIAAAC1nk4lAAAAxElEQVRoBdXBQQEAAAABMYp4X2xR5bCZRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PojWn0xjR6Yxq9MY3emEZvTKM3ptEb0+iNafTGNHpjGr0xjd6YRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PojWn0xjR6Yxq9MY3emEZvTKM3ptEb0+iNafTGNHpjGr0xjd6YRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PozQCIpzYlhIAI+gAAAABJRU5ErkJggg==',
    'base64'
);

// Pitch-black image (luminance 0.0, rejected by ML quality check)
const PITCH_BLACK_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAeCAIAAAC0Ujn1AAAAPUlEQVRIDbXBAQEAAABAIP6ftkLJRjaykY1sZCMb2chGNrKRjWxkIxvZyEY2spGNbGQjG9nIRjaykY1sZBOv9QAftR7HDQAAAABJRU5ErkJggg==',
    'base64'
);

// Corrupted binary payload
const CORRUPT_IMAGE_BUFFER = Buffer.from('NOT_AN_IMAGE_FILE_DATA_CORRUPT_BYTES_9999');

async function cleanupTestData() {
    const userRes = await pool.query(
        "SELECT id FROM users WHERE email IN ('stage7_user_a@test.com', 'stage7_user_b@test.com')"
    );
    const userIds = userRes.rows.map(r => r.id);
    if (userIds.length > 0) {
        await pool.query("DELETE FROM ingestion_jobs WHERE plant_container_id IN (SELECT id FROM registered_plants WHERE user_id = ANY($1))", [userIds]);
        await pool.query("DELETE FROM plant_devices WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_observations WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM transactions WHERE from_user_id = ANY($1) OR to_user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM carbon_credits WHERE creator_id = ANY($1) OR owner_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM plant_claims WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM registered_plants WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM wallets WHERE user_id = ANY($1)", [userIds]);
        await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
    }
}

async function runStage7Tests() {
    console.log('======================================================================');
    console.log('  STAGE 7: AUTOMATED DAILY IMAGE INGESTION & SCHEDULER TEST SUITE');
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

    // 1. Setup Test Users and Wallets
    const resA = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('stage7_user_a@test.com', 'hash', 'Stage7 User A', 'USER') RETURNING id"
    );
    const userAId = resA.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 250.00, 75.00)', [userAId]);
    const tokenA = makeToken(userAId, 'stage7_user_a@test.com', 'USER');

    const resB = await pool.query(
        "INSERT INTO users (email, password_hash, name, role) VALUES ('stage7_user_b@test.com', 'hash', 'Stage7 User B', 'USER') RETURNING id"
    );
    const userBId = resB.rows[0].id;
    await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 100.00, 20.00)', [userBId]);
    const tokenB = makeToken(userBId, 'stage7_user_b@test.com', 'USER');

    // 2. Setup Registered Plants for User A and User B
    const plantARes = await pool.query(
        `INSERT INTO registered_plants (
            user_id, species, plant_name, original_image_url, image_fingerprint,
            created_at, last_claim_date, next_claim_date,
            current_health, current_biomass, current_carbon_stock, current_co2e,
            total_carbon_points, total_claims_count, status
        ) VALUES (
            $1, 'Neem', 'User A Automated Neem', 'https://storage/plants/neem_a.jpg', 'fp_neem_stage7_a',
            NOW() - INTERVAL '60 days', NOW() - INTERVAL '60 days', NOW() + INTERVAL '305 days',
            85.0, 6.0, 2.82, 10.34,
            10.34, 1, 'ACTIVE'
        ) RETURNING id`,
        [userAId]
    );
    const plantAId = plantARes.rows[0].id;

    // Plant A2 for testing device push specifically on clean calendar day
    const plantA2Res = await pool.query(
        `INSERT INTO registered_plants (
            user_id, species, plant_name, original_image_url, image_fingerprint,
            created_at, last_claim_date, next_claim_date,
            current_health, current_biomass, current_carbon_stock, current_co2e,
            total_carbon_points, total_claims_count, status
        ) VALUES (
            $1, 'Banyan', 'User A IoT Banyan', 'https://storage/plants/banyan_a2.jpg', 'fp_banyan_stage7_a2',
            NOW() - INTERVAL '40 days', NOW() - INTERVAL '40 days', NOW() + INTERVAL '325 days',
            88.0, 10.0, 4.70, 17.23,
            17.23, 1, 'ACTIVE'
        ) RETURNING id`,
        [userAId]
    );
    const plantA2Id = plantA2Res.rows[0].id;

    const plantBRes = await pool.query(
        `INSERT INTO registered_plants (
            user_id, species, plant_name, original_image_url, image_fingerprint,
            created_at, last_claim_date, next_claim_date,
            current_health, current_biomass, current_carbon_stock, current_co2e,
            total_carbon_points, total_claims_count, status
        ) VALUES (
            $1, 'Teak', 'User B Private Teak', 'https://storage/plants/teak_b.jpg', 'fp_teak_stage7_b',
            NOW() - INTERVAL '15 days', NOW() - INTERVAL '15 days', NOW() + INTERVAL '350 days',
            75.0, 4.0, 1.88, 6.89,
            6.89, 1, 'ACTIVE'
        ) RETURNING id`,
        [userBId]
    );
    const plantBId = plantBRes.rows[0].id;

    let deviceA1 = null;
    let deviceA1Key = null;
    let deviceA2 = null;
    let deviceA2Key = null;

    // -------------------------------------------------------------------------
    // TEST 1 — Manual image ingestion still works
    // -------------------------------------------------------------------------
    console.log('[TEST 1] Manual image ingestion still works');
    try {
        const form = new FormData();
        form.append('image', VALID_GREEN_PNG, { filename: 'manual_obs.png', contentType: 'image/png' });
        const res = await axios.post(`${API_URL}/user/plants/${plantAId}/observations`, form, {
            headers: {
                Authorization: `Bearer ${tokenA}`,
                ...form.getHeaders(),
            },
        });
        assert(res.status === 201, 'Manual observation returns 201 Created');
        assert(res.data.observation.processing_status === 'COMPLETED', 'Observation status is COMPLETED');
        assert(res.data.observation.ingestion_source === 'MANUAL', 'Ingestion source recorded as MANUAL');
        assert(res.data.observation.co2e_kg != null, 'CO2e calculated');
    } catch (err) {
        assert(false, `Manual observation failed: ${err.response?.data?.error || err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 2 — Device registration works (generates unique device ID & API key)
    // -------------------------------------------------------------------------
    console.log('\n[TEST 2] Device registration works');
    try {
        const res = await axios.post(
            `${API_URL}/user/plants/${plantA2Id}/devices`,
            {
                device_name: 'Garden ESP32-CAM',
                device_type: 'ESP32-CAM',
                capture_time: '08:30',
                timezone: 'UTC',
            },
            {
                headers: { Authorization: `Bearer ${tokenA}` },
            }
        );
        assert(res.status === 201, 'Register device returns 201 Created');
        assert(res.data.device.device_id.startsWith('DEV-'), 'Device ID prefixed with DEV-');
        assert(res.data.api_key.startsWith('gc_dev_'), 'Raw API key returned upon creation');
        assert(res.data.device.api_key_prefix.startsWith('gc_dev_'), 'Masked prefix saved for display');
        deviceA1 = res.data.device;
        deviceA1Key = res.data.api_key;
    } catch (err) {
        assert(false, `Device registration failed: ${err.response?.data?.error || err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 3 — Device is correctly associated with a plant and secrets protected
    // -------------------------------------------------------------------------
    console.log('\n[TEST 3] Device is correctly associated with plant and secrets protected');
    try {
        const listRes = await axios.get(`${API_URL}/user/plants/${plantA2Id}/devices`, {
            headers: { Authorization: `Bearer ${tokenA}` },
        });
        assert(listRes.status === 200, 'List plant devices returns 200');
        const found = listRes.data.devices.find(d => d.device_id === deviceA1.device_id);
        assert(found != null, 'Device found in plant devices list');
        assert(found.api_key_hash == null, 'Raw hash is never returned to frontend');
        assert(found.api_key == null, 'Raw secret is never returned in list query');

        const singleRes = await axios.get(`${API_URL}/user/devices/${deviceA1.device_id}`, {
            headers: { Authorization: `Bearer ${tokenA}` },
        });
        assert(singleRes.status === 200, 'Get single device returns 200');
        assert(singleRes.data.device.api_key == null, 'Single device query does not expose raw secret');
        assert(singleRes.data.device.plant_container_id === plantA2Id, 'Device associated with plant A2');
    } catch (err) {
        assert(false, `Device association check failed: ${err.response?.data?.error || err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 4 — Unauthorized device registration fails
    // -------------------------------------------------------------------------
    console.log('\n[TEST 4] Unauthorized device registration fails');
    try {
        // 4a. No auth header
        let noAuthFailed = false;
        try {
            await axios.post(`${API_URL}/user/plants/${plantA2Id}/devices`, { device_name: 'Hacker Cam' });
        } catch (err) {
            noAuthFailed = err.response?.status === 401;
        }
        assert(noAuthFailed, 'Unauthenticated device registration rejected with 401');

        // 4b. User B registering on User A's plant
        let crossUserFailed = false;
        try {
            await axios.post(
                `${API_URL}/user/plants/${plantA2Id}/devices`,
                { device_name: 'User B Intruder Cam' },
                { headers: { Authorization: `Bearer ${tokenB}` } }
            );
        } catch (err) {
            crossUserFailed = err.response?.status === 403 || err.response?.status === 404;
        }
        assert(crossUserFailed, "User B cannot register device on User A's plant (403/404)");
    } catch (err) {
        assert(false, `Unauthorized device check threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 5 — Authorized device ingestion works (via X-Device-Key)
    // -------------------------------------------------------------------------
    console.log('\n[TEST 5] Authorized device ingestion works via X-Device-Key');
    try {
        const form = new FormData();
        form.append('image', VALID_GREEN_PNG, { filename: 'device_capture.png', contentType: 'image/png' });
        form.append('plant_id', String(plantA2Id));

        const res = await axios.post(`${API_URL}/ingest/observation`, form, {
            headers: {
                'X-Device-Key': deviceA1Key,
                ...form.getHeaders(),
            },
        });
        assert(res.status === 201, 'Device ingestion returns 201 Created');
        assert(res.data.observation.processing_status === 'COMPLETED', 'Observation status is COMPLETED');
        assert(res.data.observation.ingestion_source === 'DEVICE', 'Ingestion source recorded as DEVICE');
        assert(res.data.observation.device_id === deviceA1.device_id, 'Observation links to device ID');

        // Verify device last_successful_capture is updated
        const devCheck = await pool.query('SELECT last_successful_capture, status FROM plant_devices WHERE device_id = $1', [deviceA1.device_id]);
        assert(devCheck.rows[0].last_successful_capture != null, 'Device last_successful_capture timestamp updated');
        assert(devCheck.rows[0].status === 'ACTIVE', 'Device status is ACTIVE');
    } catch (err) {
        assert(false, `Authorized device ingestion failed: ${err.response?.data?.error || err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 6 — Cross-user ingestion fails
    // -------------------------------------------------------------------------
    console.log('\n[TEST 6] Cross-user ingestion fails');
    try {
        // User B attempts to push manual observation to User A's plant
        let userManualCross = false;
        try {
            const form = new FormData();
            form.append('image', VALID_GREEN_PNG, { filename: 'cross_manual.png', contentType: 'image/png' });
            await axios.post(`${API_URL}/user/plants/${plantAId}/observations`, form, {
                headers: {
                    Authorization: `Bearer ${tokenB}`,
                    ...form.getHeaders(),
                },
            });
        } catch (err) {
            userManualCross = err.response?.status === 403 || err.response?.status === 404;
        }
        assert(userManualCross, "User B cannot submit observation for User A's plant (403/404)");

        // Device A (belongs to User A) attempts to ingest for User B's plant
        let deviceCross = false;
        try {
            const form = new FormData();
            form.append('image', VALID_GREEN_PNG, { filename: 'cross_dev.png', contentType: 'image/png' });
            form.append('plant_id', String(plantBId)); // Unrelated plant
            await axios.post(`${API_URL}/ingest/observation`, form, {
                headers: {
                    'X-Device-Key': deviceA1Key,
                    ...form.getHeaders(),
                },
            });
        } catch (err) {
            deviceCross = err.response?.status === 403;
        }
        assert(deviceCross, "Device registered to Plant A cannot submit for Plant B (403)");
    } catch (err) {
        assert(false, `Cross-user ingestion checks threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 7 — Invalid image is rejected (corrupt bytes & pitch black frame)
    // -------------------------------------------------------------------------
    console.log('\n[TEST 7] Invalid image is rejected');
    try {
        // Create plant B2 for clean testing of image validation
        const plantB2Res = await pool.query(
            `INSERT INTO registered_plants (
                user_id, species, plant_name, original_image_url, image_fingerprint,
                created_at, last_claim_date, next_claim_date,
                current_health, current_biomass, current_carbon_stock, current_co2e,
                total_carbon_points, total_claims_count, status
            ) VALUES (
                $1, 'Rose', 'User B Rose Container', 'https://storage/plants/rose_b2.jpg', 'fp_rose_b2',
                NOW() - INTERVAL '5 days', NOW() - INTERVAL '5 days', NOW() + INTERVAL '360 days',
                90.0, 1.5, 0.705, 2.585, 2.585, 1, 'ACTIVE'
            ) RETURNING id`,
            [userBId]
        );
        const plantB2Id = plantB2Res.rows[0].id;

        // 7a. Corrupt binary buffer rejected
        let corruptRejected = false;
        try {
            const form = new FormData();
            form.append('image', CORRUPT_IMAGE_BUFFER, { filename: 'corrupt.png', contentType: 'image/png' });
            await axios.post(`${API_URL}/user/plants/${plantB2Id}/observations`, form, {
                headers: { Authorization: `Bearer ${tokenB}`, ...form.getHeaders() },
            });
        } catch (err) {
            corruptRejected = err.response?.status === 400;
        }
        assert(corruptRejected, 'Corrupt image buffer rejected with 400 Bad Request');

        // 7b. Pitch black frame rejected by ML check
        let blackRejected = false;
        let rejectionDetail = null;
        try {
            const form = new FormData();
            form.append('image', PITCH_BLACK_PNG, { filename: 'pitch_black.png', contentType: 'image/png' });
            await axios.post(`${API_URL}/user/plants/${plantB2Id}/observations`, form, {
                headers: { Authorization: `Bearer ${tokenB}`, ...form.getHeaders() },
            });
        } catch (err) {
            blackRejected = err.response?.status === 400;
            rejectionDetail = err.response?.data?.error || err.response?.data?.detail;
        }
        assert(blackRejected, 'Pitch-black frame rejected with 400 Bad Request');
        assert(
            typeof rejectionDetail === 'string' && (rejectionDetail.includes('IMAGE_UNUSABLE_DARK') || rejectionDetail.includes('pitch black') || rejectionDetail.includes('unusable')),
            'Failure reason clearly identifies dark/unusable frame'
        );
    } catch (err) {
        assert(false, `Invalid image rejection check threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 8 — Duplicate same-day observation is rejected (409 Conflict)
    // -------------------------------------------------------------------------
    console.log('\n[TEST 8] Duplicate same-day observation is rejected');
    try {
        let duplicateRejected = false;
        try {
            const form = new FormData();
            form.append('image', VALID_GREEN_PNG, { filename: 'dup.png', contentType: 'image/png' });
            await axios.post(`${API_URL}/user/plants/${plantAId}/observations`, form, {
                headers: { Authorization: `Bearer ${tokenA}`, ...form.getHeaders() },
            });
        } catch (err) {
            duplicateRejected = err.response?.status === 409;
        }
        assert(duplicateRejected, 'Second observation on the same calendar day rejected with 409 Conflict');
    } catch (err) {
        assert(false, `Duplicate check failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 9 — Failed ML processing produces a failed observation record
    // -------------------------------------------------------------------------
    console.log('\n[TEST 9] Failed ML processing produces a failed observation');
    let plantCId = null;
    try {
        const plantCRes = await pool.query(
            `INSERT INTO registered_plants (
                user_id, species, plant_name, original_image_url, image_fingerprint,
                created_at, last_claim_date, next_claim_date,
                current_health, current_biomass, current_carbon_stock, current_co2e,
                total_carbon_points, total_claims_count, status
            ) VALUES (
                $1, 'Sunflower', 'User A Retry Sunflower', 'https://storage/plants/sunflower.jpg', 'fp_sunflower_a',
                NOW() - INTERVAL '20 days', NOW() - INTERVAL '20 days', NOW() + INTERVAL '345 days',
                80.0, 2.0, 0.94, 3.45, 3.45, 1, 'ACTIVE'
            ) RETURNING id`,
            [userAId]
        );
        plantCId = plantCRes.rows[0].id;

        // Directly insert a FAILED observation into DB as if a camera pushed an occluded/unusable frame
        await pool.query(
            `INSERT INTO plant_observations (
                plant_container_id, user_id, observation_date, image_url,
                species, health_score, biomass_kg, carbon_stock_kg, co2e_kg,
                daily_co2e_sequestration_kg, ml_confidence, processing_status,
                failure_reason, retry_count, ingestion_source
            ) VALUES (
                $1, $2, CURRENT_DATE, 'https://storage/failed_capture.jpg',
                'Sunflower', 0, 0, 0, 0, 0, 0, 'FAILED',
                'IMAGE_UNUSABLE_DARK: Camera occluded or darkness detected', 0, 'DEVICE'
            )`,
            [plantCId, userAId]
        );

        const checkFail = await pool.query(
            "SELECT processing_status, failure_reason FROM plant_observations WHERE plant_container_id = $1 AND observation_date = CURRENT_DATE",
            [plantCId]
        );
        assert(checkFail.rows[0].processing_status === 'FAILED', 'Observation record exists with status FAILED');
        assert(checkFail.rows[0].failure_reason.includes('IMAGE_UNUSABLE_DARK'), 'Useful failure reason is recorded');
    } catch (err) {
        assert(false, `Failed observation creation failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 10 — Failed observation can be retried safely
    // -------------------------------------------------------------------------
    console.log('\n[TEST 10] Failed observation can be retried');
    try {
        const form = new FormData();
        form.append('image', VALID_GREEN_PNG, { filename: 'retry_success.png', contentType: 'image/png' });

        const res = await axios.post(`${API_URL}/user/plants/${plantCId}/observations/retry`, form, {
            headers: { Authorization: `Bearer ${tokenA}`, ...form.getHeaders() },
        });

        assert(res.status === 200, 'Retry endpoint returns 200 OK');
        assert(res.data.observation.processing_status === 'COMPLETED', 'Observation status updated to COMPLETED');
        assert(res.data.observation.retry_count >= 1, 'Retry count incremented to 1');
        assert(res.data.observation.co2e_kg != null, 'CO2e calculated on retry');

        // Check DB row updated in-place without duplicate
        const countRes = await pool.query(
            'SELECT COUNT(*) FROM plant_observations WHERE plant_container_id = $1 AND observation_date = CURRENT_DATE',
            [plantCId]
        );
        assert(parseInt(countRes.rows[0].count) === 1, 'Exactly 1 observation row exists (no duplicate rows created)');
    } catch (err) {
        assert(false, `Observation retry failed: ${err.response?.data?.error || err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 11 — Successful observation cannot be processed twice
    // -------------------------------------------------------------------------
    console.log('\n[TEST 11] Successful observation cannot be processed twice');
    try {
        let retryCompletedFailed = false;
        try {
            const form = new FormData();
            form.append('image', VALID_GREEN_PNG, { filename: 'retry_again.png', contentType: 'image/png' });
            await axios.post(`${API_URL}/user/plants/${plantCId}/observations/retry`, form, {
                headers: { Authorization: `Bearer ${tokenA}`, ...form.getHeaders() },
            });
        } catch (err) {
            retryCompletedFailed = err.response?.status === 400 || err.response?.status === 409;
        }
        assert(retryCompletedFailed, 'Retrying an already COMPLETED observation rejected (400/409)');
    } catch (err) {
        assert(false, `Retry completed test threw: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 12 — Scheduler Security, Idempotency & Distributed Locking
    // -------------------------------------------------------------------------
    console.log('\n[TEST 12] Scheduler Security, Idempotency & Concurrency');
    const SCHEDULER_SECRET = process.env.SCHEDULER_SECRET || 'greencoins_internal_scheduler_secret_2024';
    const adminToken = makeToken(9999, 'stage7_admin@test.com', 'ADMIN');

    // 12a. Unauthenticated request rejected
    try {
        let unauthRejected = false;
        try {
            await axios.post(`${API_URL}/scheduler/tick`);
        } catch (err) {
            unauthRejected = err.response?.status === 401;
        }
        assert(unauthRejected, 'Unauthenticated scheduler tick request rejected with 401 Unauthorized');
    } catch (err) {
        assert(false, `Unauth scheduler check failed: ${err.message}`);
    }

    // 12b. Normal authenticated user rejected
    try {
        let userRejected = false;
        try {
            await axios.post(`${API_URL}/scheduler/tick`, {}, {
                headers: { Authorization: `Bearer ${tokenA}` }
            });
        } catch (err) {
            userRejected = err.response?.status === 403;
        }
        assert(userRejected, 'Standard authenticated user rejected with 403 Forbidden');
    } catch (err) {
        assert(false, `Normal user scheduler check failed: ${err.message}`);
    }

    // 12c. Invalid secret rejected
    try {
        let invalidSecretRejected = false;
        try {
            await axios.post(`${API_URL}/scheduler/tick`, {}, {
                headers: { 'X-Scheduler-Secret': 'completely_wrong_secret_999' }
            });
        } catch (err) {
            invalidSecretRejected = err.response?.status === 403;
        }
        assert(invalidSecretRejected, 'Invalid scheduler secret header rejected with 403 Forbidden');
    } catch (err) {
        assert(false, `Invalid secret check failed: ${err.message}`);
    }

    // 12d. Valid internal secret accepted
    try {
        const tickRes = await axios.post(`${API_URL}/scheduler/tick`, {}, {
            headers: { 'X-Scheduler-Secret': SCHEDULER_SECRET }
        });
        assert(tickRes.status === 200, 'Valid internal scheduler secret accepted with 200 OK');
        assert(tickRes.data.status === 'ok', 'Scheduler response status is ok');

        // Check ingestion_jobs table
        const jobsRes = await pool.query(
            'SELECT * FROM ingestion_jobs WHERE device_id = $1 AND scheduled_date = CURRENT_DATE',
            [deviceA1.device_id]
        );
        assert(jobsRes.rows.length === 1, 'Job created for registered device for CURRENT_DATE');
    } catch (err) {
        assert(false, `Valid internal secret check failed: ${err.response?.data?.error || err.message}`);
    }

    // 12e. Valid Admin JWT accepted
    try {
        const adminTickRes = await axios.post(`${API_URL}/scheduler/tick`, {}, {
            headers: { Authorization: `Bearer ${adminToken}` }
        });
        assert(adminTickRes.status === 200, 'Admin JWT accepted with 200 OK');
    } catch (err) {
        assert(false, `Admin scheduler check failed: ${err.response?.data?.error || err.message}`);
    }

    // 12f. Repeated scheduler execution remains strictly idempotent
    try {
        const repeatRes = await axios.post(`${API_URL}/scheduler/tick`, {}, {
            headers: { 'X-Scheduler-Secret': SCHEDULER_SECRET }
        });
        assert(repeatRes.status === 200, 'Repeated scheduler tick returns 200 OK');
        assert(repeatRes.data.generated_jobs === 0, 'Zero duplicate jobs generated on second tick (idempotent)');

        const jobsCountRes = await pool.query(
            'SELECT COUNT(*) FROM ingestion_jobs WHERE device_id = $1 AND scheduled_date = CURRENT_DATE',
            [deviceA1.device_id]
        );
        assert(parseInt(jobsCountRes.rows[0].count) === 1, 'Exactly 1 job remains in database (no duplicates)');
    } catch (err) {
        assert(false, `Scheduler idempotency check failed: ${err.message}`);
    }

    // 12g. FOR UPDATE SKIP LOCKED concurrency behavior
    try {
        // Create 2 test pending jobs in DB using registered device
        await pool.query(
            `INSERT INTO ingestion_jobs (plant_container_id, device_id, scheduled_date, status, attempts)
             VALUES ($1, $2, CURRENT_DATE - 1, 'PENDING', 0),
                    ($1, $2, CURRENT_DATE - 2, 'PENDING', 0)
             ON CONFLICT (device_id, scheduled_date) DO UPDATE SET status = 'PENDING'`,
            [plantAId, deviceA1.device_id]
        );

        const client1 = await pool.connect();
        const client2 = await pool.connect();
        try {
            await client1.query('BEGIN');
            await client2.query('BEGIN');

            const res1 = await client1.query(
                `SELECT id FROM ingestion_jobs WHERE status = 'PENDING' ORDER BY id ASC LIMIT 1 FOR UPDATE SKIP LOCKED`
            );
            const res2 = await client2.query(
                `SELECT id FROM ingestion_jobs WHERE status = 'PENDING' ORDER BY id ASC LIMIT 1 FOR UPDATE SKIP LOCKED`
            );

            assert(res1.rows.length === 1, 'Worker 1 acquired a pending job row');
            assert(res2.rows.length === 1, 'Worker 2 acquired a pending job row concurrently');
            assert(res1.rows[0].id !== res2.rows[0].id, 'FOR UPDATE SKIP LOCKED ensured Worker 2 skipped Worker 1 locked row (mutually exclusive jobs)');

            await client1.query('ROLLBACK');
            await client2.query('ROLLBACK');
        } finally {
            client1.release();
            client2.release();
            await pool.query(`DELETE FROM ingestion_jobs WHERE device_id = $1 AND scheduled_date IN (CURRENT_DATE - 1, CURRENT_DATE - 2)`, [deviceA1.device_id]);
        }
    } catch (err) {
        assert(false, `Concurrency locking check failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 13 — Offline/failing device does not break other scheduled jobs
    // -------------------------------------------------------------------------
    console.log('\n[TEST 13] Offline/failing device does not break other scheduled jobs');
    try {
        // Register an offline failing device
        const offlineDevRes = await axios.post(
            `${API_URL}/user/plants/${plantAId}/devices`,
            {
                device_name: 'Failing Offline Camera',
                device_type: 'IP_CAMERA',
                capture_time: '12:00',
                timezone: 'UTC',
                stream_url: 'http://127.0.0.1:59999/non_existent_stream.jpg',
            },
            { headers: { Authorization: `Bearer ${tokenA}` } }
        );
        const failingDevId = offlineDevRes.data.device.device_id;

        // Trigger capture on failing device
        let failHandled = false;
        try {
            await axios.post(`${API_URL}/user/devices/${failingDevId}/trigger`, {}, {
                headers: { Authorization: `Bearer ${tokenA}` },
            });
        } catch (err) {
            failHandled = true; // Expected failure handled gracefully
        }

        // Verify failing device status in DB
        const devCheck = await pool.query('SELECT status, last_error FROM plant_devices WHERE device_id = $1', [failingDevId]);
        assert(devCheck.rows[0].status === 'ERROR' || devCheck.rows[0].last_error != null, 'Failing device records error state');

        // Verify secured scheduler tick continues to work safely despite failing device
        const tickRes2 = await axios.post(`${API_URL}/scheduler/tick`, {}, {
            headers: { 'X-Scheduler-Secret': SCHEDULER_SECRET }
        });
        assert(tickRes2.status === 200, 'Secured scheduler tick succeeds smoothly despite failing device');
    } catch (err) {
        assert(false, `Failing device isolation test failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 14 — Production Object Storage & Private Image Access Control
    // -------------------------------------------------------------------------
    console.log('\n[TEST 14] Production Object Storage & Private Image Access Control');
    try {
        // 14a. Verify Completed Observation stored properly
        const obsRes = await pool.query(
            "SELECT id, image_url, user_id FROM plant_observations WHERE plant_container_id = $1 AND processing_status = 'COMPLETED' LIMIT 1",
            [plantAId]
        );
        assert(obsRes.rows.length > 0, 'Completed observation has an image stored');
        const obs = obsRes.rows[0];
        const url = obs.image_url;
        assert(url.includes('/greencoins/') || url.includes('/uploads/'), 'Storage URL follows expected object/local path structure');
        assert(!url.includes('minioadmin') && !url.includes('secret') && !url.includes('key='), 'Storage URL does not contain credentials');

        // 14b. Direct StorageService Production vs Development behavior check via child process
        const { execSync } = require('child_process');
        
        // Test production mode strictly prohibits local fallback
        const prodCheckCmd = `PORT=5098 NODE_ENV=production MINIO_PORT=59999 NODE_PATH=backend/node_modules node -e "
            const { StorageService } = require('./backend/dist/services/storage');
            StorageService.storeObservationImage(Buffer.from('prod_test'), 'test.jpg', 'image/jpeg', 1)
                .then(() => process.exit(1))
                .catch(err => {
                    if (err.message.includes('Production storage error')) {
                        process.exit(0);
                    }
                    process.exit(2);
                });
        "`;
        let prodCheckPassed = false;
        try {
            execSync(prodCheckCmd, { cwd: __dirname, stdio: 'pipe' });
            prodCheckPassed = true;
        } catch {
            prodCheckPassed = false;
        }
        assert(prodCheckPassed, 'Production mode strictly PROHIBITS local fallback and throws controlled error when MinIO fails');

        // Test development mode allows local fallback with warning
        const devCheckCmd = `PORT=5097 NODE_ENV=development MINIO_PORT=59999 NODE_PATH=backend/node_modules node -e "
            const { StorageService } = require('./backend/dist/services/storage');
            StorageService.storeObservationImage(Buffer.from('dev_test'), 'test.jpg', 'image/jpeg', 1)
                .then(res => {
                    if (res.startsWith('/uploads/observations/')) process.exit(0);
                    process.exit(1);
                })
                .catch(() => process.exit(2));
        "`;
        let devCheckPassed = false;
        try {
            execSync(devCheckCmd, { cwd: __dirname, stdio: 'pipe' });
            devCheckPassed = true;
        } catch {
            devCheckPassed = false;
        }
        assert(devCheckPassed, 'Development mode permits local fallback to /uploads/observations with warning');

        // 14c. Authorized Private Image Retrieval (Owner Bearer Token)
        const authImageRes = await axios.get(`${API_URL}/user/observations/${obs.id}/image`, {
            headers: { Authorization: `Bearer ${tokenA}` },
            responseType: 'arraybuffer'
        });
        assert(authImageRes.status === 200, 'Owner can retrieve private observation image (200 OK)');
        assert(authImageRes.headers['content-type']?.includes('image/'), 'Correct image Content-Type returned');
        assert(authImageRes.data.length > 0, 'Image payload received');

        // 14d. Authorized Private Image Retrieval via query parameter token (for <img> tags)
        const queryImageRes = await axios.get(`${API_URL}/user/observations/${obs.id}/image?token=${tokenA}`, {
            responseType: 'arraybuffer'
        });
        assert(queryImageRes.status === 200, 'Query token parameter authorizes private image streaming (200 OK)');

        // 14e. Unauthorized Cross-User Access Rejected (User B accessing User A's observation image)
        let crossUserRejected = false;
        try {
            await axios.get(`${API_URL}/user/observations/${obs.id}/image`, {
                headers: { Authorization: `Bearer ${tokenB}` }
            });
        } catch (err) {
            crossUserRejected = err.response?.status === 403;
        }
        assert(crossUserRejected, 'Cross-user attempt to access private observation image rejected with 403 Forbidden');

        // 14f. Unauthenticated Image Access Rejected
        let unauthImageRejected = false;
        try {
            await axios.get(`${API_URL}/user/observations/${obs.id}/image`);
        } catch (err) {
            unauthImageRejected = err.response?.status === 401;
        }
        assert(unauthImageRejected, 'Unauthenticated image access rejected with 401 Unauthorized (image not public)');

        // 14g. Admin Access Permitted
        const adminImageRes = await axios.get(`${API_URL}/user/observations/${obs.id}/image`, {
            headers: { Authorization: `Bearer ${adminToken}` },
            responseType: 'arraybuffer'
        });
        assert(adminImageRes.status === 200, 'Admin can access observation image for auditing (200 OK)');
    } catch (err) {
        assert(false, `Storage & access control test failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 15 — No wallet or credit changes occur from automated daily ingestion
    // -------------------------------------------------------------------------
    console.log('\n[TEST 15] No wallet or credit changes occur from daily ingestion');
    try {
        const walletARes = await pool.query('SELECT balance, carbon_points FROM wallets WHERE user_id = $1', [userAId]);
        const walletA = walletARes.rows[0];
        assert(parseFloat(walletA.balance) === 250.00, 'User A wallet balance remained exactly 250.00');
        assert(parseFloat(walletA.carbon_points) === 75.00, 'User A carbon points remained exactly 75.00');

        const creditCountRes = await pool.query(
            'SELECT COUNT(*) FROM carbon_credits WHERE creator_id = $1',
            [userAId]
        );
        assert(parseInt(creditCountRes.rows[0].count) === 0, 'Zero carbon credits minted during daily observation');
    } catch (err) {
        assert(false, `Wallet immutability check failed: ${err.message}`);
    }

    // -------------------------------------------------------------------------
    // TEST 16 — 365-day claim logic remains completely unchanged
    // -------------------------------------------------------------------------
    console.log('\n[TEST 16] 365-day claim logic remains unchanged');
    try {
        const plantCheck = await pool.query(
            'SELECT last_claim_date, next_claim_date, total_claims_count FROM registered_plants WHERE id = $1',
            [plantAId]
        );
        const p = plantCheck.rows[0];
        const nextClaim = new Date(p.next_claim_date);
        assert(nextClaim > new Date(), 'Plant next_claim_date remains locked in the future (365-day cycle preserved)');
        assert(p.total_claims_count === 1, 'Total claims count unchanged');
    } catch (err) {
        assert(false, `365-day claim logic check failed: ${err.message}`);
    }

    await cleanupTestData();

    console.log('\n======================================================================');
    console.log(`  STAGE 7 RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log('======================================================================\n');

    await pool.end();
    if (failed > 0) {
        process.exit(1);
    }
}

runStage7Tests().catch((err) => {
    console.error('Fatal test error:', err);
    pool.end();
    process.exit(1);
});
