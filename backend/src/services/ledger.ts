import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../index';

const bcUrl = process.env.BLOCKCHAIN_SERVICE_URL || 'http://localhost:4000';

export class LedgerService {
    /**
     * Idempotently create a credit on the blockchain.
     * Uses claimId to generate a deterministic asset ID.
     */
    static async createCredit(
        claimId: number,
        creatorId: number,
        species: string,
        carbonValue: number,
        carbonPoints: number
    ): Promise<{ blockchainTxId: string; blockchainAssetId: string; synced: boolean }> {
        const deterministicAssetId = `ASSET-CLAIM-${claimId}`;
        
        try {
            const bcResponse = await axios.post(`${bcUrl}/api/credits`, {
                creator_id: creatorId,
                species: species,
                carbon_value: carbonValue,
                carbon_points: carbonPoints,
                asset_id: deterministicAssetId
            }, { timeout: 10000 });

            return {
                blockchainTxId: bcResponse.data.transaction_id,
                blockchainAssetId: bcResponse.data.asset_id,
                synced: true
            };
        } catch (err: any) {
            console.error('Blockchain service warning (create):', err.message);
            // We return the deterministic ID, but synced = false so we can retry later
            return {
                blockchainTxId: `local-${uuidv4()}`, // Temporary local ID
                blockchainAssetId: deterministicAssetId,
                synced: false
            };
        }
    }

    /**
     * Idempotently transfer a credit on the blockchain.
     * Uses orderId or transactionId as idempotency key.
     */
    static async transferCredit(
        blockchainAssetId: string,
        fromOwner: number,
        toOwner: number,
        idempotencyKey: string
    ): Promise<{ blockchainTxId: string; synced: boolean }> {
        try {
            const bcRes = await axios.post(`${bcUrl}/api/transfer`, {
                asset_id: blockchainAssetId,
                from_owner: fromOwner,
                to_owner: toOwner,
                idempotency_key: idempotencyKey
            }, { timeout: 10000 });
            
            return {
                blockchainTxId: bcRes.data.transaction_id,
                synced: true
            };
        } catch (err: any) {
            console.error('Simulated blockchain transfer failed or unavailable:', err.message);
            return {
                blockchainTxId: `local-tx-${uuidv4()}`,
                synced: false
            };
        }
    }

    /**
     * Reconciliation mechanism to find DB credits that failed to sync (have 'local-' tx id)
     * and push them to the blockchain ledger.
     */
    static async reconcile(): Promise<{ synced_credits: number; errors: number }> {
        let syncedCount = 0;
        let errorCount = 0;
        const client = await pool.connect();
        try {
            // Find creations that are not synced
            const unsyncedCredits = await client.query(
                `SELECT id, creator_id, plant_species, carbon_value, carbon_points, claim_id, blockchain_asset_id 
                 FROM carbon_credits 
                 WHERE blockchain_tx_id LIKE 'local-%' AND claim_id IS NOT NULL`
            );

            for (const row of unsyncedCredits.rows) {
                try {
                    const res = await this.createCredit(
                        row.claim_id,
                        row.creator_id,
                        row.plant_species,
                        parseFloat(row.carbon_value),
                        parseInt(row.carbon_points)
                    );
                    
                    if (res.synced) {
                        // Update credit and initial creation transaction
                        await client.query('BEGIN');
                        await client.query(
                            `UPDATE carbon_credits SET blockchain_tx_id = $1 WHERE id = $2`,
                            [res.blockchainTxId, row.id]
                        );
                        await client.query(
                            `UPDATE transactions SET blockchain_tx_id = $1 WHERE credit_id = $2 AND tx_type = 'CREATION'`,
                            [res.blockchainTxId, row.id]
                        );
                        await client.query('COMMIT');
                        syncedCount++;
                    } else {
                        errorCount++;
                    }
                } catch (err) {
                    errorCount++;
                }
            }

            // Note: Transfer reconciliation could also be added here if we track unsynced transfers.
            // Currently transfers just keep the old asset id and use a local tx id.
            // For a full system, we might add a `blockchain_sync_status` column to transactions table.

        } finally {
            client.release();
        }
        
        return { synced_credits: syncedCount, errors: errorCount };
    }
}
