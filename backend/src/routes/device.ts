import { Router, Response } from 'express';
import crypto from 'crypto';
import axios from 'axios';
import { pool } from '../index';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { IngestionService } from '../services/ingestion';

const router = Router();

// Helper to hash raw device API key with SHA-256
export function hashDeviceKey(apiKey: string): string {
    return crypto.createHash('sha256').update(apiKey).digest('hex');
}

// ──────────────────────────────────────────────
// 1. POST /api/user/plants/:id/devices — Register a camera/IoT device for a plant
// ──────────────────────────────────────────────
router.post('/plants/:id/devices', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant container ID' });
        }

        // Validate plant belongs to user
        const plantRes = await pool.query(
            'SELECT id, species, plant_name FROM registered_plants WHERE id = $1 AND user_id = $2',
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registered plant not found or access denied' });
        }

        const {
            device_name,
            device_type = 'ESP32_CAM',
            capture_time = '09:00',
            timezone = 'UTC',
            stream_url,
            config = {},
        } = req.body;

        if (!device_name || typeof device_name !== 'string' || device_name.trim().length === 0) {
            return res.status(400).json({ error: 'device_name is required' });
        }

        // Generate unique device_id and secret API key
        const randomSuffix = crypto.randomBytes(4).toString('hex').toUpperCase();
        const deviceId = `DEV-${plantId}-${randomSuffix}`;
        const rawApiKey = `gc_dev_${crypto.randomBytes(24).toString('hex')}`;
        const apiKeyHash = hashDeviceKey(rawApiKey);
        const apiKeyPrefix = `${rawApiKey.substring(0, 10)}...****`;

        const insertRes = await pool.query(
            `INSERT INTO plant_devices (
                plant_container_id,
                user_id,
                device_id,
                device_name,
                device_type,
                api_key_hash,
                api_key_prefix,
                status,
                capture_time,
                timezone,
                stream_url,
                config,
                created_at,
                updated_at
            ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8, $9, $10, $11, NOW(), NOW()
            ) RETURNING id, plant_container_id, user_id, device_id, device_name, device_type, api_key_prefix, status, capture_time, timezone, stream_url, config, created_at`,
            [
                plantId,
                userId,
                deviceId,
                device_name.trim(),
                device_type,
                apiKeyHash,
                apiKeyPrefix,
                capture_time,
                timezone,
                stream_url || null,
                JSON.stringify(config),
            ]
        );

        const device = insertRes.rows[0];

        // Return device record WITH raw api_key ONLY once during registration
        res.status(201).json({
            message: 'Camera device registered successfully. Secure your device API key now; it cannot be retrieved again.',
            device,
            api_key: rawApiKey,
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// ──────────────────────────────────────────────
// 2. GET /api/user/plants/:id/devices — List all devices registered for this plant
// ──────────────────────────────────────────────
router.get('/plants/:id/devices', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const plantId = parseInt(req.params.id);
        if (isNaN(plantId)) {
            return res.status(400).json({ error: 'Invalid plant container ID' });
        }

        // Validate plant belongs to user
        const plantRes = await pool.query(
            'SELECT id FROM registered_plants WHERE id = $1 AND user_id = $2',
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registered plant not found or access denied' });
        }

        // Query devices — explicitly exclude api_key_hash to prevent credential leakage
        const devicesRes = await pool.query(
            `SELECT id, plant_container_id, device_id, device_name, device_type, api_key_prefix, status,
                    capture_time, timezone, stream_url, last_successful_capture, last_attempted_capture,
                    last_error, config, created_at, updated_at
             FROM plant_devices 
             WHERE plant_container_id = $1 AND user_id = $2
             ORDER BY created_at DESC`,
            [plantId, userId]
        );

        res.json({ devices: devicesRes.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// ──────────────────────────────────────────────
// 3. GET /api/user/devices/:deviceId — Get device details
// ──────────────────────────────────────────────
router.get('/devices/:deviceId', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { deviceId } = req.params;

        const devRes = await pool.query(
            `SELECT d.id, d.plant_container_id, d.device_id, d.device_name, d.device_type, d.api_key_prefix,
                    d.status, d.capture_time, d.timezone, d.stream_url, d.last_successful_capture,
                    d.last_attempted_capture, d.last_error, d.config, d.created_at, d.updated_at,
                    p.species, p.plant_name
             FROM plant_devices d
             JOIN registered_plants p ON d.plant_container_id = p.id
             WHERE d.device_id = $1 AND d.user_id = $2`,
            [deviceId, userId]
        );

        if (devRes.rows.length === 0) {
            return res.status(404).json({ error: 'Device not found or access denied' });
        }

        res.json({ device: devRes.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// ──────────────────────────────────────────────
// 4. PUT /api/user/devices/:deviceId — Update device configuration
// ──────────────────────────────────────────────
router.put('/devices/:deviceId', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { deviceId } = req.params;
        const { device_name, capture_time, timezone, status, stream_url, config } = req.body;

        // Verify device ownership
        const devCheck = await pool.query(
            'SELECT id FROM plant_devices WHERE device_id = $1 AND user_id = $2',
            [deviceId, userId]
        );
        if (devCheck.rows.length === 0) {
            return res.status(404).json({ error: 'Device not found or access denied' });
        }

        const updateRes = await pool.query(
            `UPDATE plant_devices SET
                device_name = COALESCE($1, device_name),
                capture_time = COALESCE($2, capture_time),
                timezone = COALESCE($3, timezone),
                status = COALESCE($4, status),
                stream_url = COALESCE($5, stream_url),
                config = COALESCE($6, config),
                updated_at = NOW()
             WHERE device_id = $7 AND user_id = $8
             RETURNING id, plant_container_id, device_id, device_name, device_type, api_key_prefix, status, capture_time, timezone, stream_url, last_successful_capture, last_attempted_capture, last_error, config, updated_at`,
            [
                device_name || null,
                capture_time || null,
                timezone || null,
                status || null,
                stream_url !== undefined ? stream_url : null,
                config ? JSON.stringify(config) : null,
                deviceId,
                userId,
            ]
        );

        res.json({ message: 'Device configuration updated', device: updateRes.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// ──────────────────────────────────────────────
// 5. DELETE /api/user/devices/:deviceId — Deregister / delete device
// ──────────────────────────────────────────────
router.delete('/devices/:deviceId', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { deviceId } = req.params;

        const delRes = await pool.query(
            'DELETE FROM plant_devices WHERE device_id = $1 AND user_id = $2 RETURNING id, device_id',
            [deviceId, userId]
        );

        if (delRes.rows.length === 0) {
            return res.status(404).json({ error: 'Device not found or access denied' });
        }

        res.json({ message: 'Device deregistered successfully', device_id: deviceId });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// ──────────────────────────────────────────────
// 6. POST /api/user/devices/:deviceId/trigger — Manual trigger / test ingestion
// ──────────────────────────────────────────────
router.post('/devices/:deviceId/trigger', authenticate, authorize('USER'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { deviceId } = req.params;

        // Check ownership
        const devRes = await pool.query(
            `SELECT d.*, p.species, p.plant_name 
             FROM plant_devices d
             JOIN registered_plants p ON d.plant_container_id = p.id
             WHERE d.device_id = $1 AND d.user_id = $2`,
            [deviceId, userId]
        );

        if (devRes.rows.length === 0) {
            return res.status(404).json({ error: 'Device not found or access denied' });
        }

        const device = devRes.rows[0];

        // Valid verified green plant frame for testing / mock camera triggers
        let imageBuffer = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAADwAAAA8CAIAAAC1nk4lAAAAxElEQVRoBdXBQQEAAAABMYp4X2xR5bCZRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PojWn0xjR6Yxq9MY3emEZvTKM3ptEb0+iNafTGNHpjGr0xjd6YRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PojWn0xjR6Yxq9MY3emEZvTKM3ptEb0+iNafTGNHpjGr0xjd6YRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PozQCIpzYlhIAI+gAAAABJRU5ErkJggg==',
            'base64'
        );

        if (device.stream_url) {
            try {
                const streamRes = await axios.get(device.stream_url, {
                    responseType: 'arraybuffer',
                    timeout: 3000,
                });
                imageBuffer = Buffer.from(streamRes.data);
            } catch (streamErr: any) {
                const errMsg = `Camera stream unreachable: ${streamErr.message}`;
                await pool.query(
                    `UPDATE plant_devices SET status = 'ERROR', last_error = $1, last_attempted_capture = NOW() WHERE device_id = $2`,
                    [errMsg, device.device_id]
                );
                return res.status(502).json({ error: errMsg, device_status: 'ERROR' });
            }
        }

        const obs = await IngestionService.processDailyObservation({
            plantId: device.plant_container_id,
            userId: device.user_id,
            deviceId: device.device_id,
            imageBuffer,
            originalFilename: `trigger-${device.device_id}-${Date.now()}.png`,
            mimeType: 'image/png',
            source: 'DEVICE',
        });

        res.status(201).json({
            message: 'Camera capture triggered and daily observation recorded successfully',
            observation: obs,
        });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({
            error: err.message,
            already_observed: err.already_observed,
            observation: err.observation,
        });
    }
});

export default router;
