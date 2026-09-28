import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';
import { pool } from '../index';
import { PaymentService, PaymentIntentResult, PaymentVerificationResult } from './payment';
import { LedgerService } from './ledger';

export interface CreateOrderParams {
    buyerId: number;
    creditId: number;
    idempotencyKey?: string;
}

export interface OrderResult {
    order: {
        id: number;
        order_number: string;
        buyer_id: number;
        seller_id: number;
        credit_id: number;
        quantity: number;
        unit_price: number;
        total_amount: number;
        currency: string;
        status: string;
        created_at: string;
    };
    credit: {
        id: number;
        plant_species: string;
        carbon_value: number;
        carbon_points: number;
        price: number;
        creator_name: string;
    };
    paymentIntent: PaymentIntentResult;
}

export interface ProcessPaymentRequest {
    orderId: number;
    buyerId: number;
    paymentSessionId: string;
    action: 'SUCCESS' | 'FAILURE' | 'CANCEL';
    failureReason?: string;
}

export class MarketplaceService {
    /**
     * Browse available active credits on the marketplace.
     */
    static async getAvailableCredits() {
        const result = await pool.query(
            `SELECT cc.*, u.name as creator_name, u.email as creator_email,
                    p.original_image_url as verified_plant_image
             FROM carbon_credits cc
             JOIN users u ON cc.creator_id = u.id
             LEFT JOIN registered_plants p ON cc.plant_container_id = p.id
             WHERE cc.status = 'LISTED' 
               AND cc.owner_id = cc.creator_id 
               AND cc.expires_at > NOW()
             ORDER BY cc.created_at DESC`
        );
        return result.rows;
    }

    /**
     * Create an order for a listed carbon credit.
     * Enforces that the price is locked from database (not from client payload).
     */
    static async createOrder(params: CreateOrderParams): Promise<OrderResult> {
        const { buyerId, creditId, idempotencyKey } = params;

        // 1. Idempotency Check: if identical order request already submitted, return existing
        if (idempotencyKey) {
            const existingOrder = await pool.query(
                `SELECT o.*, cc.plant_species, cc.carbon_value, cc.carbon_points, cc.price, u.name as creator_name
                 FROM orders o
                 JOIN carbon_credits cc ON o.credit_id = cc.id
                 JOIN users u ON cc.creator_id = u.id
                 WHERE o.idempotency_key = $1 AND o.buyer_id = $2`,
                [idempotencyKey, buyerId]
            );
            if (existingOrder.rows.length > 0) {
                const o = existingOrder.rows[0];
                const paymentIntent = await PaymentService.createPaymentIntent({
                    orderId: o.id,
                    orderNumber: o.order_number,
                    amount: parseFloat(o.total_amount),
                    currency: o.currency,
                    buyerId,
                    description: `Carbon Credit #${o.credit_id} (${o.plant_species})`,
                });
                return {
                    order: o,
                    credit: {
                        id: o.credit_id,
                        plant_species: o.plant_species,
                        carbon_value: parseFloat(o.carbon_value),
                        carbon_points: parseInt(o.carbon_points),
                        price: parseFloat(o.price),
                        creator_name: o.creator_name,
                    },
                    paymentIntent,
                };
            }
        }

        // 2. Fetch and validate credit availability with exclusive row lock
        const client = await pool.connect();
        let credit: any;
        let order: any;
        let unitPrice: number;
        let totalAmount: number;
        try {
            await client.query('BEGIN');
            const creditRes = await client.query(
                `SELECT cc.*, u.name as creator_name, u.email as creator_email 
                 FROM carbon_credits cc
                 JOIN users u ON cc.creator_id = u.id
                 WHERE cc.id = $1 FOR UPDATE OF cc`,
                [creditId]
            );

            if (creditRes.rows.length === 0) {
                const err: any = new Error('Carbon credit not found');
                err.statusCode = 404;
                throw err;
            }

            credit = creditRes.rows[0];

            if (credit.status !== 'LISTED' || credit.owner_id !== credit.creator_id) {
                const err: any = new Error('Credit is not currently available for purchase (status: ' + credit.status + ')');
                err.statusCode = 409;
                throw err;
            }

            // Also check: reject if there's already a PENDING order for this credit from another buyer
            const pendingOrderCheck = await client.query(
                `SELECT id FROM orders WHERE credit_id = $1 AND status = 'PENDING'`,
                [creditId]
            );
            if (pendingOrderCheck.rows.length > 0) {
                const err: any = new Error('Credit is temporarily reserved — another order is being processed. Please try again shortly.');
                err.statusCode = 409;
                throw err;
            }

            if (new Date(credit.expires_at) <= new Date()) {
                const err: any = new Error('Credit listing has expired');
                err.statusCode = 410;
                throw err;
            }

            if (credit.creator_id === buyerId) {
                const err: any = new Error('You cannot purchase your own registered carbon credit');
                err.statusCode = 400;
                throw err;
            }

            // 3. Server-side authoritative price determination (ignore client-supplied price)
            unitPrice = parseFloat(credit.price);
            totalAmount = unitPrice;
            const orderNumber = `ORD-${Date.now()}-${uuidv4().substring(0, 8).toUpperCase()}`;

            // 4. Create order record
            const orderRes = await client.query(
                `INSERT INTO orders (
                    order_number, buyer_id, seller_id, credit_id, quantity,
                    unit_price, total_amount, currency, status, idempotency_key,
                    created_at, updated_at
                ) VALUES (
                    $1, $2, $3, $4, 1,
                    $5, $6, 'INR', 'PENDING', $7,
                    NOW(), NOW()
                ) RETURNING *`,
                [orderNumber, buyerId, credit.creator_id, creditId, unitPrice, totalAmount, idempotencyKey || null]
            );

            order = orderRes.rows[0];
            await client.query('COMMIT');
        } catch (err: any) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }

        // 5. Create Payment Intent session
        const paymentIntent = await PaymentService.createPaymentIntent({
            orderId: order.id,
            orderNumber: order.order_number,
            amount: totalAmount,
            currency: 'INR',
            buyerId,
            description: `Purchase Carbon Credit #${credit.id} (${credit.plant_species})`,
            idempotencyKey,
        });

        // 6. Record in legacy payments table for backwards compatibility
        await pool.query(
            `INSERT INTO payments (
                user_id, razorpay_order_id, amount, currency, status, created_at, updated_at
            ) VALUES ($1, $2, $3, 'INR', 'PENDING', NOW(), NOW())`,
            [buyerId, order.order_number, totalAmount]
        );

        return {
            order,
            credit: {
                id: credit.id,
                plant_species: credit.plant_species,
                carbon_value: parseFloat(credit.carbon_value),
                carbon_points: parseInt(credit.carbon_points),
                price: unitPrice,
                creator_name: credit.creator_name,
            },
            paymentIntent,
        };
    }

    /**
     * Process simulated payment for an order and execute atomic ownership transfer.
     */
    static async processOrderPayment(params: ProcessPaymentRequest) {
        const { orderId, buyerId, paymentSessionId, action, failureReason } = params;

        // 1. Validate order existence and buyer ownership
        const orderCheck = await pool.query(
            'SELECT * FROM orders WHERE id = $1',
            [orderId]
        );

        if (orderCheck.rows.length === 0) {
            const err: any = new Error('Order not found');
            err.statusCode = 404;
            throw err;
        }

        const existingOrder = orderCheck.rows[0];

        if (existingOrder.buyer_id !== buyerId) {
            const err: any = new Error('Forbidden: You do not have permission to pay for this order');
            err.statusCode = 403;
            throw err;
        }

        // Validate state machine
        if (existingOrder.status === 'COMPLETED') {
            const err: any = new Error('Order has already been completed and settled. Double processing is prohibited.');
            err.statusCode = 409;
            throw err;
        }

        if (existingOrder.status === 'CANCELLED') {
            const err: any = new Error('Order has been cancelled and cannot be paid.');
            err.statusCode = 400;
            throw err;
        }

        if (existingOrder.status === 'FAILED' && action === 'SUCCESS') {
            const err: any = new Error('Order has failed previously. Please initiate a new order.');
            err.statusCode = 400;
            throw err;
        }

        // 2. Delegate to payment service
        const paymentResult = await PaymentService.verifyAndProcessPayment({
            paymentSessionId,
            orderNumber: existingOrder.order_number,
            action,
            failureReason,
        });

        // 3. Handle CANCEL action
        if (action === 'CANCEL') {
            await pool.query(
                `UPDATE orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`,
                [orderId]
            );
            await pool.query(
                `UPDATE payments SET status = 'FAILED', updated_at = NOW() WHERE razorpay_order_id = $1`,
                [existingOrder.order_number]
            );
            return {
                success: false,
                status: 'CANCELLED',
                order_number: existingOrder.order_number,
                message: 'Simulated payment cancelled by user. No funds or credits were transferred.',
                payment: paymentResult,
            };
        }

        // 4. Handle FAILURE action
        if (action === 'FAILURE' || !paymentResult.success) {
            const reason = paymentResult.failureReason || failureReason || 'Simulated card decline';
            await pool.query(
                `UPDATE orders SET status = 'FAILED', failure_reason = $1, updated_at = NOW() WHERE id = $2`,
                [reason, orderId]
            );
            await pool.query(
                `UPDATE payments SET status = 'FAILED', updated_at = NOW() WHERE razorpay_order_id = $1`,
                [existingOrder.order_number]
            );
            return {
                success: false,
                status: 'FAILED',
                order_number: existingOrder.order_number,
                failure_reason: reason,
                message: 'Simulated payment failed. No funds or credits were transferred.',
                payment: paymentResult,
            };
        }

        // 5. Handle SUCCESS action — PostgreSQL ATOMIC TRANSACTION
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // 5a. Lock Order row FOR UPDATE
            const lockedOrderRes = await client.query(
                'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
                [orderId]
            );
            const currentOrder = lockedOrderRes.rows[0];
            if (currentOrder.status === 'COMPLETED') {
                throw new Error('Order was already settled in a concurrent transaction');
            }

            // 5b. Lock Carbon Credit row FOR UPDATE (Double-Spend Protection)
            const lockedCreditRes = await client.query(
                'SELECT * FROM carbon_credits WHERE id = $1 FOR UPDATE',
                [currentOrder.credit_id]
            );

            if (lockedCreditRes.rows.length === 0) {
                throw new Error('Credit record missing during settlement');
            }

            const credit = lockedCreditRes.rows[0];

            // Verify availability under lock
            if (credit.status !== 'LISTED' || credit.owner_id !== credit.creator_id) {
                const err: any = new Error(
                    'Conflict: Carbon credit was just purchased by another buyer or is no longer listed'
                );
                err.statusCode = 409;
                throw err;
            }

            if (new Date(credit.expires_at) <= new Date()) {
                const err: any = new Error('Conflict: Carbon credit listing has expired');
                err.statusCode = 410;
                throw err;
            }

            const sellerId = credit.creator_id;
            const price = parseFloat(credit.price);
            const carbonPoints = parseInt(credit.carbon_points) || 0;
            const carbonValue = parseFloat(credit.carbon_value) || 0;

            // 5c. Communicate with simulated ledger / blockchain service
            const idempotencyKey = `ORDER-${orderId}`;
            const ledgerRes = await LedgerService.transferCredit(
                credit.blockchain_asset_id,
                sellerId,
                buyerId,
                idempotencyKey
            );
            const blockchainTxId = ledgerRes.blockchainTxId;

            // 5d. Update Credit Ownership
            await client.query(
                `UPDATE carbon_credits 
                 SET owner_id = $1, status = 'SOLD', blockchain_tx_id = $2, updated_at = NOW() 
                 WHERE id = $3`,
                [buyerId, blockchainTxId, credit.id]
            );

            // 5e. Update Order Status
            await client.query(
                `UPDATE orders 
                 SET status = 'COMPLETED', payment_id = $1, updated_at = NOW() 
                 WHERE id = $2`,
                [paymentResult.paymentId, orderId]
            );

            // 5f. Update Legacy Payments Table
            await client.query(
                `UPDATE payments 
                 SET status = 'COMPLETED', razorpay_payment_id = $1, updated_at = NOW() 
                 WHERE razorpay_order_id = $2`,
                [paymentResult.paymentId, currentOrder.order_number]
            );

            // 5g. Seller Internal Wallet Accounting — Credit proceeds from sale
            await client.query(
                `UPDATE wallets 
                 SET balance = balance + $1, updated_at = NOW() 
                 WHERE user_id = $2`,
                [price, sellerId]
            );

            // 5h. Buyer Internal Wallet Accounting — Credit carbon points to offset pollution
            await client.query(
                `UPDATE wallets 
                 SET carbon_points = carbon_points + $1, updated_at = NOW() 
                 WHERE user_id = $2`,
                [carbonPoints, buyerId]
            );

            // 5i. Update Industry Offset Total
            await client.query(
                `UPDATE industries 
                 SET carbon_offset_total = carbon_offset_total + $1 
                 WHERE user_id = $2`,
                [carbonValue, buyerId]
            );

            // 5j. Record Transaction in Ledger
            const txRes = await client.query(
                `INSERT INTO transactions (
                    credit_id, from_user_id, to_user_id, tx_type, amount,
                    blockchain_tx_id, order_id, description, status, created_at
                ) VALUES (
                    $1, $2, $3, 'TRANSFER', $4,
                    $5, $6, $7, 'COMPLETED', NOW()
                ) RETURNING id`,
                [
                    credit.id,
                    sellerId,
                    buyerId,
                    price,
                    blockchainTxId,
                    orderId,
                    `Marketplace purchase of ${credit.plant_species} carbon credit (Order #${currentOrder.order_number})`,
                ]
            );

            await client.query('COMMIT');

            console.log(
                `[MarketplaceService] Successfully settled Order ${currentOrder.order_number} atomically: Buyer=${buyerId}, Seller=${sellerId}, Price=₹${price}`
            );

            return {
                success: true,
                status: 'COMPLETED',
                order_id: orderId,
                order_number: currentOrder.order_number,
                transaction_id: txRes.rows[0].id,
                blockchain_tx_id: blockchainTxId,
                payment: paymentResult,
                purchased_credit: {
                    id: credit.id,
                    plant_species: credit.plant_species,
                    carbon_value: carbonValue,
                    carbon_points: carbonPoints,
                    price,
                    new_owner_id: buyerId,
                },
                demoNotice: 'DEMO PAYMENT — NO REAL MONEY TRANSFERRED',
            };
        } catch (err: any) {
            await client.query('ROLLBACK');
            console.error('[MarketplaceService] Atomic transaction failed, rolled back cleanly:', err.message);
            throw err;
        } finally {
            client.release();
        }
    }

    /**
     * Get order details by ID with access control.
     */
    static async getOrder(orderId: number, userId: number, userRole: string) {
        const res = await pool.query(
            `SELECT o.*, cc.plant_species, cc.carbon_value, cc.carbon_points,
                    u_buyer.name as buyer_name, u_seller.name as seller_name
             FROM orders o
             JOIN carbon_credits cc ON o.credit_id = cc.id
             JOIN users u_buyer ON o.buyer_id = u_buyer.id
             JOIN users u_seller ON o.seller_id = u_seller.id
             WHERE o.id = $1`,
            [orderId]
        );

        if (res.rows.length === 0) {
            const err: any = new Error('Order not found');
            err.statusCode = 404;
            throw err;
        }

        const order = res.rows[0];
        if (order.buyer_id !== userId && order.seller_id !== userId && userRole !== 'ADMIN' && userRole !== 'GOVERNMENT') {
            const err: any = new Error('Forbidden: You do not have access to this order');
            err.statusCode = 403;
            throw err;
        }

        return order;
    }
}
