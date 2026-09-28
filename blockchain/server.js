const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());

// In-memory ledger (simulates Hyperledger Fabric)
const ledger = {};

function generateTxId() {
    return crypto.randomBytes(32).toString('hex');
}

// POST /api/credits — Create carbon credit on blockchain
app.post('/api/credits', (req, res) => {
    const { creator_id, species, carbon_value, carbon_points, asset_id } = req.body;
    const finalAssetId = asset_id || `CREDIT-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    
    if (ledger[finalAssetId]) {
        // Idempotent response
        console.log(`[BLOCKCHAIN] Credit already exists: ${finalAssetId}`);
        return res.json({ transaction_id: ledger[finalAssetId].history[0].tx_id, asset_id: finalAssetId, status: 'already_committed' });
    }

    const txId = generateTxId();
    ledger[finalAssetId] = {
        asset_id: finalAssetId,
        creator_id,
        owner_id: creator_id,
        species,
        carbon_value,
        carbon_points,
        status: 'ACTIVE',
        created_at: new Date().toISOString(),
        history: [
            { tx_id: txId, action: 'CREATE', by: creator_id, timestamp: new Date().toISOString() }
        ]
    };

    console.log(`[BLOCKCHAIN] Credit created: ${finalAssetId}, tx: ${txId}`);
    res.json({ transaction_id: txId, asset_id: finalAssetId, status: 'committed' });
});

// POST /api/transfer — Transfer credit ownership
app.post('/api/transfer', (req, res) => {
    const { asset_id, from_owner, to_owner, idempotency_key } = req.body;
    
    if (!ledger[asset_id]) {
        // create it if missing for demo purposes, though in reality it should exist
        const txId = generateTxId();
        ledger[asset_id] = {
            asset_id, owner_id: to_owner, status: 'ACTIVE', created_at: new Date().toISOString(),
            history: [{ tx_id: txId, action: 'TRANSFER', from: from_owner, to: to_owner, idempotency_key, timestamp: new Date().toISOString() }]
        };
        console.log(`[BLOCKCHAIN] Forced creation on transfer: ${asset_id}`);
        return res.json({ transaction_id: txId, asset_id, new_owner: to_owner, status: 'committed' });
    }

    // Check for idempotency
    if (idempotency_key) {
        const existingTx = ledger[asset_id].history.find(h => h.idempotency_key === idempotency_key);
        if (existingTx) {
            console.log(`[BLOCKCHAIN] Transfer already processed (idempotent): ${asset_id} to ${to_owner}`);
            return res.json({ transaction_id: existingTx.tx_id, asset_id, new_owner: ledger[asset_id].owner_id, status: 'already_committed' });
        }
    }

    const txId = generateTxId();
    ledger[asset_id].owner_id = to_owner;
    ledger[asset_id].history.push({
        tx_id: txId, action: 'TRANSFER', from: from_owner, to: to_owner, idempotency_key,
        timestamp: new Date().toISOString()
    });
    console.log(`[BLOCKCHAIN] Transfer: ${asset_id} from ${from_owner} to ${to_owner}`);
    res.json({ transaction_id: txId, asset_id, new_owner: to_owner, status: 'committed' });
});

// GET /api/credits/:assetId — Query credit
app.get('/api/credits/:assetId', (req, res) => {
    const asset = ledger[req.params.assetId];
    if (!asset) return res.status(404).json({ error: 'Asset not found' });
    res.json(asset);
});

// GET /api/ledger — List all assets
app.get('/api/ledger', (_req, res) => {
    res.json({ assets: Object.values(ledger), total: Object.keys(ledger).length });
});

// Health check
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'greencoins-blockchain', ledger_size: Object.keys(ledger).length });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Blockchain service running on port ${PORT}`));
