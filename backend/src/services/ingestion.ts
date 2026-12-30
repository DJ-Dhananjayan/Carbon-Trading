import axios from 'axios';
import FormData from 'form-data';
import { pool } from '../index';
import { StorageService } from './storage';

export interface IngestionOptions {
    plantId: number;
    userId: number;
    deviceId?: string;
    imageBuffer: Buffer;
    originalFilename?: string;
    mimeType?: string;
    source?: 'MANUAL' | 'DEVICE' | 'SCHEDULED_WORKER';
    isRetry?: boolean;
}

export class IngestionService {
    /**
     * Validate image buffer headers, size, and integrity.
     */
    static validateImageBuffer(buffer: Buffer, mimeType?: string): void {
        if (!buffer || buffer.length === 0) {
            const err: any = new Error('Empty or missing image buffer provided');
            err.statusCode = 400;
            throw err;
        }

        const maxSizeBytes = 15 * 1024 * 1024; // 15MB
        if (buffer.length > maxSizeBytes) {
            const err: any = new Error('Image file exceeds maximum allowable size of 15MB');
            err.statusCode = 400;
            throw err;
        }

        if (buffer.length < 32) {
            const err: any = new Error('File is too small to be a valid image frame');
            err.statusCode = 400;
            throw err;
        }

        // Verify image magic bytes
        const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
        const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
        const isWebp = buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';

        if (!isJpeg && !isPng && !isWebp) {
            const err: any = new Error('Unsupported or corrupt image format. Allowed formats: JPEG, PNG, WebP');
            err.statusCode = 400;
            throw err;
        }
    }

    /**
     * Core unified observation ingestion pipeline.
     * Reused across manual user uploads, device automated pushes, and scheduler pulls.
     */
    static async processDailyObservation(options: IngestionOptions): Promise<any> {
        const {
            plantId,
            userId,
            deviceId,
            imageBuffer,
            originalFilename = 'observation.jpg',
            mimeType = 'image/jpeg',
            source = 'MANUAL',
            isRetry = false,
        } = options;

        // 1. Validate plant exists & belongs to user
        const plantRes = await pool.query(
            'SELECT * FROM registered_plants WHERE id = $1 AND user_id = $2',
            [plantId, userId]
        );
        if (plantRes.rows.length === 0) {
            const err: any = new Error('Registered plant not found or access denied');
            err.statusCode = 404;
            throw err;
        }
        const plant = plantRes.rows[0];

        // 2. Validate device association if deviceId provided
        if (deviceId) {
            const devRes = await pool.query(
                'SELECT * FROM plant_devices WHERE device_id = $1 AND plant_container_id = $2 AND user_id = $3',
                [deviceId, plantId, userId]
            );
            if (devRes.rows.length === 0) {
                const err: any = new Error('Device not associated with this registered plant or access denied');
                err.statusCode = 403;
                throw err;
            }
            if (devRes.rows[0].status === 'DISABLED') {
                const err: any = new Error('Device is currently disabled');
                err.statusCode = 403;
                throw err;
            }
        }

        // 3. Validate image integrity
        this.validateImageBuffer(imageBuffer, mimeType);

        // 4. Duplicate observation check for today's calendar date
        const todayObsRes = await pool.query(
            'SELECT * FROM plant_observations WHERE plant_container_id = $1 AND observation_date = CURRENT_DATE',
            [plantId]
        );

        let observationId: number;
        let retryCount = 0;

        if (todayObsRes.rows.length > 0) {
            const existing = todayObsRes.rows[0];
            if (existing.processing_status === 'COMPLETED' && !isRetry) {
                const err: any = new Error("Today's observation has already been recorded for this plant.");
                err.statusCode = 409;
                err.already_observed = true;
                err.observation = existing;
                throw err;
            }

            // Existing failed observation can be retried in-place
            observationId = existing.id;
            retryCount = (existing.retry_count || 0) + 1;
            await pool.query(
                `UPDATE plant_observations 
                 SET processing_status = 'PROCESSING', retry_count = $1, ingestion_source = $2, device_id = $3, updated_at = NOW() 
                 WHERE id = $4`,
                [retryCount, source, deviceId || null, observationId]
            );
        } else {
            // Create pending observation record
            const initObsRes = await pool.query(
                `INSERT INTO plant_observations (
                    plant_container_id, user_id, observation_date, processing_status,
                    ingestion_source, device_id, retry_count, created_at, updated_at
                ) VALUES (
                    $1, $2, CURRENT_DATE, 'PROCESSING', $3, $4, 0, NOW(), NOW()
                ) RETURNING id`,
                [plantId, userId, source, deviceId || null]
            );
            observationId = initObsRes.rows[0].id;
        }

        // 5. Store image in object storage / local store
        let storedImageUrl = '';
        try {
            storedImageUrl = await StorageService.storeObservationImage(
                imageBuffer,
                originalFilename,
                mimeType,
                plantId
            );
            await pool.query('UPDATE plant_observations SET image_url = $1 WHERE id = $2', [
                storedImageUrl,
                observationId,
            ]);
        } catch (storeErr: any) {
            await pool.query(
                "UPDATE plant_observations SET processing_status = 'FAILED', failure_reason = $1 WHERE id = $2",
                [`Storage error: ${storeErr.message}`, observationId]
            );
            throw storeErr;
        }

        // 6. Invoke ML microservice (/observe-plant)
        let mlResult: any = null;
        let mlFailed = false;
        let mlErrorMsg = '';

        try {
            const mlUrl = process.env.ML_SERVICE_URL || 'http://ml-service:8000';
            const formData = new FormData();
            formData.append('image', imageBuffer, {
                filename: originalFilename,
                contentType: mimeType,
            });
            if (plant.species) {
                formData.append('known_species', plant.species);
            }
            formData.append('plant_id', String(plantId));

            const mlResponse = await axios.post(`${mlUrl}/observe-plant`, formData, {
                timeout: 25000,
                headers: formData.getHeaders(),
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
            });

            mlResult = mlResponse.data;
        } catch (err: any) {
            if (err.response && (err.response.status === 400 || err.response.status === 422)) {
                mlFailed = true;
                const detail = err.response.data?.detail;
                if (typeof detail === 'object') {
                    mlErrorMsg = detail.message || detail.rejection_reason || JSON.stringify(detail);
                } else {
                    mlErrorMsg = detail || 'ML analysis rejected the image.';
                }
            } else {
                // Offline fallback with IPCC default parameters
                const baseBiomass = Number(plant.baseline_biomass_kg || plant.current_biomass) || 1.0;
                const carbonStock = baseBiomass * 0.47;
                const co2eStock = carbonStock * (44.0 / 12.0);
                const annualSeq = Math.max(0.5, Math.min(50.0, baseBiomass * 1.5));
                const dailySeq = Math.round((annualSeq / 365.25) * 10000) / 10000;
                mlResult = {
                    plant_detected: true,
                    species: plant.species || 'Unknown Plant',
                    health_score: 75.0,
                    biomass: baseBiomass,
                    estimated_biomass_kg: baseBiomass,
                    carbon_stock: Math.round(carbonStock * 10000) / 10000,
                    estimated_carbon_stock_kg: Math.round(carbonStock * 10000) / 10000,
                    co2e_estimate: Math.round(co2eStock * 10000) / 10000,
                    estimated_total_co2e_stock: Math.round(co2eStock * 10000) / 10000,
                    estimated_daily_co2e_sequestration: dailySeq,
                    daily_co2e_sequestration_kg: dailySeq,
                    estimated_annual_co2e_sequestration: Math.round(annualSeq * 100) / 100,
                    confidence: 0.70,
                    model_version: 'v6.0.0-scientific-hardened-fallback',
                    calculation_version: 'v6.0.0-fao-ipcc-allometric-fallback',
                    estimation_method: 'baseline_allometric_fallback',
                    warnings: [
                        'ML microservice unavailable; estimated using FAO/IPCC baseline coefficients.',
                        'Standing carbon stock represents total accumulated plant matter over lifetime, NOT daily capture.',
                    ],
                    quality_metrics: {
                        mean_luminance: 120.0,
                        exposure_status: 'NORMAL',
                        plant_coverage: 0.5,
                        quality_flags: ['FALLBACK_OFFLINE'],
                    },
                    observation_metadata: {
                        source: 'backend_fallback',
                        units: {
                            biomass: 'kg_dry_biomass',
                            carbon_fraction: '0.47 (IPCC 2006)',
                            carbon_stock: 'kg_carbon',
                            co2e_ratio: '44/12 molecular ratio',
                            estimated_total_co2e_stock: 'kg_co2e',
                            daily_sequestration: 'kg_co2e_per_day',
                        },
                    },
                };
            }
        }

        // 7. Handle ML Failure or Unusable Frame
        if (mlFailed || (mlResult && mlResult.plant_detected === false)) {
            const finalReason = mlErrorMsg || 'No detectable plant structure in uploaded frame';
            await pool.query(
                `UPDATE plant_observations 
                 SET processing_status = 'FAILED', failure_reason = $1, updated_at = NOW() 
                 WHERE id = $2`,
                [finalReason, observationId]
            );

            if (deviceId) {
                await pool.query(
                    'UPDATE plant_devices SET last_attempted_capture = NOW(), last_error = $1 WHERE device_id = $2',
                    [finalReason, deviceId]
                );
            }

            const err: any = new Error(`Observation processing failed: ${finalReason}`);
            err.statusCode = 400;
            err.observation_id = observationId;
            err.status = 'FAILED';
            err.failure_reason = finalReason;
            throw err;
        }

        // 8. Update Observation to COMPLETED
        const updateRes = await pool.query(
            `UPDATE plant_observations SET
                species = $1,
                health_score = $2,
                biomass_kg = $3,
                carbon_stock_kg = $4,
                co2e_kg = $5,
                daily_co2e_sequestration_kg = $6,
                ml_confidence = $7,
                model_version = $8,
                calculation_version = $9,
                estimation_method = $10,
                processing_status = 'COMPLETED',
                failure_reason = NULL,
                calculation_metadata = $11,
                quality_metrics = $12,
                raw_ml_response = $13,
                updated_at = NOW()
             WHERE id = $14
             RETURNING *`,
            [
                mlResult.species || plant.species || 'Unknown Plant',
                mlResult.health_score || 0,
                mlResult.estimated_biomass_kg ?? mlResult.biomass ?? 0,
                mlResult.estimated_carbon_stock_kg ?? mlResult.carbon_stock ?? 0,
                mlResult.estimated_total_co2e_stock ?? mlResult.co2e_estimate ?? 0,
                mlResult.estimated_daily_co2e_sequestration ?? mlResult.daily_co2e_sequestration_kg ?? 0,
                mlResult.confidence || 0,
                mlResult.model_version || 'v6.0.0-scientific-hardened',
                mlResult.calculation_version || 'v6.0.0-fao-ipcc-allometric',
                mlResult.estimation_method || 'allometric_growth_stage_and_health_model',
                JSON.stringify({
                    ...(mlResult.observation_metadata || {}),
                    warnings: mlResult.warnings || [],
                }),
                JSON.stringify(mlResult.quality_metrics || {}),
                JSON.stringify(mlResult),
                observationId,
            ]
        );

        // 9. Update device telemetry if present
        if (deviceId) {
            await pool.query(
                `UPDATE plant_devices 
                 SET last_successful_capture = NOW(), last_attempted_capture = NOW(), last_error = NULL, status = 'ACTIVE' 
                 WHERE device_id = $1`,
                [deviceId]
            );
        }

        // 10. Update registered plant today_observed status
        await pool.query('UPDATE registered_plants SET updated_at = NOW() WHERE id = $1', [plantId]);

        return updateRes.rows[0];
    }
}
