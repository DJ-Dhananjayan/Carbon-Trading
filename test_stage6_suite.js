/**
 * Stage 6 Verification Suite — ML & Carbon Calculation Hardening
 *
 * 1. Carbon calculation unit correctness
 * 2. Biomass → carbon conversion (0.47 IPCC standard)
 * 3. Carbon → CO2e conversion (44/12 ratio)
 * 4. Total carbon stock is NOT incorrectly treated as daily sequestration
 * 5. Model metadata is persisted (model_version, calculation_version, estimation_method)
 * 6. Confidence & scientific warnings are persisted
 * 7. Invalid image handling (rejection with 400, no corrupted DB records)
 * 8. ML failure handling (graceful fallback)
 * 9. Daily observation flow still works (records telemetry, enforces 1/day)
 * 10. No daily observation automatically creates credits or modifies financial balances
 */

const axios = require('axios');
const jwt = require('jsonwebtoken');
const FormData = require('form-data');
const { Pool } = require('pg');

const BASE_URL = process.env.API_BASE_URL || 'http://localhost:5001';
const ML_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000';
const JWT_SECRET = process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024';

const pool = new Pool({
    user: process.env.POSTGRES_USER || 'greencoins',
    password: process.env.POSTGRES_PASSWORD || 'greencoins_secret',
    host: process.env.POSTGRES_HOST || 'localhost',
    database: process.env.POSTGRES_DB || 'greencoins',
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
});

function makeToken(id, email, role = 'USER') {
    return jwt.sign({ id, email, role }, JWT_SECRET, { expiresIn: '1h' });
}

// Minimal valid PNG buffer
const VALID_PNG_BUFFER = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);

// Corrupted image buffer
const CORRUPT_IMAGE_BUFFER = Buffer.from('NOT_AN_IMAGE_DATA_CORRUPT_BYTES_9999');

async function cleanup() {
    const userRes = await pool.query("SELECT id FROM users WHERE email IN ('stage6_user_primary@test.com', 'stage6_user_secondary@test.com')");
    const ids = userRes.rows.map(r => r.id);
    if (ids.length > 0) {
        await pool.query("DELETE FROM plant_observations WHERE user_id = ANY($1)", [ids]);
        await pool.query("DELETE FROM transactions WHERE from_user_id = ANY($1) OR to_user_id = ANY($1)", [ids]);
        await pool.query("DELETE FROM carbon_credits WHERE creator_id = ANY($1) OR owner_id = ANY($1)", [ids]);
        await pool.query("DELETE FROM plant_claims WHERE user_id = ANY($1)", [ids]);
        await pool.query("DELETE FROM registered_plants WHERE user_id = ANY($1)", [ids]);
        await pool.query("DELETE FROM wallets WHERE user_id = ANY($1)", [ids]);
        await pool.query("DELETE FROM users WHERE id = ANY($1)", [ids]);
    }
}

async function runTests() {
    console.log('\n======================================================');
    console.log('🧪 Starting Stage 6 Test Suite: ML & Carbon Hardening');
    console.log('======================================================\n');

    let passed = 0;
    let failed = 0;

    async function assertTest(name, fn) {
        process.stdout.write(`• ${name}... `);
        try {
            await fn();
            console.log('✅ PASS');
            passed++;
        } catch (err) {
            console.log(`❌ FAIL: ${err.message}`);
            if (err.response?.data) {
                console.log(`   Response details:`, JSON.stringify(err.response.data));
            }
            failed++;
        }
    }

    await cleanup();

    // 0. Setup: Create test user and plant container in database
    let userAId = null;
    let tokenA = '';
    let plantAId = null;
    let plantBId = null;

    await assertTest('Setup: Create test user & registered plant containers', async () => {
        const uRes = await pool.query(
            "INSERT INTO users (email, password_hash, name, role) VALUES ('stage6_user_primary@test.com', 'hash', 'Stage 6 Hardening User', 'USER') RETURNING id"
        );
        userAId = uRes.rows[0].id;
        tokenA = makeToken(userAId, 'stage6_user_primary@test.com', 'USER');

        await pool.query('INSERT INTO wallets (user_id, balance, carbon_points) VALUES ($1, 200, 0)', [userAId]);

        const pRes = await pool.query(
            `INSERT INTO registered_plants (
                user_id, species, plant_name, original_image_url, image_fingerprint,
                created_at, last_claim_date, next_claim_date,
                current_health, current_biomass, current_carbon_stock, current_co2e,
                total_carbon_points, total_claims_count, status
            ) VALUES (
                $1, 'Mango (Mangifera indica)', 'Stage6 Mature Mango', 'https://storage/plants/mango.jpg', 'fp_mango_stage6',
                NOW() - INTERVAL '30 days', NOW() - INTERVAL '30 days', NOW() + INTERVAL '335 days',
                92.0, 5.0, 2.35, 8.62,
                8.62, 1, 'ACTIVE'
            ) RETURNING id`,
            [userAId]
        );
        plantAId = pRes.rows[0].id;

        const pRes2 = await pool.query(
            `INSERT INTO registered_plants (
                user_id, species, plant_name, original_image_url, image_fingerprint,
                created_at, last_claim_date, next_claim_date,
                current_health, current_biomass, current_carbon_stock, current_co2e,
                total_carbon_points, total_claims_count, status
            ) VALUES (
                $1, 'Peepal (Ficus religiosa)', 'Stage6 Rejection Test Peepal', 'https://storage/plants/peepal.jpg', 'fp_peepal_stage6',
                NOW() - INTERVAL '15 days', NOW() - INTERVAL '15 days', NOW() + INTERVAL '350 days',
                85.0, 3.0, 1.41, 5.17,
                5.17, 1, 'ACTIVE'
            ) RETURNING id`,
            [userAId]
        );
        plantBId = pRes2.rows[0].id;
    });

    // 1. Carbon calculation unit correctness
    await assertTest('Test 1: Carbon calculation unit correctness', async () => {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' });
        form.append('known_species', 'mango');

        const mlRes = await axios.post(`${ML_URL}/observe-plant`, form, {
            headers: form.getHeaders(),
        });

        const units = mlRes.data.observation_metadata?.units;
        if (!units) throw new Error('Missing units specification in ML response');
        if (units.biomass !== 'kg_dry_biomass') throw new Error(`Unexpected biomass unit: ${units.biomass}`);
        if (!units.carbon_fraction.includes('0.47')) throw new Error(`Unexpected carbon fraction definition: ${units.carbon_fraction}`);
        if (!units.co2e_ratio.includes('44/12')) throw new Error(`Unexpected co2e ratio definition: ${units.co2e_ratio}`);
        if (units.daily_sequestration !== 'kg_co2e_per_day') throw new Error(`Unexpected daily sequestration unit: ${units.daily_sequestration}`);
    });

    // 2. Biomass → carbon conversion
    await assertTest('Test 2: Biomass → Carbon conversion (0.47 IPCC standard)', async () => {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' });
        form.append('known_species', 'neem');

        const mlRes = await axios.post(`${ML_URL}/observe-plant`, form, {
            headers: form.getHeaders(),
        });

        const biomass = mlRes.data.estimated_biomass_kg;
        const carbonStock = mlRes.data.estimated_carbon_stock_kg;
        const expectedCarbon = biomass * 0.47;
        const diff = Math.abs(carbonStock - expectedCarbon);
        if (diff > 0.005) {
            throw new Error(`Biomass -> Carbon mismatch: ${biomass} kg * 0.47 = ${expectedCarbon}, got ${carbonStock}`);
        }
    });

    // 3. Carbon → CO2e conversion
    await assertTest('Test 3: Carbon → CO2e conversion (44/12 molecular ratio)', async () => {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' });
        form.append('known_species', 'neem');

        const mlRes = await axios.post(`${ML_URL}/observe-plant`, form, {
            headers: form.getHeaders(),
        });

        const carbonStock = mlRes.data.estimated_carbon_stock_kg;
        const co2eStock = mlRes.data.estimated_total_co2e_stock;
        const expectedCo2e = carbonStock * (44.0 / 12.0);
        const diff = Math.abs(co2eStock - expectedCo2e);
        if (diff > 0.005) {
            throw new Error(`Carbon -> CO2e mismatch: ${carbonStock} kg * (44/12) = ${expectedCo2e}, got ${co2eStock}`);
        }
    });

    // 4. Total carbon stock is not incorrectly treated as daily sequestration
    await assertTest('Test 4: Total carbon stock is NOT treated as daily sequestration', async () => {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' });
        form.append('known_species', 'teak');

        const mlRes = await axios.post(`${ML_URL}/observe-plant`, form, {
            headers: form.getHeaders(),
        });

        const standingStock = mlRes.data.estimated_total_co2e_stock;
        const dailyRate = mlRes.data.estimated_daily_co2e_sequestration;
        const annualRate = mlRes.data.estimated_annual_co2e_sequestration;

        // Daily rate must be drastically smaller than total lifetime standing stock
        if (dailyRate >= standingStock) {
            throw new Error(`Scientific violation: daily sequestration (${dailyRate}) >= standing carbon stock (${standingStock})`);
        }

        // Daily rate must approximately equal annual rate / 365.25
        const expectedDaily = annualRate / 365.25;
        if (Math.abs(dailyRate - expectedDaily) > 0.005) {
            throw new Error(`Daily rate (${dailyRate}) does not match annual / 365.25 (${expectedDaily})`);
        }
    });

    // 5. Model metadata is persisted
    let recordedObsId = null;
    await assertTest('Test 5: Model & calculation metadata is persisted in observations', async () => {
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' });

        const obsRes = await axios.post(
            `${BASE_URL}/api/user/plants/${plantAId}/observations`,
            form,
            { headers: { ...form.getHeaders(), Authorization: `Bearer ${tokenA}` } }
        );

        if (obsRes.status !== 201) throw new Error(`Expected 201, got ${obsRes.status}`);
        const obs = obsRes.data.observation;
        recordedObsId = obs.id;

        if (!obs.calculation_version) throw new Error('Missing calculation_version in response');
        if (!obs.estimation_method) throw new Error('Missing estimation_method in response');
        if (obs.daily_co2e_sequestration_kg === undefined || obs.daily_co2e_sequestration_kg === null) {
            throw new Error('Missing daily_co2e_sequestration_kg in response');
        }

        // Check PostgreSQL record directly
        const dbRes = await pool.query(
            `SELECT calculation_version, estimation_method, daily_co2e_sequestration_kg, calculation_metadata 
             FROM plant_observations WHERE id = $1`,
            [obs.id]
        );
        const row = dbRes.rows[0];
        if (!row.calculation_version) throw new Error('DB row missing calculation_version');
        if (!row.estimation_method) throw new Error('DB row missing estimation_method');
        if (parseFloat(row.daily_co2e_sequestration_kg) <= 0) throw new Error('DB row daily_co2e_sequestration_kg is 0 or negative');
        if (!row.calculation_metadata?.units) throw new Error('DB row missing calculation_metadata units');
    });

    // 6. Confidence & scientific warnings are persisted
    await assertTest('Test 6: Confidence and warnings are persisted', async () => {
        const dbRes = await pool.query(
            `SELECT ml_confidence, calculation_metadata 
             FROM plant_observations WHERE id = $1`,
            [recordedObsId]
        );
        const row = dbRes.rows[0];
        if (!row || parseFloat(row.ml_confidence) <= 0) throw new Error('ML confidence not persisted');
        const metadata = row.calculation_metadata || {};
        if (!metadata.warnings || metadata.warnings.length === 0) {
            throw new Error('Scientific calculation warnings/disclaimers not persisted in metadata');
        }
    });

    // 7. Invalid image handling
    await assertTest('Test 7: Invalid image rejected without creating DB observation', async () => {
        const countBefore = await pool.query(
            'SELECT COUNT(*) FROM plant_observations WHERE plant_container_id = $1',
            [plantBId]
        );

        let rejected = false;
        try {
            const form = new FormData();
            form.append('image', CORRUPT_IMAGE_BUFFER, { filename: 'corrupt.jpg', contentType: 'image/jpeg' });
            await axios.post(
                `${BASE_URL}/api/user/plants/${plantBId}/observations`,
                form,
                { headers: { ...form.getHeaders(), Authorization: `Bearer ${tokenA}` } }
            );
        } catch (err) {
            if (err.response?.status === 400) {
                rejected = true;
            } else {
                throw new Error(`Expected 400 Bad Request, got ${err.response?.status}: ${err.message}`);
            }
        }

        if (!rejected) throw new Error('Corrupt image was not rejected with 400');

        const countAfter = await pool.query(
            'SELECT COUNT(*) FROM plant_observations WHERE plant_container_id = $1',
            [plantBId]
        );
        if (parseInt(countAfter.rows[0].count) !== parseInt(countBefore.rows[0].count)) {
            throw new Error('Spurious DB record was inserted for rejected image');
        }
    });

    // 8. ML failure handling
    await assertTest('Test 8: ML microservice failure handling with safe rejection', async () => {
        let mlErrorHandled = false;
        try {
            const emptyForm = new FormData();
            emptyForm.append('image', Buffer.from(''), { filename: 'empty.png', contentType: 'image/png' });
            await axios.post(`${ML_URL}/observe-plant`, emptyForm, { headers: emptyForm.getHeaders() });
        } catch (err) {
            if (err.response?.status === 400 || err.response?.status === 422) {
                mlErrorHandled = true;
            }
        }
        if (!mlErrorHandled) throw new Error('ML service did not safely reject empty payload');
    });

    // 9. Daily observation duplicate 1/day prevented (409 Conflict)
    await assertTest('Test 9: Daily observation duplicate 1/day prevented (409 Conflict)', async () => {
        // plantAId already had an observation in Test 5 today
        const form = new FormData();
        form.append('image', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' });

        let conflictCaught = false;
        try {
            await axios.post(
                `${BASE_URL}/api/user/plants/${plantAId}/observations`,
                form,
                { headers: { ...form.getHeaders(), Authorization: `Bearer ${tokenA}` } }
            );
        } catch (err) {
            if (err.response?.status === 409) {
                conflictCaught = true;
                if (!err.response.data.error.toLowerCase().includes('already')) {
                    throw new Error(`Unexpected conflict error text: ${err.response.data.error}`);
                }
            } else {
                throw new Error(`Expected 409 Conflict, got ${err.response?.status}`);
            }
        }
        if (!conflictCaught) throw new Error('Duplicate observation for today was not prevented');
    });

    // 10. No daily observation automatically creates credits or modifies financial balances
    await assertTest('Test 10: No daily observation automatically creates credits or modifies financial balances', async () => {
        const dbRes = await pool.query(
            `SELECT balance, carbon_points FROM wallets WHERE user_id = $1`,
            [userAId]
        );
        const wallet = dbRes.rows[0];
        if (parseFloat(wallet.carbon_points) !== 0) {
            throw new Error(`Financial violation: Carbon points increased to ${wallet.carbon_points} during observation`);
        }

        const creditsRes = await pool.query(
            `SELECT COUNT(*) FROM carbon_credits WHERE creator_id = $1`,
            [userAId]
        );
        if (parseInt(creditsRes.rows[0].count) !== 0) {
            throw new Error('Financial violation: Carbon credit created during observation');
        }

        // Check dashboard output
        const dashRes = await axios.get(`${BASE_URL}/api/user/dashboard`, {
            headers: { Authorization: `Bearer ${tokenA}` }
        });
        const summary = dashRes.data.daily_observations_summary;
        if (!summary) throw new Error('Dashboard missing daily_observations_summary');
        if (summary.today_completed !== 1) throw new Error(`Expected today_completed = 1, got ${summary.today_completed}`);
        if (summary.total_standing_co2e_stock <= 0) throw new Error('Expected positive standing co2e stock');
        if (summary.total_daily_sequestration_rate <= 0) throw new Error('Expected positive daily sequestration rate');
    });

    await cleanup();

    console.log('\n======================================================');
    console.log(`Results: ${passed} PASSED, ${failed} FAILED`);
    console.log('======================================================\n');

    await pool.end();

    if (failed > 0) {
        process.exit(1);
    } else {
        process.exit(0);
    }
}

runTests().catch(err => {
    console.error('Test runner encountered unexpected error:', err);
    process.exit(1);
});
