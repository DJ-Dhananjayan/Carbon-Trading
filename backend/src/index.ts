import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import Redis from 'ioredis';
import mongoose from 'mongoose';
import { Client as MinioClient } from 'minio';

import path from 'path';
import fs from 'fs';
import authRoutes from './routes/auth';
import userRoutes from './routes/user';
import deviceRoutes from './routes/device';
import ingestRoutes from './routes/ingest';
import industryRoutes from './routes/industry';
import governmentRoutes from './routes/government';
import { SchedulerService } from './services/scheduler';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// PostgreSQL
export const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
    database: process.env.POSTGRES_DB || 'greencoins',
    user: process.env.POSTGRES_USER || 'greencoins',
    password: process.env.POSTGRES_PASSWORD || 'greencoins_secret',
});

// Redis
export const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    lazyConnect: true,
    retryStrategy: (times: number) => Math.min(times * 50, 2000),
    maxRetriesPerRequest: 0,
});
redis.on('error', () => {
    // Suppress unhandled error event when Redis is offline in local dev mode
});

// MinIO
export const minioClient = new MinioClient({
    endPoint: process.env.MINIO_ENDPOINT || 'localhost',
    port: parseInt(process.env.MINIO_PORT || '9000'),
    useSSL: false,
    accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
    secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin123',
});

// MongoDB connection (for logs)
const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/greencoins_logs';
mongoose.connect(mongoUri).then(() => console.log('MongoDB connected'))
    .catch((err: Error) => console.log('MongoDB connection error (non-critical):', err.message));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/user', deviceRoutes);
app.use('/api/ingest', ingestRoutes);
app.use('/api', ingestRoutes);
app.use('/api/industry', industryRoutes);
app.use('/api/government', governmentRoutes);

import { LedgerService } from './services/ledger';

app.post('/api/blockchain/reconcile', async (_req, res) => {
    try {
        const result = await LedgerService.reconcile();
        res.json({ status: 'success', ...result });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Health check
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'greencoins-backend', pricing: '1 kg CO2 = 1 unit = ₹100' });
});

// Serve frontend production build (Single unified application)
const frontendDist = path.resolve(__dirname, '../../frontend/dist');
if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
            return next();
        }
        res.sendFile(path.join(frontendDist, 'index.html'));
    });
}

// MinIO bucket init
async function initMinio() {
    const bucket = process.env.MINIO_BUCKET || 'greencoins';
    try {
        const exists = await minioClient.bucketExists(bucket);
        if (!exists) {
            await minioClient.makeBucket(bucket);
            console.log(`MinIO bucket '${bucket}' created`);

            const policy = {
                Version: '2012-10-17',
                Statement: [
                    {
                        Effect: 'Allow',
                        Principal: { AWS: ['*'] },
                        Action: ['s3:GetObject'],
                        Resource: [`arn:aws:s3:::${bucket}/*`],
                    },
                ],
            };
            await minioClient.setBucketPolicy(bucket, JSON.stringify(policy));
            console.log('MinIO bucket policy set to public read');
        }
    } catch (err: any) {
        console.log('MinIO init warning (non-critical):', err.message);
    }
}

// ──────────────────────────────────────────────
// 24-hour auto-expiry: delete expired credits & deduct points
// Runs every 30 minutes
// ──────────────────────────────────────────────
async function cleanupExpiredCredits() {
    try {
        // Find expired credits
        const expired = await pool.query(
            `SELECT id, creator_id, carbon_points, plant_image_url FROM carbon_credits 
             WHERE expires_at < NOW() AND status NOT IN ('EXPIRED', 'SOLD')`
        );

        if (expired.rows.length === 0) return;

        console.log(`[Cleanup] Found ${expired.rows.length} expired credits`);

        for (const credit of expired.rows) {
            // Deduct carbon points from wallet
            await pool.query(
                'UPDATE wallets SET carbon_points = GREATEST(0, carbon_points - $1), updated_at = NOW() WHERE user_id = $2',
                [credit.carbon_points, credit.creator_id]
            );

            // Try to delete image from MinIO
            if (credit.plant_image_url) {
                try {
                    const bucket = process.env.MINIO_BUCKET || 'greencoins';
                    const objectName = credit.plant_image_url.replace(`/${bucket}/`, '');
                    await minioClient.removeObject(bucket, objectName);
                    console.log(`[Cleanup] Deleted image: ${objectName}`);
                } catch (err: any) {
                    console.log(`[Cleanup] Image delete warning: ${err.message}`);
                }
            }

            // Mark as expired
            await pool.query(
                "UPDATE carbon_credits SET status = 'EXPIRED', plant_image_url = NULL, updated_at = NOW() WHERE id = $1",
                [credit.id]
            );
        }

        console.log(`[Cleanup] Processed ${expired.rows.length} expired credits`);
    } catch (err: any) {
        console.log('[Cleanup] Error:', err.message);
    }
}

// ──────────────────────────────────────────────
// Database auto-migration: ensure all columns exist
// This fixes the issue where Docker volumes retain old schemas
// ──────────────────────────────────────────────
async function runMigrations() {
    const migrations = [
        // carbon_credits columns
        `ALTER TYPE credit_status ADD VALUE IF NOT EXISTS 'EXPIRED'`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS plant_name VARCHAR(255)`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS plant_age_years DECIMAL(5,1) DEFAULT 0`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS plant_health INTEGER DEFAULT 0`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS carbon_per_day_kg DECIMAL(10,4) DEFAULT 0`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS carbon_points DECIMAL(10,4) DEFAULT 0`,
        `ALTER TABLE carbon_credits ALTER COLUMN carbon_points TYPE DECIMAL(10,4)`,
        `ALTER TABLE wallets ALTER COLUMN carbon_points TYPE DECIMAL(10,4)`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS ml_prediction JSONB`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP DEFAULT (NOW() + INTERVAL '24 hours')`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS blockchain_asset_id VARCHAR(255)`,
        // industry_pollution_data table (may not exist in old schemas)
        `CREATE TABLE IF NOT EXISTS industry_pollution_data (
            id SERIAL PRIMARY KEY,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            year INTEGER NOT NULL,
            pollutant_gas VARCHAR(50) NOT NULL,
            pollutant_tons DECIMAL(12,2) NOT NULL,
            manufactured_product VARCHAR(255),
            absorbable VARCHAR(10) DEFAULT 'No',
            created_at TIMESTAMP DEFAULT NOW()
        )`,
        // Industries table columns
        `ALTER TABLE industries ADD COLUMN IF NOT EXISTS total_pollution_tons DECIMAL(12,2) DEFAULT 0.00`,
        `ALTER TABLE industries ADD COLUMN IF NOT EXISTS pollution_csv_uploaded BOOLEAN DEFAULT FALSE`,
        // Indexes (IF NOT EXISTS supported in PG 9.5+)
        `CREATE INDEX IF NOT EXISTS idx_credits_expires ON carbon_credits(expires_at)`,
        `CREATE INDEX IF NOT EXISTS idx_pollution_user ON industry_pollution_data(user_id)`,
        // registered_plants table
        `CREATE TABLE IF NOT EXISTS registered_plants (
            id SERIAL PRIMARY KEY,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            species VARCHAR(255) NOT NULL,
            plant_name VARCHAR(255),
            original_image_url VARCHAR(500),
            image_fingerprint VARCHAR(255),
            created_at TIMESTAMP DEFAULT NOW(),
            last_claim_date TIMESTAMP DEFAULT NOW(),
            next_claim_date TIMESTAMP DEFAULT (NOW() + INTERVAL '365 days'),
            current_health INTEGER DEFAULT 0,
            current_biomass DECIMAL(10,4) DEFAULT 0,
            current_carbon_stock DECIMAL(10,4) DEFAULT 0,
            current_co2e DECIMAL(10,4) DEFAULT 0,
            total_carbon_points DECIMAL(10,4) DEFAULT 0,
            total_claims_count INTEGER DEFAULT 1,
            status VARCHAR(50) DEFAULT 'ACTIVE'
        )`,
        // plant_claims table
        `CREATE TABLE IF NOT EXISTS plant_claims (
            id SERIAL PRIMARY KEY,
            plant_container_id INTEGER REFERENCES registered_plants(id) ON DELETE CASCADE,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            credit_id INTEGER REFERENCES carbon_credits(id) ON DELETE SET NULL,
            cycle_number INTEGER NOT NULL,
            claim_date TIMESTAMP DEFAULT NOW(),
            previous_claim_date TIMESTAMP,
            next_claim_date TIMESTAMP NOT NULL,
            health_score INTEGER DEFAULT 0,
            biomass_kg DECIMAL(10,4) DEFAULT 0,
            carbon_stock_kg DECIMAL(10,4) DEFAULT 0,
            co2e_kg DECIMAL(10,4) DEFAULT 0,
            carbon_points DECIMAL(10,4) DEFAULT 0,
            calculation_metadata JSONB,
            created_at TIMESTAMP DEFAULT NOW(),
            UNIQUE(plant_container_id, cycle_number)
        )`,
        // carbon_credits linking columns
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS plant_container_id INTEGER REFERENCES registered_plants(id) ON DELETE SET NULL`,
        `ALTER TABLE carbon_credits ADD COLUMN IF NOT EXISTS claim_id INTEGER REFERENCES plant_claims(id) ON DELETE SET NULL`,
        // Indexes for plant_containers and plant_claims
        `CREATE INDEX IF NOT EXISTS idx_reg_plants_user ON registered_plants(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_reg_plants_fingerprint ON registered_plants(image_fingerprint)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_claims_container ON plant_claims(plant_container_id)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_claims_user ON plant_claims(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_claims_credit ON plant_claims(credit_id)`,
        `CREATE INDEX IF NOT EXISTS idx_credits_container ON carbon_credits(plant_container_id)`,
        `CREATE INDEX IF NOT EXISTS idx_credits_claim ON carbon_credits(claim_id)`,
        // plant_observations table (Stage 5 Daily Observations)
        `CREATE TABLE IF NOT EXISTS plant_observations (
            id SERIAL PRIMARY KEY,
            plant_container_id INTEGER NOT NULL REFERENCES registered_plants(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            observation_date DATE NOT NULL DEFAULT CURRENT_DATE,
            image_url VARCHAR(500),
            species VARCHAR(255),
            health_score INTEGER DEFAULT 0,
            biomass_kg DECIMAL(10,4) DEFAULT 0,
            carbon_stock_kg DECIMAL(10,4) DEFAULT 0,
            co2e_kg DECIMAL(10,4) DEFAULT 0,
            ml_confidence DECIMAL(5,4) DEFAULT 0,
            model_version VARCHAR(50) DEFAULT 'v5.0.0',
            processing_status VARCHAR(50) DEFAULT 'COMPLETED',
            raw_ml_response JSONB,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW(),
            UNIQUE(plant_container_id, observation_date)
        )`,
        `CREATE INDEX IF NOT EXISTS idx_plant_obs_container_date ON plant_observations(plant_container_id, observation_date)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_obs_user ON plant_observations(user_id)`,
        // Stage 6: Scientific Telemetry Hardening columns
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS daily_co2e_sequestration_kg DECIMAL(10,4) DEFAULT 0`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS calculation_version VARCHAR(50) DEFAULT 'v6.0.0-scientific-fao-ipcc'`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS estimation_method VARCHAR(100) DEFAULT 'allometric_growth_stage_and_health_model'`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS calculation_metadata JSONB`,
        // Stage 7: Automated Ingestion & Camera Integration
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS ingestion_source VARCHAR(30) DEFAULT 'MANUAL'`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS device_id VARCHAR(100)`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS failure_reason TEXT`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS retry_count INT DEFAULT 0`,
        `ALTER TABLE plant_observations ADD COLUMN IF NOT EXISTS quality_metrics JSONB DEFAULT '{}'::jsonb`,
        `CREATE TABLE IF NOT EXISTS plant_devices (
            id SERIAL PRIMARY KEY,
            plant_container_id INTEGER NOT NULL REFERENCES registered_plants(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            device_id VARCHAR(100) UNIQUE NOT NULL,
            device_name VARCHAR(150) NOT NULL,
            device_type VARCHAR(50) DEFAULT 'ESP32_CAM',
            api_key_hash VARCHAR(255) NOT NULL,
            api_key_prefix VARCHAR(64) NOT NULL,
            status VARCHAR(30) DEFAULT 'ACTIVE',
            capture_time VARCHAR(10) DEFAULT '09:00',
            timezone VARCHAR(50) DEFAULT 'UTC',
            stream_url VARCHAR(500),
            last_successful_capture TIMESTAMP WITH TIME ZONE,
            last_attempted_capture TIMESTAMP WITH TIME ZONE,
            last_error TEXT,
            config JSONB DEFAULT '{}'::jsonb,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_plant_devices_plant ON plant_devices(plant_container_id)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_devices_user ON plant_devices(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_devices_key_hash ON plant_devices(api_key_hash)`,
        `CREATE INDEX IF NOT EXISTS idx_plant_devices_status ON plant_devices(status)`,
        `CREATE TABLE IF NOT EXISTS ingestion_jobs (
            id SERIAL PRIMARY KEY,
            device_id VARCHAR(100) NOT NULL REFERENCES plant_devices(device_id) ON DELETE CASCADE,
            plant_container_id INTEGER NOT NULL REFERENCES registered_plants(id) ON DELETE CASCADE,
            scheduled_date DATE NOT NULL,
            scheduled_time VARCHAR(10) NOT NULL DEFAULT '09:00',
            status VARCHAR(30) DEFAULT 'PENDING',
            attempts INT DEFAULT 0,
            max_attempts INT DEFAULT 3,
            last_attempt_at TIMESTAMP WITH TIME ZONE,
            error_message TEXT,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            UNIQUE(device_id, scheduled_date)
        )`,
        `CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_status_date ON ingestion_jobs(status, scheduled_date)`,
        `CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_plant ON ingestion_jobs(plant_container_id)`,
        `ALTER TABLE registered_plants ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()`,
        `ALTER TABLE plant_devices ALTER COLUMN api_key_prefix TYPE VARCHAR(64)`,
        `ALTER TYPE tx_type ADD VALUE IF NOT EXISTS 'PURCHASE'`,
        `ALTER TYPE tx_type ADD VALUE IF NOT EXISTS 'WITHDRAWAL'`,
        `ALTER TYPE tx_type ADD VALUE IF NOT EXISTS 'CREDIT_PURCHASE'`,
        `ALTER TYPE tx_type ADD VALUE IF NOT EXISTS 'CREDIT_SALE'`,
        `ALTER TYPE tx_type ADD VALUE IF NOT EXISTS 'REFUND'`,
        `CREATE TABLE IF NOT EXISTS orders (
            id SERIAL PRIMARY KEY,
            order_number VARCHAR(100) UNIQUE NOT NULL,
            buyer_id INTEGER NOT NULL REFERENCES users(id),
            seller_id INTEGER NOT NULL REFERENCES users(id),
            credit_id INTEGER NOT NULL REFERENCES carbon_credits(id),
            quantity INTEGER DEFAULT 1,
            unit_price DECIMAL(12, 2) NOT NULL,
            total_amount DECIMAL(12, 2) NOT NULL,
            currency VARCHAR(10) DEFAULT 'INR',
            status VARCHAR(50) DEFAULT 'PENDING',
            payment_method VARCHAR(50) DEFAULT 'SIMULATED_GATEWAY',
            payment_id VARCHAR(100),
            failure_reason TEXT,
            idempotency_key VARCHAR(100) UNIQUE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id)`,
        `CREATE INDEX IF NOT EXISTS idx_orders_credit ON orders(credit_id)`,
        `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`,
        `CREATE TABLE IF NOT EXISTS withdrawals (
            id SERIAL PRIMARY KEY,
            withdrawal_number VARCHAR(100) UNIQUE NOT NULL,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            amount DECIMAL(12, 2) NOT NULL,
            currency VARCHAR(10) DEFAULT 'INR',
            payout_method VARCHAR(50) DEFAULT 'SIMULATED_BANK_TRANSFER',
            destination_account VARCHAR(100) NOT NULL,
            status VARCHAR(50) DEFAULT 'PENDING',
            payout_reference VARCHAR(100),
            failure_reason TEXT,
            idempotency_key VARCHAR(100) UNIQUE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status)`,
        `ALTER TABLE transactions ADD COLUMN IF NOT EXISTS order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL`,
        `ALTER TABLE transactions ADD COLUMN IF NOT EXISTS withdrawal_id INTEGER REFERENCES withdrawals(id) ON DELETE SET NULL`,
        `ALTER TABLE transactions ADD COLUMN IF NOT EXISTS description TEXT`,
        `ALTER TABLE transactions ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'COMPLETED'`,
        // Fix wallets.carbon_points overflow: industry pollution debt (millions of kg) exceeded NUMERIC(10,4)
        `ALTER TABLE wallets ALTER COLUMN carbon_points TYPE NUMERIC(18,4)`
    ];

    console.log('[Migration] Running database migrations...');
    let success = 0;
    for (const sql of migrations) {
        try {
            await pool.query(sql);
            success++;
        } catch (err: any) {
            // Ignore "already exists" or similar benign errors
            if (!err.message.includes('already exists')) {
                console.log(`[Migration] Warning: ${err.message}`);
            }
        }
    }
    console.log(`[Migration] Completed ${success}/${migrations.length} migrations successfully`);
}

// Start server
app.listen(PORT, async () => {
    console.log(`Backend running on port ${PORT}`);
    try {
        const pgResult = await pool.query('SELECT NOW()');
        console.log('PostgreSQL connected:', pgResult.rows[0].now);
    } catch (err: any) {
        console.log('PostgreSQL connection pending:', err.message);
    }

    // Run migrations BEFORE anything else
    await runMigrations();
    await initMinio();

    // Start cleanup interval (every 30 minutes)
    setInterval(cleanupExpiredCredits, 30 * 60 * 1000);
    setTimeout(cleanupExpiredCredits, 10000);
    console.log('[Cleanup] 24-hour credit expiry scheduler started (runs every 30 min)');

    // Start automated daily ingestion worker (runs every 10 minutes)
    const runSchedulerTick = async () => {
        try {
            await SchedulerService.generateDailyJobs();
            await SchedulerService.processPendingJobs(10);
        } catch (err: any) {
            console.log('[Scheduler] Background tick warning:', err.message);
        }
    };
    setInterval(runSchedulerTick, 10 * 60 * 1000);
    setTimeout(runSchedulerTick, 5000);
    console.log('[Scheduler] Automated daily ingestion worker initialized (runs every 10 min)');
});

export default app;
