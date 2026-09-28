import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { pool } from '../index';
import { IngestionService } from '../services/ingestion';
import { SchedulerService } from '../services/scheduler';
import { hashDeviceKey } from './device';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';

const router = Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 }, // 15MB max limit
});

const JWT_SECRET = process.env.JWT_SECRET || 'greencoins_dev_jwt_secret_2024';

// ──────────────────────────────────────────────
// 1. POST /api/ingest/observation — Unified Ingestion Endpoint
// Supports BOTH camera devices (via X-Device-Key) AND users (via JWT token)
// ──────────────────────────────────────────────
router.post('/observation', upload.single('image'), async (req: Request, res: Response) => {
    try {
        let userId: number | null = null;
        let plantId: number | null = null;
        let deviceId: string | undefined = undefined;
        let source: 'DEVICE' | 'MANUAL' = 'MANUAL';

        // 1. Device Authentication check (X-Device-Key header or Bearer gc_dev_...)
        const rawDeviceKey = (req.headers['x-device-key'] as string) || 
            (req.headers.authorization && req.headers.authorization.startsWith('Bearer gc_dev_') 
                ? req.headers.authorization.substring(7) 
                : null);

        if (rawDeviceKey) {
            const keyHash = hashDeviceKey(rawDeviceKey.trim());
            const devRes = await pool.query(
                `SELECT d.*, p.user_id as plant_owner_id 
                 FROM plant_devices d
                 JOIN registered_plants p ON d.plant_container_id = p.id
                 WHERE d.api_key_hash = $1`,
                [keyHash]
            );

            if (devRes.rows.length === 0) {
                return res.status(401).json({ error: 'Invalid or revoked device API key' });
            }

            const device = devRes.rows[0];
            if (device.status === 'DISABLED') {
                return res.status(403).json({ error: 'Camera device is disabled' });
            }

            deviceId = device.device_id;
            plantId = device.plant_container_id;
            userId = device.user_id;
            source = 'DEVICE';

            // If payload explicitly provided plant_id, ensure device is not attempting cross-plant injection
            const payloadPlantId = parseInt(req.body.plant_id || req.query.plant_id);
            if (!isNaN(payloadPlantId) && payloadPlantId !== plantId) {
                return res.status(403).json({ error: 'Device is not authorized to submit for an unrelated plant container' });
            }
        } else {
            // 2. Fallback to User JWT Authentication
            const authHeader = req.headers.authorization;
            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                return res.status(401).json({ error: 'Authentication required. Provide X-Device-Key or User Bearer token.' });
            }

            const token = authHeader.substring(7);
            try {
                const decoded: any = jwt.verify(token, JWT_SECRET);
                userId = decoded.id;
            } catch {
                return res.status(401).json({ error: 'Invalid or expired user authentication token' });
            }

            plantId = parseInt(req.body.plant_id || req.query.plant_id);
            if (isNaN(plantId)) {
                return res.status(400).json({ error: 'plant_id is required for manual user ingestion' });
            }
            source = 'MANUAL';
        }

        // 3. File presence check
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'No image file provided in upload' });
        }

        // 4. Delegate to unified IngestionService
        const observation = await IngestionService.processDailyObservation({
            plantId: plantId!,
            userId: userId!,
            deviceId,
            imageBuffer: req.file.buffer,
            originalFilename: req.file.originalname,
            mimeType: req.file.mimetype,
            source,
        });

        res.status(201).json({
            message: 'Daily observation recorded successfully',
            observation,
        });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({
            error: err.message,
            already_observed: err.already_observed,
            observation: err.observation,
        });
    }
});

// ──────────────────────────────────────────────
// 2. POST /api/user/plants/:id/observations/retry — Retry a failed observation
// ──────────────────────────────────────────────
router.post('/plants/:id/observations/retry', authenticate, authorize('USER'), upload.single('image'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant ID' });
        }

        // Verify plant ownership
        const plantRes = await pool.query(
            'SELECT id FROM registered_plants WHERE id = $1 AND user_id = $2',
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registered plant not found or access denied' });
        }

        // Verify that today's observation is in FAILED status
        const todayObsRes = await pool.query(
            'SELECT * FROM plant_observations WHERE plant_container_id = $1 AND observation_date = CURRENT_DATE',
            [plantId]
        );

        if (todayObsRes.rows.length === 0) {
            return res.status(400).json({ error: 'No observation found for today to retry. Use standard observation upload.' });
        }

        const currentObs = todayObsRes.rows[0];
        if (currentObs.processing_status === 'COMPLETED') {
            return res.status(409).json({ error: "Today's observation is already completed successfully and cannot be retried." });
        }

        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'Replacement image file is required for observation retry' });
        }

        const updatedObs = await IngestionService.processDailyObservation({
            plantId,
            userId,
            deviceId: currentObs.device_id || undefined,
            imageBuffer: req.file.buffer,
            originalFilename: req.file.originalname,
            mimeType: req.file.mimetype,
            source: currentObs.ingestion_source || 'MANUAL',
            isRetry: true,
        });

        res.status(200).json({
            message: 'Observation retried and completed successfully',
            observation: updatedObs,
        });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({
            error: err.message,
            observation_id: err.observation_id,
            status: err.status,
            failure_reason: err.failure_reason,
        });
    }
});

/**
 * Middleware: Secure the scheduler trigger endpoint.
 * Rejects unauthenticated requests (401), standard users (403), and invalid secrets (403).
 * Accepts valid X-Scheduler-Secret or Admin JWT.
 */
export function authenticateSchedulerRequest(req: Request, res: Response, next: NextFunction) {
    const configuredSecret = process.env.SCHEDULER_SECRET ||
        (process.env.NODE_ENV === 'production' ? undefined : 'greencoins_internal_scheduler_secret_2024');

    const providedSecret = (req.headers['x-scheduler-secret'] as string) ||
        (req.headers['x-service-key'] as string);

    // 1. Direct secret header provided
    if (providedSecret) {
        if (!configuredSecret) {
            console.error('[SchedulerSecurity] Critical: SCHEDULER_SECRET is not configured in production environment.');
            return res.status(500).json({ error: 'Scheduler service misconfigured: Secret required' });
        }
        const bufA = Buffer.from(providedSecret.trim());
        const bufB = Buffer.from(configuredSecret.trim());
        if (bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
            return next();
        }
        return res.status(403).json({ error: 'Forbidden: Invalid scheduler credential' });
    }

    // 2. Authorization header (Bearer token or JWT)
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        return res.status(401).json({ error: 'Unauthorized: Scheduler authentication required' });
    }

    if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring(7).trim();
        if (configuredSecret) {
            const bufA = Buffer.from(token);
            const bufB = Buffer.from(configuredSecret.trim());
            if (bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
                return next();
            }
        }

        try {
            const decoded = jwt.verify(token, JWT_SECRET) as any;
            if (decoded && decoded.role === 'ADMIN') {
                return next();
            }
            return res.status(403).json({ error: 'Forbidden: Standard users cannot trigger system scheduler' });
        } catch {
            return res.status(403).json({ error: 'Forbidden: Invalid scheduler credential' });
        }
    }

    return res.status(401).json({ error: 'Unauthorized: Scheduler authentication required' });
}

// ──────────────────────────────────────────────
// 3. POST /api/scheduler/tick — Trigger scheduler tick (secured internal/admin endpoint)
// ──────────────────────────────────────────────
router.post('/scheduler/tick', authenticateSchedulerRequest, async (req: Request, res: Response) => {
    try {
        const targetDate = req.body.date as string | undefined;
        const jobGen = await SchedulerService.generateDailyJobs(targetDate);
        const jobProcess = await SchedulerService.processPendingJobs(20);

        res.json({
            status: 'ok',
            message: 'Scheduler tick executed successfully',
            jobs_generated: jobGen,
            generated_jobs: jobGen.created,
            jobs_processed: jobProcess,
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// ──────────────────────────────────────────────
// 4. GET /api/user/plants/:id/scheduler-jobs — View scheduler jobs for a plant
// ──────────────────────────────────────────────
router.get('/plants/:id/scheduler-jobs', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);

        const plantRes = await pool.query(
            'SELECT id FROM registered_plants WHERE id = $1 AND user_id = $2',
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registered plant not found or access denied' });
        }

        const jobsRes = await pool.query(
            `SELECT j.*, d.device_name, d.device_type 
             FROM ingestion_jobs j
             JOIN plant_devices d ON j.device_id = d.device_id
             WHERE j.plant_container_id = $1
             ORDER BY j.scheduled_date DESC, j.id DESC
             LIMIT 30`,
            [plantId]
        );

        res.json({ jobs: jobsRes.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

export default router;
