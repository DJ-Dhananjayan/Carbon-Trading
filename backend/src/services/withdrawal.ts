import { v4 as uuidv4 } from 'uuid';
import { pool } from '../index';

export interface RequestWithdrawalParams {
    userId: number;
    amount: number;
    destinationAccount: string;
    payoutMethod?: string;
    simulateFailure?: boolean;
    idempotencyKey?: string;
}

export class WithdrawalService {
    /**
     * Submit simulated withdrawal request.
     * Enforces atomic balance deduction, minimum validation, and double-spend/replay protection.
     */
    static async requestWithdrawal(params: RequestWithdrawalParams) {
        const { userId, amount, destinationAccount, payoutMethod, simulateFailure, idempotencyKey } = params;

        // 1. Amount validation
        if (typeof amount !== 'number' || isNaN(amount) || amount <= 0) {
            const err: any = new Error('Invalid withdrawal amount. Must be a positive numeric value greater than zero.');
            err.statusCode = 400;
            throw err;
        }

        if (amount > 1000000) {
            const err: any = new Error('Withdrawal amount exceeds single transaction limit of ₹1,000,000');
            err.statusCode = 400;
            throw err;
        }

        // 2. Destination account validation
        const cleanAccount = (destinationAccount || '').trim();
        if (!cleanAccount || cleanAccount.length < 3) {
            const err: any = new Error('Valid destination bank account or UPI ID is required');
            err.statusCode = 400;
            throw err;
        }

        // 3. Idempotency Check
        if (idempotencyKey) {
            const existingRes = await pool.query(
                'SELECT * FROM withdrawals WHERE idempotency_key = $1 AND user_id = $2',
                [idempotencyKey, userId]
            );
            if (existingRes.rows.length > 0) {
                const existing = existingRes.rows[0];
                const walletRow = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
                return {
                    id: existing.id,
                    withdrawal_number: existing.withdrawal_number,
                    amount: parseFloat(existing.amount),
                    status: existing.status,
                    payout_reference: existing.payout_reference,
                    destination_account: existing.destination_account,
                    created_at: existing.created_at,
                    demo_mode: true,
                    demoNotice: 'DEMO WITHDRAWAL — NO REAL MONEY WAS DISBURSED',
                    note: 'DEMO WITHDRAWAL — NO REAL MONEY WAS DISBURSED',
                    isIdempotentReplay: true,
                    new_balance: parseFloat(walletRow.rows[0]?.balance || 0),
                };
            }
        }

        // 4. PostgreSQL Atomic Transaction
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Lock user's wallet FOR UPDATE
            const walletRes = await client.query(
                'SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE',
                [userId]
            );

            if (walletRes.rows.length === 0) {
                const err: any = new Error('User wallet not found');
                err.statusCode = 404;
                throw err;
            }

            const currentBalance = parseFloat(walletRes.rows[0].balance);
            if (currentBalance < amount) {
                const err: any = new Error(
                    `Insufficient withdrawable balance. Available: ₹${currentBalance.toFixed(2)}, Requested: ₹${amount.toFixed(2)}`
                );
                err.statusCode = 400;
                throw err;
            }

            const withdrawalNumber = `WTH-${Date.now()}-${uuidv4().substring(0, 8).toUpperCase()}`;

            // Handle Simulated Failure
            if (simulateFailure) {
                // Record FAILED withdrawal without touching wallet balance
                const failRes = await client.query(
                    `INSERT INTO withdrawals (
                        withdrawal_number, user_id, amount, currency, payout_method,
                        destination_account, status, failure_reason, idempotency_key,
                        created_at, updated_at
                    ) VALUES (
                        $1, $2, $3, 'INR', $4,
                        $5, 'FAILED', 'Simulated beneficiary bank account validation failed (Demo Mode)', $6,
                        NOW(), NOW()
                    ) RETURNING *`,
                    [
                        withdrawalNumber,
                        userId,
                        amount,
                        payoutMethod || 'SIMULATED_BANK_TRANSFER',
                        cleanAccount,
                        idempotencyKey || null,
                    ]
                );

                await client.query('COMMIT');

                return {
                    id: failRes.rows[0].id,
                    withdrawal_number: withdrawalNumber,
                    amount,
                    status: 'FAILED',
                    failure_reason: 'Simulated beneficiary bank account validation failed (Demo Mode)',
                    demoNotice: 'DEMO WITHDRAWAL — NO REAL MONEY WAS DISBURSED',
                };
            }

            // Deduct balance from wallet
            await client.query(
                'UPDATE wallets SET balance = balance - $1, updated_at = NOW() WHERE user_id = $2',
                [amount, userId]
            );

            const payoutRef = `sim_payout_${uuidv4().replace(/-/g, '').substring(0, 16)}`;

            // Create COMPLETED withdrawal record
            const wthRes = await client.query(
                `INSERT INTO withdrawals (
                    withdrawal_number, user_id, amount, currency, payout_method,
                    destination_account, status, payout_reference, idempotency_key,
                    created_at, updated_at
                ) VALUES (
                    $1, $2, $3, 'INR', $4,
                    $5, 'COMPLETED', $6, $7,
                    NOW(), NOW()
                ) RETURNING *`,
                [
                    withdrawalNumber,
                    userId,
                    amount,
                    payoutMethod || 'SIMULATED_BANK_TRANSFER',
                    cleanAccount,
                    payoutRef,
                    idempotencyKey || null,
                ]
            );

            const withdrawal = wthRes.rows[0];

            // Record PAYOUT in transactions ledger
            const txRes = await client.query(
                `INSERT INTO transactions (
                    from_user_id, tx_type, amount, withdrawal_id,
                    description, status, created_at
                ) VALUES (
                    $1, 'PAYOUT', $2, $3,
                    $4, 'COMPLETED', NOW()
                ) RETURNING id`,
                [
                    userId,
                    amount,
                    withdrawal.id,
                    `Simulated withdrawal to ${cleanAccount} (#${withdrawalNumber})`,
                ]
            );

            await client.query('COMMIT');

            console.log(
                `[WithdrawalService] Completed demo withdrawal ${withdrawalNumber} for User ${userId}: ₹${amount}`
            );

            return {
                id: withdrawal.id,
                withdrawal_number: withdrawalNumber,
                amount,
                status: 'COMPLETED',
                payout_reference: payoutRef,
                destination_account: cleanAccount,
                transaction_id: txRes.rows[0].id,
                created_at: withdrawal.created_at,
                demo_mode: true,
                demoNotice: 'DEMO WITHDRAWAL — NO REAL MONEY WAS DISBURSED',
                note: 'DEMO WITHDRAWAL — NO REAL MONEY WAS DISBURSED',
                new_balance: parseFloat((currentBalance - amount).toFixed(2)),
            };
        } catch (err: any) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    }

    /**
     * List user withdrawals.
     */
    static async getUserWithdrawals(userId: number) {
        const res = await pool.query(
            `SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC`,
            [userId]
        );
        return res.rows;
    }

    /**
     * Get single withdrawal with authorization check.
     */
    static async getWithdrawal(withdrawalId: number, userId: number, userRole: string) {
        const res = await pool.query(
            `SELECT * FROM withdrawals WHERE id = $1`,
            [withdrawalId]
        );

        if (res.rows.length === 0) {
            const err: any = new Error('Withdrawal not found');
            err.statusCode = 404;
            throw err;
        }

        const w = res.rows[0];
        if (w.user_id !== userId && userRole !== 'ADMIN' && userRole !== 'GOVERNMENT') {
            const err: any = new Error('Forbidden: You do not have access to this withdrawal record');
            err.statusCode = 403;
            throw err;
        }

        return w;
    }
}
