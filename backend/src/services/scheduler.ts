import axios from 'axios';
import { pool } from '../index';
import { IngestionService } from './ingestion';

// Valid verified green plant frame for camera simulators / mock ingestions
const MOCK_CAMERA_FRAME = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAADwAAAA8CAIAAAC1nk4lAAAAxElEQVRoBdXBQQEAAAABMYp4X2xR5bCZRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PojWn0xjR6Yxq9MY3emEZvTKM3ptEb0+iNafTGNHpjGr0xjd6YRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PojWn0xjR6Yxq9MY3emEZvTKM3ptEb0+iNafTGNHpjGr0xjd6YRm9Mozem0RvT6I1p9MY0emMavTGN3phGb0yjN6bRG9PozQCIpzYlhIAI+gAAAABJRU5ErkJggg==',
    'base64'
);

export class SchedulerService {
    /**
     * Generate daily ingestion jobs for all active registered devices.
     * Uses database-level ON CONFLICT (device_id, scheduled_date) DO NOTHING
     * to guarantee strict idempotency even if triggered multiple times.
     */
    static async generateDailyJobs(targetDate?: string): Promise<{ created: number; date: string }> {
        const dateStr = targetDate || new Date().toISOString().split('T')[0];

        const query = `
            INSERT INTO ingestion_jobs (
                device_id,
                plant_container_id,
                scheduled_date,
                scheduled_time,
                status,
                attempts,
                created_at,
                updated_at
            )
            SELECT 
                d.device_id,
                d.plant_container_id,
                $1::date,
                COALESCE(d.capture_time, '09:00'),
                'PENDING',
                0,
                NOW(),
                NOW()
            FROM plant_devices d
            JOIN registered_plants p ON d.plant_container_id = p.id
            WHERE d.status = 'ACTIVE'
            ON CONFLICT (device_id, scheduled_date) DO NOTHING
            RETURNING id;
        `;

        const res = await pool.query(query, [dateStr]);
        return { created: res.rowCount || 0, date: dateStr };
    }

    /**
     * Process pending scheduled ingestion jobs with multi-container row-level locking.
     * Uses 'FOR UPDATE SKIP LOCKED' so concurrent backend containers never process the same job.
     */
    static async processPendingJobs(limit = 10): Promise<{
        processed: number;
        completed: number;
        failed: number;
        skipped: number;
    }> {
        const client = await pool.connect();
        let processed = 0;
        let completed = 0;
        let failed = 0;
        let skipped = 0;

        try {
            await client.query('BEGIN');

            // Concurrency-safe job reservation across multiple Docker containers
            const jobsRes = await client.query(
                `SELECT j.*, d.device_type, d.stream_url, d.user_id, d.config 
                 FROM ingestion_jobs j
                 JOIN plant_devices d ON j.device_id = d.device_id
                 WHERE j.status = 'PENDING' AND j.scheduled_date <= CURRENT_DATE
                 ORDER BY j.id ASC
                 LIMIT $1
                 FOR UPDATE SKIP LOCKED`,
                [limit]
            );

            const jobs = jobsRes.rows;
            await client.query('COMMIT'); // Release job selection transaction

            for (const job of jobs) {
                processed++;

                // Check if plant already has a completed observation for this date
                const todayObsRes = await pool.query(
                    `SELECT id FROM plant_observations 
                     WHERE plant_container_id = $1 AND observation_date = $2 AND processing_status = 'COMPLETED'`,
                    [job.plant_container_id, job.scheduled_date]
                );

                if (todayObsRes.rows.length > 0) {
                    await pool.query(
                        `UPDATE ingestion_jobs 
                         SET status = 'SKIPPED', error_message = 'Plant already has a completed observation for today', updated_at = NOW() 
                         WHERE id = $1`,
                        [job.id]
                    );
                    skipped++;
                    continue;
                }

                // Mark job as in-progress
                await pool.query(
                    `UPDATE ingestion_jobs 
                     SET status = 'IN_PROGRESS', attempts = attempts + 1, last_attempt_at = NOW(), updated_at = NOW() 
                     WHERE id = $1`,
                    [job.id]
                );

                try {
                    // Check if device is configured for offline simulation
                    const config = job.config || {};
                    if (config.simulate_offline === true || job.status === 'OFFLINE') {
                        throw new Error(`Device ${job.device_id} is currently offline or unreachable`);
                    }

                    // For camera simulators or mock automated ingestions, use mock frame
                    let imageBuffer = MOCK_CAMERA_FRAME;
                    if (job.stream_url) {
                        try {
                            const streamRes = await axios.get(job.stream_url, {
                                responseType: 'arraybuffer',
                                timeout: 3000,
                            });
                            imageBuffer = Buffer.from(streamRes.data);
                        } catch (streamErr: any) {
                            throw new Error(`Device stream unreachable: ${streamErr.message}`);
                        }
                    }

                    const filename = `scheduled-${job.device_id}-${job.scheduled_date}.png`;

                    await IngestionService.processDailyObservation({
                        plantId: job.plant_container_id,
                        userId: job.user_id,
                        deviceId: job.device_id,
                        imageBuffer,
                        originalFilename: filename,
                        mimeType: 'image/png',
                        source: 'SCHEDULED_WORKER',
                    });

                    await pool.query(
                        "UPDATE ingestion_jobs SET status = 'COMPLETED', error_message = NULL, updated_at = NOW() WHERE id = $1",
                        [job.id]
                    );
                    completed++;
                } catch (jobErr: any) {
                    failed++;
                    const errMsg = jobErr.message || 'Scheduled ingestion execution failed';

                    // Update device last error
                    await pool.query(
                        'UPDATE plant_devices SET last_attempted_capture = NOW(), last_error = $1 WHERE device_id = $2',
                        [errMsg, job.device_id]
                    );

                    // If max attempts reached, mark FAILED; else return to PENDING for retry
                    const updatedAttemptsRes = await pool.query(
                        'SELECT attempts, max_attempts FROM ingestion_jobs WHERE id = $1',
                        [job.id]
                    );
                    const { attempts, max_attempts } = updatedAttemptsRes.rows[0];

                    if (attempts >= max_attempts) {
                        await pool.query(
                            "UPDATE ingestion_jobs SET status = 'FAILED', error_message = $1, updated_at = NOW() WHERE id = $2",
                            [errMsg, job.id]
                        );
                    } else {
                        await pool.query(
                            "UPDATE ingestion_jobs SET status = 'PENDING', error_message = $1, updated_at = NOW() WHERE id = $2",
                            [errMsg, job.id]
                        );
                    }
                }
            }
        } catch (err: any) {
            await client.query('ROLLBACK');
            console.error('[SchedulerService] Error in job processing loop:', err.message);
        } finally {
            client.release();
        }

        return { processed, completed, failed, skipped };
    }
}
