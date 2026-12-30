-- GREEN COINS Database Schema

CREATE TYPE user_role AS ENUM ('USER', 'INDUSTRY', 'GOVERNMENT');
CREATE TYPE credit_status AS ENUM ('PENDING', 'VERIFIED', 'LISTED', 'SOLD', 'REJECTED', 'EXPIRED');
CREATE TYPE tx_type AS ENUM ('CREATION', 'TRANSFER', 'PAYOUT');
CREATE TYPE payment_status AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'REFUNDED');
CREATE TYPE verification_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- Users table
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    role user_role NOT NULL DEFAULT 'USER',
    company_name VARCHAR(255),
    company_registration VARCHAR(255),
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Wallets table
CREATE TABLE wallets (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    balance DECIMAL(12,2) DEFAULT 0.00,
    carbon_points NUMERIC(18,4) DEFAULT 0,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(user_id)
);

-- Industries table
CREATE TABLE industries (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    company_name VARCHAR(255) NOT NULL,
    registration_number VARCHAR(255),
    sector VARCHAR(255),
    carbon_offset_total DECIMAL(12,2) DEFAULT 0.00,
    total_pollution_tons DECIMAL(12,2) DEFAULT 0.00,
    pollution_csv_uploaded BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(user_id)
);

-- Industry pollution data table
CREATE TABLE industry_pollution_data (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    year INTEGER NOT NULL,
    pollutant_gas VARCHAR(50) NOT NULL,
    pollutant_tons DECIMAL(12,2) NOT NULL,
    manufactured_product VARCHAR(255),
    absorbable VARCHAR(10) DEFAULT 'No',
    created_at TIMESTAMP DEFAULT NOW()
);

-- Carbon credits table
CREATE TABLE carbon_credits (
    id SERIAL PRIMARY KEY,
    creator_id INTEGER REFERENCES users(id),
    owner_id INTEGER REFERENCES users(id),
    plant_species VARCHAR(255),
    plant_image_url VARCHAR(500),
    plant_name VARCHAR(255),
    plant_age_years DECIMAL(5,1) DEFAULT 0,
    plant_health INTEGER DEFAULT 0,
    carbon_per_day_kg DECIMAL(10,4) DEFAULT 0,
    carbon_value DECIMAL(10,2) NOT NULL DEFAULT 0,
    carbon_points DECIMAL(10,4) DEFAULT 0,
    price DECIMAL(10,2) DEFAULT 0,
    status credit_status DEFAULT 'PENDING',
    blockchain_tx_id VARCHAR(255),
    blockchain_asset_id VARCHAR(255),
    ml_prediction JSONB,
    expires_at TIMESTAMP DEFAULT (NOW() + INTERVAL '24 hours'),
    plant_container_id INTEGER,
    claim_id INTEGER,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Orders table (Marketplace - Stage 8)
CREATE TABLE IF NOT EXISTS orders (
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
);

-- Withdrawals table (Simulated Payouts - Stage 8)
CREATE TABLE IF NOT EXISTS withdrawals (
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
);

-- Transactions table
CREATE TABLE transactions (
    id SERIAL PRIMARY KEY,
    credit_id INTEGER REFERENCES carbon_credits(id),
    from_user_id INTEGER REFERENCES users(id),
    to_user_id INTEGER REFERENCES users(id),
    tx_type tx_type NOT NULL,
    amount DECIMAL(10,2),
    blockchain_tx_id VARCHAR(255),
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    withdrawal_id INTEGER REFERENCES withdrawals(id) ON DELETE SET NULL,
    description TEXT,
    status VARCHAR(50) DEFAULT 'COMPLETED',
    created_at TIMESTAMP DEFAULT NOW()
);

-- Payments table
CREATE TABLE payments (
    id SERIAL PRIMARY KEY,
    transaction_id INTEGER REFERENCES transactions(id),
    user_id INTEGER REFERENCES users(id),
    razorpay_order_id VARCHAR(255),
    razorpay_payment_id VARCHAR(255),
    razorpay_signature VARCHAR(255),
    amount DECIMAL(10,2) NOT NULL,
    currency VARCHAR(10) DEFAULT 'INR',
    status payment_status DEFAULT 'PENDING',
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Verification requests table
CREATE TABLE verification_requests (
    id SERIAL PRIMARY KEY,
    credit_id INTEGER REFERENCES carbon_credits(id),
    requested_by INTEGER REFERENCES users(id),
    reviewed_by INTEGER REFERENCES users(id),
    status verification_status DEFAULT 'PENDING',
    video_url VARCHAR(500),
    notes TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Registered Plants table
CREATE TABLE registered_plants (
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
    status VARCHAR(50) DEFAULT 'ACTIVE',
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Plant Claims table
CREATE TABLE plant_claims (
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
);

ALTER TABLE carbon_credits ADD CONSTRAINT fk_cc_reg_plant FOREIGN KEY (plant_container_id) REFERENCES registered_plants(id) ON DELETE SET NULL;
ALTER TABLE carbon_credits ADD CONSTRAINT fk_cc_claim FOREIGN KEY (claim_id) REFERENCES plant_claims(id) ON DELETE SET NULL;

-- Plant Observations table (Daily Monitoring - Stage 5)
CREATE TABLE plant_observations (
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
    daily_co2e_sequestration_kg DECIMAL(10,4) DEFAULT 0,
    ml_confidence DECIMAL(5,4) DEFAULT 0,
    model_version VARCHAR(50) DEFAULT 'v6.0.0-scientific-hardened',
    calculation_version VARCHAR(50) DEFAULT 'v6.0.0-scientific-fao-ipcc',
    estimation_method VARCHAR(100) DEFAULT 'allometric_growth_stage_and_health_model',
    processing_status VARCHAR(50) DEFAULT 'COMPLETED',
    raw_ml_response JSONB,
    calculation_metadata JSONB,
    ingestion_source VARCHAR(30) DEFAULT 'MANUAL',
    device_id VARCHAR(100),
    failure_reason TEXT,
    retry_count INT DEFAULT 0,
    quality_metrics JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(plant_container_id, observation_date)
);

-- Plant Devices table (Automated Ingestion - Stage 7)
CREATE TABLE IF NOT EXISTS plant_devices (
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
);

-- Ingestion Jobs table (Daily Scheduling & Multi-Container Idempotency - Stage 7)
CREATE TABLE IF NOT EXISTS ingestion_jobs (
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
);

-- Create indexes
CREATE INDEX idx_credits_creator ON carbon_credits(creator_id);
CREATE INDEX idx_credits_owner ON carbon_credits(owner_id);
CREATE INDEX idx_credits_status ON carbon_credits(status);
CREATE INDEX idx_credits_expires ON carbon_credits(expires_at);
CREATE INDEX idx_transactions_credit ON transactions(credit_id);
CREATE INDEX idx_payments_user ON payments(user_id);
CREATE INDEX idx_pollution_user ON industry_pollution_data(user_id);
CREATE INDEX idx_reg_plants_user ON registered_plants(user_id);
CREATE INDEX idx_reg_plants_fingerprint ON registered_plants(image_fingerprint);
CREATE INDEX idx_plant_claims_container ON plant_claims(plant_container_id);
CREATE INDEX idx_plant_claims_user ON plant_claims(user_id);
CREATE INDEX idx_plant_claims_credit ON plant_claims(credit_id);
CREATE INDEX idx_credits_container ON carbon_credits(plant_container_id);
CREATE INDEX idx_credits_claim ON carbon_credits(claim_id);
CREATE INDEX idx_plant_obs_container_date ON plant_observations(plant_container_id, observation_date);
CREATE INDEX idx_plant_obs_user ON plant_observations(user_id);
CREATE INDEX idx_plant_devices_plant ON plant_devices(plant_container_id);
CREATE INDEX idx_plant_devices_user ON plant_devices(user_id);
CREATE INDEX idx_plant_devices_key_hash ON plant_devices(api_key_hash);
CREATE INDEX idx_ingestion_jobs_status_date ON ingestion_jobs(status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_credit ON orders(credit_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status);

-- Seed government user (password: admin123)
INSERT INTO users (email, password_hash, name, role) VALUES
('admin@greencoins.gov', '$2b$10$frd6yOWXo19rpRj/CG4EceyEe5qFVjijotnBOLwkQDvmIteI1glXy', 'Government Admin', 'GOVERNMENT');

INSERT INTO wallets (user_id, balance, carbon_points) VALUES (1, 0, 0);
