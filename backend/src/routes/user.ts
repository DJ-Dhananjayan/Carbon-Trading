import { Router, Response } from 'express';
import multer from 'multer';
import axios from 'axios';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { pool, minioClient } from '../index';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { IngestionService } from '../services/ingestion';
import { StorageService } from '../services/storage';
import { WithdrawalService } from '../services/withdrawal';
import { LedgerService } from '../services/ledger';

const router = Router();

const ALLOWED_MIMETYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp']);

function imageFileFilter(_req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) {
    if (ALLOWED_MIMETYPES.has(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error(`Unsupported file type: ${file.mimetype}. Only JPEG, PNG, WebP, GIF, BMP images are allowed.`));
    }
}

const upload = multer({ storage: multer.memoryStorage(), fileFilter: imageFileFilter, limits: { fileSize: 10 * 1024 * 1024 } });

/**
 * Wraps a multer middleware so that fileFilter errors and size-limit errors
 * are returned as HTTP 400 responses instead of propagating as unhandled
 * Express errors that bypass the route handler's try/catch.
 */
function wrapMulter(multerMiddleware: any) {
    return (req: any, res: any, next: any) => {
        multerMiddleware(req, res, (err: any) => {
            if (err) {
                return res.status(400).json({
                    error: err.message || 'Invalid file upload',
                    code: 'INVALID_FILE',
                });
            }
            next();
        });
    };
}

const uploadFields = wrapMulter(upload.fields([
    { name: 'leaf_image', maxCount: 1 },
    { name: 'plant_image', maxCount: 1 },
]));
const observationUpload = wrapMulter(upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'observation_image', maxCount: 1 },
    { name: 'plant_image', maxCount: 1 },
]));
const FormData = require('form-data');


// GET /api/user/dashboard
router.get('/dashboard', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const credits = await pool.query(
            "SELECT COUNT(*) as total FROM carbon_credits WHERE creator_id = $1 AND status != 'EXPIRED'",
            [userId]
        );
        const wallet = await pool.query('SELECT balance, carbon_points FROM wallets WHERE user_id = $1', [userId]);
        const recentCredits = await pool.query(
            `SELECT id, plant_species, plant_name, plant_health, carbon_per_day_kg, carbon_value, carbon_points, status, 
             expires_at, created_at, ml_prediction
             FROM carbon_credits WHERE creator_id = $1 AND status != 'EXPIRED'
             ORDER BY created_at DESC LIMIT 5`,
            [userId]
        );

        // Credit score: average of all active credits' credit_scores
        const creditScoreResult = await pool.query(
            `SELECT AVG((ml_prediction->>'credit_score')::numeric) as avg_score 
             FROM carbon_credits WHERE creator_id = $1 AND status != 'EXPIRED' AND ml_prediction IS NOT NULL`,
            [userId]
        );

        const plantsSummary = await pool.query(
            `SELECT 
                COUNT(*)::int as total_plants,
                COUNT(CASE WHEN next_claim_date <= NOW() THEN 1 END)::int as eligible_now,
                COUNT(CASE WHEN next_claim_date > NOW() THEN 1 END)::int as locked_plants
             FROM registered_plants 
             WHERE user_id = $1 AND status = 'ACTIVE'`,
            [userId]
        );

        // Stage 6: Hardened Daily observation & Telemetry summary
        const obsSummary = await pool.query(
            `SELECT 
                COUNT(*)::int as total_observations,
                COUNT(DISTINCT CASE WHEN observation_date = CURRENT_DATE THEN plant_container_id END)::int as today_completed
             FROM plant_observations
             WHERE user_id = $1`,
            [userId]
        );

        // Compute total standing CO2e stock and total daily sequestration rate from latest observation per plant
        const stockSummary = await pool.query(
            `SELECT 
                COALESCE(SUM(latest_obs.co2e_kg), 0)::numeric as total_standing_co2e_stock,
                COALESCE(SUM(latest_obs.daily_co2e_sequestration_kg), 0)::numeric as total_daily_sequestration_rate
             FROM (
                 SELECT DISTINCT ON (plant_container_id) co2e_kg, daily_co2e_sequestration_kg
                 FROM plant_observations
                 WHERE user_id = $1
                 ORDER BY plant_container_id, observation_date DESC, created_at DESC
             ) latest_obs`,
            [userId]
        );
        const obsData = obsSummary.rows[0] || { total_observations: 0, today_completed: 0 };
        const stockData = stockSummary.rows[0] || { total_standing_co2e_stock: 0, total_daily_sequestration_rate: 0 };
        const totalPlants = parseInt(plantsSummary.rows[0]?.total_plants) || 0;
        const todayCompleted = parseInt(obsData.today_completed) || 0;

        const devCountRes = await pool.query(
            `SELECT 
                COUNT(*)::int as total_devices,
                COUNT(*) FILTER (WHERE status = 'ACTIVE')::int as active_devices
             FROM plant_devices WHERE user_id = $1`,
            [userId]
        );
        const devData = devCountRes.rows[0] || { total_devices: 0, active_devices: 0 };

        res.json({
            total_credits: parseInt(credits.rows[0].total),
            wallet: wallet.rows[0] || { balance: 0, carbon_points: 0 },
            recent_credits: recentCredits.rows,
            credit_score: parseFloat(creditScoreResult.rows[0]?.avg_score) || 0,
            plants_summary: plantsSummary.rows[0] || { total_plants: 0, eligible_now: 0, locked_plants: 0 },
            devices_summary: {
                total_devices: devData.total_devices || 0,
                active_devices: devData.active_devices || 0,
            },
            daily_observations_summary: {
                today_completed: todayCompleted,
                plants_awaiting: Math.max(0, totalPlants - todayCompleted),
                total_observations: parseInt(obsData.total_observations) || 0,
                total_standing_co2e_stock: parseFloat(stockData.total_standing_co2e_stock) || 0,
                total_daily_sequestration_rate: parseFloat(stockData.total_daily_sequestration_rate) || 0,
                total_estimated_co2e: parseFloat(stockData.total_standing_co2e_stock) || 0,
            },
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

const PLANT_IMAGE_MATCH_THRESHOLD = 0.85;

// Perceptual Image Fingerprint calculation (SHA-256 prefix + 64-byte sample hash)
function computeImageFingerprint(buffer?: Buffer): string {
    if (!buffer || buffer.length === 0) {
        return '';
    }
    const sha = crypto.createHash('sha256').update(buffer).digest('hex').substring(0, 32);
    const step = Math.max(1, Math.floor(buffer.length / 64));
    let samples = '';
    for (let i = 0; i < 64; i++) {
        const byte = buffer[Math.min(buffer.length - 1, i * step)];
        samples += byte.toString(16).padStart(2, '0');
    }
    return `${sha}:${samples}`;
}

function calculateFingerprintSimilarity(fp1: string, fp2: string): number {
    if (!fp1 || !fp2) return 0.0;
    if (fp1 === fp2) return 1.0;

    const [sha1, sample1] = fp1.split(':');
    const [sha2, sample2] = fp2.split(':');

    if (sha1 && sha2 && sha1 === sha2) return 1.0;

    if (sample1 && sample2 && sample1.length === 128 && sample2.length === 128) {
        let matches = 0;
        for (let i = 0; i < 64; i++) {
            const b1 = sample1.substring(i * 2, i * 2 + 2);
            const b2 = sample2.substring(i * 2, i * 2 + 2);
            if (b1 === b2) matches++;
        }
        return matches / 64;
    }
    return 0.0;
}

// POST /api/user/credits — Create carbon credit with Registered Plant & 365-day claim cycle validation
router.post('/credits', authenticate, authorize('USER'), uploadFields, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { plant_name, plant_details } = req.body;
        const files = req.files as { [fieldname: string]: Express.Multer.File[] };
        const leafFile = files?.leaf_image?.[0];
        const plantFile = files?.plant_image?.[0];
        let leafImageUrl = '';
        let plantImageUrl = '';

        // Upload images to MinIO
        const bucket = process.env.MINIO_BUCKET || 'greencoins';

        if (leafFile) {
            const fileName = `plants/leaf-${uuidv4()}-${leafFile.originalname}`;
            try {
                await minioClient.putObject(bucket, fileName, leafFile.buffer, leafFile.size, {
                    'Content-Type': leafFile.mimetype,
                });
                leafImageUrl = `/${bucket}/${fileName}`;
            } catch {
                leafImageUrl = `/uploads/${fileName}`;
            }
        }

        if (plantFile) {
            const fileName = `plants/full-${uuidv4()}-${plantFile.originalname}`;
            try {
                await minioClient.putObject(bucket, fileName, plantFile.buffer, plantFile.size, {
                    'Content-Type': plantFile.mimetype,
                });
                plantImageUrl = `/${bucket}/${fileName}`;
            } catch {
                plantImageUrl = `/uploads/${fileName}`;
            }
        }

        // Call ML service — /analyze-plant endpoint with image analysis
        let mlResult: any = {
            species: 'Unknown', plant_name: 'Unknown Plant', plant_age_years: 3,
            plant_health: 70, carbon_per_day_kg: 0.05, carbon_value: 18.0,
            carbon_points: 5, credit_score: 3.0, price_inr: 5.0,
            dry_biomass_kg: 1.0, carbon_stock_kg: 0.47, co2e_kg: 1.7233
        };
        try {
            const mlUrl = process.env.ML_SERVICE_URL || 'http://ml-service:8000';

            if (leafFile || plantFile) {
                const formData = new FormData();
                formData.append('plant_name', plant_name || plant_details || '');
                formData.append('quantity', '1');

                if (leafFile) {
                    formData.append('leaf_image', leafFile.buffer, {
                        filename: leafFile.originalname,
                        contentType: leafFile.mimetype,
                    });
                }
                if (plantFile) {
                    formData.append('plant_image', plantFile.buffer, {
                        filename: plantFile.originalname,
                        contentType: plantFile.mimetype,
                    });
                }

                const mlResponse = await axios.post(`${mlUrl}/analyze-plant`, formData, {
                    timeout: 30000,
                    headers: formData.getHeaders(),
                    maxContentLength: Infinity,
                    maxBodyLength: Infinity,
                });
                mlResult = mlResponse.data;
            } else {
                const mlResponse = await axios.post(`${mlUrl}/predict-plant`, {
                    plant_details: plant_name || plant_details || 'general plant',
                    image_url: '',
                }, { timeout: 10000 });
                mlResult = mlResponse.data;
            }
        } catch (err: any) {
            console.log('ML service unavailable, using defaults:', err.message);
        }

        const uploadBuffer = leafFile?.buffer || plantFile?.buffer;
        const fingerprint = computeImageFingerprint(uploadBuffer);
        const inputSpecies = (mlResult.species || plant_name || '').toLowerCase().trim();
        const imageUrl = leafImageUrl || plantImageUrl;

        // ──────────────────────────────────────────────
        // REGISTERED PLANT MATCHING & 365-DAY ELIGIBILITY CHECK
        // Strictly scoped to req.user.id
        // ──────────────────────────────────────────────
        const existingContainers = await pool.query(
            `SELECT * FROM registered_plants WHERE user_id = $1 AND status = 'ACTIVE'`,
            [userId]
        );

        let matchedContainer: any = null;
        for (const container of existingContainers.rows) {
            const containerSpecies = (container.species || '').toLowerCase().trim();
            const fpSim = calculateFingerprintSimilarity(fingerprint, container.image_fingerprint || '');
            const isSpeciesMatch = containerSpecies === inputSpecies || containerSpecies.includes(inputSpecies) || inputSpecies.includes(containerSpecies);
            const isExactFp = fingerprint && container.image_fingerprint && fingerprint === container.image_fingerprint;

            if (isExactFp || (isSpeciesMatch && fpSim >= PLANT_IMAGE_MATCH_THRESHOLD) || fpSim >= PLANT_IMAGE_MATCH_THRESHOLD) {
                matchedContainer = container;
                break;
            }
        }

        const now = new Date();

        if (matchedContainer) {
            const nextClaimDate = new Date(matchedContainer.next_claim_date);
            const msRemaining = nextClaimDate.getTime() - now.getTime();
            const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));

            if (daysRemaining > 0 && now < nextClaimDate) {
                // REJECT DUPLICATE CLAIM BEFORE 365 DAYS
                // NO new plant, NO new claim, NO carbon credit, NO blockchain, NO wallet points
                return res.status(200).json({
                    status: 'existing_plant',
                    claim_allowed: false,
                    plant_container_id: matchedContainer.id,
                    message: 'This plant has already been registered and claimed for the current 365-day cycle.',
                    last_claim_date: matchedContainer.last_claim_date,
                    next_claim_date: matchedContainer.next_claim_date,
                    days_remaining: daysRemaining,
                    carbon_points: 0
                });
            }
        }

        // ──────────────────────────────────────────────
        // ATOMIC POSTGRESQL TRANSACTION FOR ELIGIBLE CLAIM
        // ──────────────────────────────────────────────
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            let containerId: number;
            let cycleNumber: number;
            let nextClaimDate: Date = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

            const biomassKg = parseFloat(mlResult.dry_biomass_kg || mlResult.carbon_analysis?.dry_biomass_kg || 0);
            const carbonStockKg = parseFloat(mlResult.carbon_stock_kg || mlResult.carbon_analysis?.carbon_stock_kg || 0);
            const co2eKg = parseFloat(mlResult.co2e_kg || mlResult.carbon_analysis?.co2e_kg || 0);
            const carbonPoints = parseFloat(mlResult.carbon_points || mlResult.carbon_analysis?.carbon_points || 0);
            const healthScore = parseInt(mlResult.plant_health || 70);

            if (!matchedContainer) {
                // NEW PLANT CONTAINER (Cycle 1)
                const newCont = await client.query(
                    `INSERT INTO registered_plants 
                     (user_id, species, plant_name, original_image_url, image_fingerprint, created_at, last_claim_date, next_claim_date, current_health, current_biomass, current_carbon_stock, current_co2e, total_carbon_points, total_claims_count, status)
                     VALUES ($1, $2, $3, $4, $5, NOW(), NOW(), NOW() + INTERVAL '365 days', $6, $7, $8, $9, $10, 1, 'ACTIVE')
                     RETURNING *`,
                    [userId, mlResult.species, mlResult.plant_name, imageUrl, fingerprint, healthScore, biomassKg, carbonStockKg, co2eKg, carbonPoints]
                );
                containerId = newCont.rows[0].id;
                cycleNumber = 1;
            } else {
                // ANNUAL CLAIM CYCLE FOR EXISTING PLANT (Cycle >= 2)
                cycleNumber = (matchedContainer.total_claims_count || 1) + 1;

                const updatedCont = await client.query(
                    `UPDATE registered_plants
                     SET last_claim_date = NOW(),
                         next_claim_date = NOW() + INTERVAL '365 days',
                         current_health = $1,
                         current_biomass = $2,
                         current_carbon_stock = $3,
                         current_co2e = $4,
                         total_carbon_points = total_carbon_points + $5,
                         total_claims_count = total_claims_count + 1
                     WHERE id = $6
                     RETURNING *`,
                    [healthScore, biomassKg, carbonStockKg, co2eKg, carbonPoints, matchedContainer.id]
                );
                containerId = matchedContainer.id;
                nextClaimDate = new Date(updatedCont.rows[0].next_claim_date);
            }

            // Create Plant Claim Cycle row
            const claimRes = await client.query(
                `INSERT INTO plant_claims
                 (plant_container_id, user_id, cycle_number, claim_date, previous_claim_date, next_claim_date, health_score, biomass_kg, carbon_stock_kg, co2e_kg, carbon_points, calculation_metadata)
                 VALUES ($1, $2, $3, NOW(), $4, $5, $6, $7, $8, $9, $10, $11)
                 RETURNING *`,
                [containerId, userId, cycleNumber, matchedContainer ? matchedContainer.last_claim_date : null, nextClaimDate, healthScore, biomassKg, carbonStockKg, co2eKg, carbonPoints, JSON.stringify(mlResult)]
            );
            const claimId = claimRes.rows[0].id;

            // Call Blockchain service for asset creation using the new LedgerService
            const ledgerRes = await LedgerService.createCredit(
                claimId,
                userId,
                mlResult.species,
                mlResult.carbon_value,
                carbonPoints
            );
            const blockchainTxId = ledgerRes.blockchainTxId;
            const blockchainAssetId = ledgerRes.blockchainAssetId;

            const creditPrice = mlResult.price_inr || (mlResult.carbon_per_day_kg * 100);

            // Create Carbon Credit linked to container & claim
            const creditRes = await client.query(
                `INSERT INTO carbon_credits 
                 (creator_id, owner_id, plant_species, plant_image_url, plant_name, plant_age_years, plant_health, 
                  carbon_per_day_kg, carbon_value, carbon_points, price, status, blockchain_tx_id, blockchain_asset_id, 
                  ml_prediction, expires_at, plant_container_id, claim_id)
                 VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'LISTED', $11, $12, $13, NOW() + INTERVAL '24 hours', $14, $15)
                 RETURNING *`,
                [userId, mlResult.species, imageUrl, mlResult.plant_name, mlResult.plant_age_years,
                 healthScore, mlResult.carbon_per_day_kg, mlResult.carbon_value,
                 carbonPoints, creditPrice, blockchainTxId, blockchainAssetId,
                 JSON.stringify(mlResult), containerId, claimId]
            );
            const credit = creditRes.rows[0];

            // Update plant_claims.credit_id
            await client.query('UPDATE plant_claims SET credit_id = $1 WHERE id = $2', [credit.id, claimId]);

            // Update Wallet points
            await client.query(
                'UPDATE wallets SET carbon_points = carbon_points + $1, updated_at = NOW() WHERE user_id = $2',
                [carbonPoints, userId]
            );

            // Record Transaction
            await client.query(
                'INSERT INTO transactions (credit_id, from_user_id, to_user_id, tx_type, amount, blockchain_tx_id) VALUES ($1, $2, $2, $3, $4, $5)',
                [credit.id, userId, 'CREATION', 0, blockchainTxId]
            );

            await client.query('COMMIT');

            return res.status(201).json({
                status: matchedContainer ? 'annual_cycle' : 'new_plant',
                claim_allowed: true,
                plant_container_id: containerId,
                cycle_number: cycleNumber,
                carbon_points: carbonPoints,
                last_claim_date: now,
                next_claim_date: nextClaimDate,
                days_remaining: 365,
                credit: credit,
                ml_prediction: mlResult
            });
        } catch (err: any) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    } catch (err: any) {
        console.error('Create credit error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/credits
router.get('/credits', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            "SELECT * FROM carbon_credits WHERE creator_id = $1 AND status != 'EXPIRED' ORDER BY created_at DESC",
            [req.user!.id]
        );
        res.json({ credits: result.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/plants — List all registered plants with claim history and daily observation status
router.get('/plants', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const result = await pool.query(
            `SELECT 
                p.*,
                COALESCE(
                    (SELECT json_agg(
                        json_build_object(
                            'id', c.id,
                            'cycle_number', c.cycle_number,
                            'claim_date', c.claim_date,
                            'next_claim_date', c.next_claim_date,
                            'health_score', c.health_score,
                            'biomass_kg', c.biomass_kg,
                            'carbon_stock_kg', c.carbon_stock_kg,
                            'co2e_kg', c.co2e_kg,
                            'carbon_points', c.carbon_points,
                            'credit_id', c.credit_id,
                            'credit_status', cc.status,
                            'blockchain_tx_id', cc.blockchain_tx_id,
                            'calculation_metadata', c.calculation_metadata,
                            'created_at', c.created_at
                        ) ORDER BY c.cycle_number DESC
                    ) FROM plant_claims c 
                    LEFT JOIN carbon_credits cc ON c.credit_id = cc.id
                    WHERE c.plant_container_id = p.id), 
                    '[]'::json
                ) as claims,
                COALESCE(
                    (SELECT json_build_object(
                        'id', o.id,
                        'observation_date', o.observation_date,
                        'image_url', o.image_url,
                        'species', o.species,
                        'health_score', o.health_score,
                        'biomass_kg', o.biomass_kg,
                        'carbon_stock_kg', o.carbon_stock_kg,
                        'co2e_kg', o.co2e_kg,
                        'daily_co2e_sequestration_kg', o.daily_co2e_sequestration_kg,
                        'ml_confidence', o.ml_confidence,
                        'model_version', o.model_version,
                        'calculation_version', o.calculation_version,
                        'estimation_method', o.estimation_method,
                        'processing_status', o.processing_status,
                        'created_at', o.created_at
                    ) FROM plant_observations o 
                    WHERE o.plant_container_id = p.id 
                    ORDER BY o.observation_date DESC, o.created_at DESC LIMIT 1),
                    NULL
                ) as latest_observation,
                EXISTS(
                    SELECT 1 FROM plant_observations 
                    WHERE plant_container_id = p.id AND observation_date = CURRENT_DATE
                ) as today_observed,
                (
                    SELECT COUNT(*)::int FROM plant_observations 
                    WHERE plant_container_id = p.id
                ) as total_observations
             FROM registered_plants p
             WHERE p.user_id = $1
             ORDER BY p.created_at DESC`,
            [userId]
        );

        const now = new Date();
        const plants = result.rows.map(plant => {
            const nextClaimDate = new Date(plant.next_claim_date);
            const msRemaining = Math.max(0, nextClaimDate.getTime() - now.getTime());
            const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));
            const isLocked = now < nextClaimDate;
            return {
                ...plant,
                days_remaining: isLocked ? daysRemaining : 0,
                ms_remaining: msRemaining,
                is_claim_locked: isLocked,
                can_claim: !isLocked,
                computed_status: isLocked ? 'CLAIM_LOCKED' : 'ELIGIBLE',
                today_observed: plant.today_observed,
                total_observations: parseInt(plant.total_observations) || 0,
                latest_observation: plant.latest_observation || null
            };
        });

        res.json({ plants });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/plants/:id — Get a single registered plant with complete claim & observation history
router.get('/plants/:id', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant ID' });
        }

        const plantRes = await pool.query(
            `SELECT * FROM registered_plants WHERE id = $1 AND user_id = $2`,
            [plantId, userId]
        );

        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Plant not found' });
        }

        const plant = plantRes.rows[0];
        const now = new Date();
        const nextClaimDate = new Date(plant.next_claim_date);
        const msRemaining = Math.max(0, nextClaimDate.getTime() - now.getTime());
        const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));
        const isLocked = now < nextClaimDate;

        const claimsRes = await pool.query(
            `SELECT pc.*, 
                    cc.status as credit_status, 
                    cc.blockchain_tx_id, 
                    cc.blockchain_asset_id,
                    cc.price as credit_price,
                    cc.expires_at as credit_expires_at,
                    cc.plant_health,
                    cc.plant_species
             FROM plant_claims pc
             LEFT JOIN carbon_credits cc ON pc.credit_id = cc.id
             WHERE pc.plant_container_id = $1 AND pc.user_id = $2
             ORDER BY pc.cycle_number DESC, pc.claim_date DESC`,
            [plantId, userId]
        );

        const obsRes = await pool.query(
            `SELECT * FROM plant_observations 
             WHERE plant_container_id = $1 AND user_id = $2
             ORDER BY observation_date DESC, created_at DESC`,
            [plantId, userId]
        );

        const devicesRes = await pool.query(
            `SELECT id, plant_container_id, device_id, device_name, device_type, api_key_prefix, status,
                    capture_time, timezone, stream_url, last_successful_capture, last_attempted_capture,
                    last_error, config, created_at, updated_at
             FROM plant_devices 
             WHERE plant_container_id = $1 AND user_id = $2
             ORDER BY created_at DESC`,
            [plantId, userId]
        );

        const toLocalDateStr = (val: Date | string): string => {
            if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
                return val.substring(0, 10);
            }
            const d = new Date(val);
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        };
        const todayStr = toLocalDateStr(new Date());
        const todayObservation = obsRes.rows.find(o => toLocalDateStr(o.observation_date) === todayStr);

        res.json({
            plant: {
                ...plant,
                days_remaining: isLocked ? daysRemaining : 0,
                ms_remaining: msRemaining,
                is_claim_locked: isLocked,
                can_claim: !isLocked,
                computed_status: isLocked ? 'CLAIM_LOCKED' : 'ELIGIBLE',
                claims: claimsRes.rows,
                today_observed: !!todayObservation,
                today_observation: todayObservation || null,
                today_failed: todayObservation?.processing_status === 'FAILED',
                today_completed: todayObservation?.processing_status === 'COMPLETED',
                latest_observation: obsRes.rows[0] || null,
                total_observations: obsRes.rows.length,
                observations: obsRes.rows,
                devices: devicesRes.rows,
                devices_count: devicesRes.rows.length,
            }
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/user/plants/:id/observations — Capture & record daily observation (Delegates to IngestionService)
router.post('/plants/:id/observations', authenticate, authorize('USER'), observationUpload, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant ID' });
        }

        const files = req.files as { [fieldname: string]: Express.Multer.File[] };
        const imageFile = files?.image?.[0] || files?.observation_image?.[0] || files?.plant_image?.[0];

        if (!imageFile || !imageFile.buffer || imageFile.buffer.length === 0) {
            return res.status(400).json({ error: 'Valid observation image file is required (JPEG/PNG/WEBP)' });
        }

        const observation = await IngestionService.processDailyObservation({
            plantId,
            userId,
            imageBuffer: imageFile.buffer,
            originalFilename: imageFile.originalname,
            mimeType: imageFile.mimetype,
            source: 'MANUAL',
        });

        res.status(201).json({
            message: 'Daily observation recorded successfully',
            observation
        });
    } catch (err: any) {
        if (err.statusCode === 409 || err.already_observed) {
            return res.status(409).json({
                error: err.message || "Today's observation has already been recorded for this plant.",
                already_observed: true,
                observation: err.observation
            });
        }
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/user/plants/:id/observations/retry — Retry a failed observation
router.post('/plants/:id/observations/retry', authenticate, authorize('USER'), observationUpload, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant ID' });
        }

        // Validate plant ownership
        const plantRes = await pool.query(
            'SELECT id, species FROM registered_plants WHERE id = $1 AND user_id = $2',
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registered plant not found or access denied' });
        }

        // Check if an observation exists for today
        const todayObsRes = await pool.query(
            'SELECT * FROM plant_observations WHERE plant_container_id = $1 AND observation_date = CURRENT_DATE',
            [plantId]
        );

        if (todayObsRes.rows.length === 0) {
            return res.status(400).json({ error: 'No observation found for today to retry. Use standard observation upload.' });
        }

        const existingObs = todayObsRes.rows[0];
        if (existingObs.processing_status === 'COMPLETED') {
            return res.status(400).json({ 
                error: "Today's observation is already COMPLETED and cannot be retried.",
                observation: existingObs 
            });
        }

        const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
        const imageFile = files?.image?.[0] || files?.observation_image?.[0] || files?.plant_image?.[0] || (req as any).file;

        if (!imageFile || !imageFile.buffer || imageFile.buffer.length === 0) {
            return res.status(400).json({ error: 'Replacement image file is required for observation retry' });
        }

        const obs = await IngestionService.processDailyObservation({
            plantId,
            userId,
            imageBuffer: imageFile.buffer,
            originalFilename: imageFile.originalname || `retry-${Date.now()}.png`,
            mimeType: imageFile.mimetype || 'image/png',
            source: 'MANUAL',
            isRetry: true,
        });

        res.json({
            message: 'Daily observation retried and completed successfully',
            observation: obs,
        });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// GET /api/user/plants/:id/observations — Get chronological observation history for a plant
router.get('/plants/:id/observations', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant ID' });
        }

        const plantRes = await pool.query(
            `SELECT * FROM registered_plants WHERE id = $1 AND user_id = $2`,
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registered plant not found or access denied' });
        }

        const obsRes = await pool.query(
            `SELECT * FROM plant_observations 
             WHERE plant_container_id = $1 AND user_id = $2
             ORDER BY observation_date DESC, created_at DESC`,
            [plantId, userId]
        );

        const toLocalDateStr = (val: Date | string): string => {
            if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
                return val.substring(0, 10);
            }
            const d = new Date(val);
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        };
        const todayStr = toLocalDateStr(new Date());
        const todayObservation = obsRes.rows.find(o => toLocalDateStr(o.observation_date) === todayStr);

        const formatObs = (o: any) => {
            if (!o) return null;
            return {
                ...o,
                secure_image_url: `/api/user/observations/${o.id}/image`,
            };
        };

        res.json({
            plant_id: plantId,
            today_completed: !!todayObservation,
            today_observation: formatObs(todayObservation),
            latest_observation: formatObs(obsRes.rows[0]),
            total_observations: obsRes.rows.length,
            observations: obsRes.rows.map(formatObs),
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/observations/:id — Get a single observation by ID (scoped to user)
router.get('/observations/:id', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const obsId = parseInt(req.params.id);
        if (isNaN(obsId)) {
            return res.status(400).json({ error: 'Invalid observation ID' });
        }

        const obsRes = await pool.query(
            `SELECT obs.*, rp.plant_name, rp.species as registered_species
             FROM plant_observations obs
             JOIN registered_plants rp ON obs.plant_container_id = rp.id
             WHERE obs.id = $1 AND obs.user_id = $2`,
            [obsId, userId]
        );

        if (obsRes.rows.length === 0) {
            return res.status(404).json({ error: 'Observation not found or access denied' });
        }

        res.json({ observation: obsRes.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/observations/:id/image — Retrieve observation image stream with authorization check
router.get('/observations/:id/image', authenticate, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const userRole = req.user!.role;
        const obsId = parseInt(req.params.id);
        if (isNaN(obsId)) {
            return res.status(400).json({ error: 'Invalid observation ID' });
        }

        const obsRes = await pool.query(
            'SELECT image_url, user_id FROM plant_observations WHERE id = $1',
            [obsId]
        );
        if (obsRes.rows.length === 0) {
            return res.status(404).json({ error: 'Observation not found' });
        }

        const obs = obsRes.rows[0];
        if (obs.user_id !== userId && userRole !== 'GOVERNMENT') {
            return res.status(403).json({ error: 'Forbidden: Access to observation image denied' });
        }

        const { stream, contentType, size } = await StorageService.getObjectStream(obs.image_url);
        res.setHeader('Content-Type', contentType);
        if (size) res.setHeader('Content-Length', size);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        stream.pipe(res);
    } catch (err: any) {
        res.status(404).json({ error: err.message || 'Image not found' });
    }
});

// GET /api/user/wallet
router.get('/wallet', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const wallet = await pool.query('SELECT * FROM wallets WHERE user_id = $1', [userId]);
        const earnings = await pool.query(
            `SELECT t.*, cc.plant_species FROM transactions t 
             JOIN carbon_credits cc ON t.credit_id = cc.id 
             WHERE t.from_user_id = $1 AND t.tx_type = 'TRANSFER' 
             ORDER BY t.created_at DESC`,
            [userId]
        );

        // Recent withdrawals
        const withdrawals = await pool.query(
            `SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
            [userId]
        );

        const totalWithdrawnRes = await pool.query(
            `SELECT COALESCE(SUM(amount), 0) as total FROM withdrawals WHERE user_id = $1 AND status = 'COMPLETED'`,
            [userId]
        );

        res.json({
            wallet: wallet.rows[0] || { balance: 0, carbon_points: 0 },
            earnings: earnings.rows,
            withdrawals: withdrawals.rows,
            total_withdrawn: parseFloat(totalWithdrawnRes.rows[0].total),
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/user/wallet/withdraw — Request simulated withdrawal
router.post('/wallet/withdraw', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { amount, destination_account, payout_method, simulate_failure, idempotency_key } = req.body;

        const result = await WithdrawalService.requestWithdrawal({
            userId,
            amount: parseFloat(amount),
            destinationAccount: destination_account,
            payoutMethod: payout_method,
            simulateFailure: Boolean(simulate_failure),
            idempotencyKey: idempotency_key,
        });

        res.status(result.status === 'FAILED' ? 400 : 201).json(result);
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// GET /api/user/wallet/withdrawals — List user withdrawals
router.get('/wallet/withdrawals', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const withdrawals = await WithdrawalService.getUserWithdrawals(userId);
        res.json({ withdrawals });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/wallet/withdrawals/:id — Get withdrawal by ID
router.get('/wallet/withdrawals/:id', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const wId = parseInt(req.params.id);
        if (isNaN(wId)) {
            return res.status(400).json({ error: 'Invalid withdrawal ID' });
        }
        const withdrawal = await WithdrawalService.getWithdrawal(wId, req.user!.id, req.user!.role);
        res.json({ withdrawal });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// GET /api/user/wallet/transactions — User transaction ledger
router.get('/wallet/transactions', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const txs = await pool.query(
            `SELECT t.*, cc.plant_species, w.withdrawal_number, o.order_number
             FROM transactions t
             LEFT JOIN carbon_credits cc ON t.credit_id = cc.id
             LEFT JOIN withdrawals w ON t.withdrawal_id = w.id
             LEFT JOIN orders o ON t.order_id = o.id
             WHERE t.from_user_id = $1 OR t.to_user_id = $1
             ORDER BY t.created_at DESC`,
            [userId]
        );
        res.json({ transactions: txs.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/user/carbon-data (for 3D tree — user-specific)
router.get('/carbon-data', authenticate, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const result = await pool.query(
            'SELECT COALESCE(carbon_points, 0) as total_points FROM wallets WHERE user_id = $1',
            [userId]
        );
        const points = parseInt(result.rows[0]?.total_points) || 0;
        // Clamp to 0-10 for UI (credit_score scale)
        const uiScore = Math.min(10, Math.max(0, Math.round(points / 10)));
        res.json({ total_points: points, ui_score: uiScore });
    } catch (err: any) {
        res.json({ total_points: 0, ui_score: 0 });
    }
});

export default router;
