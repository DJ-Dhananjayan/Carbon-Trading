import { Router, Response } from 'express';
import { pool } from '../index';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { MarketplaceService } from '../services/marketplace';

const router = Router();

// GET /api/industry/dashboard
router.get('/dashboard', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const purchased = await pool.query(
            'SELECT COUNT(*) as total FROM carbon_credits WHERE owner_id = $1 AND creator_id != $1',
            [userId]
        );
        const industry = await pool.query('SELECT * FROM industries WHERE user_id = $1', [userId]);
        const wallet = await pool.query('SELECT * FROM wallets WHERE user_id = $1', [userId]);
        const recentPurchases = await pool.query(
            `SELECT cc.*, u.name as creator_name FROM carbon_credits cc 
       JOIN users u ON cc.creator_id = u.id
       WHERE cc.owner_id = $1 AND cc.creator_id != $1 
       ORDER BY cc.updated_at DESC LIMIT 5`,
            [userId]
        );

        // Pollution summary
        const pollutionSummary = await pool.query(
            `SELECT pollutant_gas, SUM(pollutant_tons) as total_tons, absorbable
             FROM industry_pollution_data WHERE user_id = $1
             GROUP BY pollutant_gas, absorbable`,
            [userId]
        );

        const carbonPoints = parseInt(wallet.rows[0]?.carbon_points) || 0;

        res.json({
            purchased_credits: parseInt(purchased.rows[0].total),
            industry: industry.rows[0] || {},
            wallet: wallet.rows[0] || { balance: 0, carbon_points: 0 },
            recent_purchases: recentPurchases.rows,
            carbon_offset: industry.rows[0]?.carbon_offset_total || 0,
            total_pollution_tons: industry.rows[0]?.total_pollution_tons || 0,
            pollution_summary: pollutionSummary.rows,
            carbon_points: carbonPoints,
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/industry/pollution-report
router.get('/pollution-report', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;

        const data = await pool.query(
            'SELECT * FROM industry_pollution_data WHERE user_id = $1 ORDER BY year ASC',
            [userId]
        );

        // Year-over-year summary
        const yearSummary = await pool.query(
            `SELECT year, SUM(pollutant_tons) as total_tons, COUNT(*) as pollutant_count
             FROM industry_pollution_data WHERE user_id = $1
             GROUP BY year ORDER BY year ASC`,
            [userId]
        );

        // By pollutant
        const pollutantSummary = await pool.query(
            `SELECT pollutant_gas, SUM(pollutant_tons) as total_tons, absorbable
             FROM industry_pollution_data WHERE user_id = $1
             GROUP BY pollutant_gas, absorbable`,
            [userId]
        );

        const industry = await pool.query('SELECT * FROM industries WHERE user_id = $1', [userId]);

        res.json({
            pollution_data: data.rows,
            year_summary: yearSummary.rows,
            pollutant_summary: pollutantSummary.rows,
            total_pollution_tons: industry.rows[0]?.total_pollution_tons || 0,
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/industry/carbon-data (for 3D factory scene)
router.get('/carbon-data', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const wallet = await pool.query('SELECT carbon_points FROM wallets WHERE user_id = $1', [userId]);
        const points = parseInt(wallet.rows[0]?.carbon_points) || 0;
        res.json({ carbon_points: points });
    } catch (err: any) {
        res.json({ carbon_points: -50 });
    }
});

// GET /api/industry/credits/available — Browse listed carbon credits
router.get('/credits/available', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const credits = await MarketplaceService.getAvailableCredits();
        res.json({ credits });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/industry/orders — Create a formal checkout order for a credit
router.post('/orders', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const buyerId = req.user!.id;
        const creditId = parseInt(req.body.credit_id);
        const idempotencyKey = req.body.idempotency_key;

        if (isNaN(creditId)) {
            return res.status(400).json({ error: 'Valid credit_id is required' });
        }

        const result = await MarketplaceService.createOrder({
            buyerId,
            creditId,
            idempotencyKey,
        });

        res.status(201).json(result);
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// GET /api/industry/orders/:id — View single order
router.get('/orders/:id', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const orderId = parseInt(req.params.id);
        if (isNaN(orderId)) {
            return res.status(400).json({ error: 'Invalid order ID' });
        }
        const order = await MarketplaceService.getOrder(orderId, req.user!.id, req.user!.role);
        res.json({ order });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/industry/orders/:id/simulate-payment — Process mock payment action
router.post('/orders/:id/simulate-payment', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const orderId = parseInt(req.params.id);
        if (isNaN(orderId)) {
            return res.status(400).json({ error: 'Invalid order ID' });
        }

        const { payment_session_id, action, failure_reason } = req.body;
        if (!payment_session_id) {
            return res.status(400).json({ error: 'payment_session_id is required' });
        }

        const result = await MarketplaceService.processOrderPayment({
            orderId,
            buyerId: req.user!.id,
            paymentSessionId: payment_session_id,
            action: action || 'SUCCESS',
            failureReason: failure_reason,
        });

        res.json(result);
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/industry/purchase/:creditId — Legacy & backward-compatible order creation
router.post('/purchase/:creditId', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const creditId = parseInt(req.params.creditId);
        if (isNaN(creditId)) {
            return res.status(400).json({ error: 'Invalid credit ID' });
        }

        const result = await MarketplaceService.createOrder({
            buyerId: req.user!.id,
            creditId,
            idempotencyKey: req.body.idempotency_key,
        });

        res.json({
            order_id: result.order.order_number,
            order_record_id: result.order.id,
            amount: Math.round(result.order.total_amount * 100),
            currency: 'INR',
            credit: result.credit,
            payment_session: result.paymentIntent,
            demo_notice: 'DEMO PAYMENT — NO REAL MONEY',
        });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// POST /api/industry/verify-payment — Legacy & backward-compatible payment verification
router.post('/verify-payment', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, credit_id, action, failure_reason } = req.body;
        const buyerId = req.user!.id;

        // Find existing order by order_number
        let orderRes = await pool.query(
            'SELECT id FROM orders WHERE order_number = $1',
            [razorpay_order_id]
        );

        let orderId: number;
        if (orderRes.rows.length > 0) {
            orderId = orderRes.rows[0].id;
        } else {
            // Synthesize order if legacy test called purchase directly
            const newOrder = await MarketplaceService.createOrder({
                buyerId,
                creditId: parseInt(credit_id),
            });
            orderId = newOrder.order.id;
        }

        const settlement = await MarketplaceService.processOrderPayment({
            orderId,
            buyerId,
            paymentSessionId: `sim_sess_${razorpay_payment_id || Date.now()}`,
            action: action || 'SUCCESS',
            failureReason: failure_reason,
        });

        res.json({
            success: settlement.success,
            transaction_id: settlement.blockchain_tx_id || (settlement as any).transaction_id,
            status: settlement.status,
            order_number: settlement.order_number,
            demo_notice: 'DEMO PAYMENT — NO REAL MONEY',
        });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// GET /api/industry/wallet — Industry wallet details, holdings, and transactions
router.get('/wallet', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const wallet = await pool.query('SELECT * FROM wallets WHERE user_id = $1', [userId]);
        const industry = await pool.query('SELECT * FROM industries WHERE user_id = $1', [userId]);

        // Holdings: active credits owned by this industry
        const holdings = await pool.query(
            `SELECT cc.*, u.name as creator_name, p.original_image_url as plant_image
             FROM carbon_credits cc
             JOIN users u ON cc.creator_id = u.id
             LEFT JOIN registered_plants p ON cc.plant_container_id = p.id
             WHERE cc.owner_id = $1 AND cc.creator_id != $1
             ORDER BY cc.updated_at DESC`,
            [userId]
        );

        // Transactions where this industry is buyer
        const txs = await pool.query(
            `SELECT t.*, cc.plant_species, cc.carbon_value, cc.carbon_points,
                    u.name as seller_name, o.order_number
             FROM transactions t
             LEFT JOIN carbon_credits cc ON t.credit_id = cc.id
             LEFT JOIN users u ON t.from_user_id = u.id
             LEFT JOIN orders o ON t.order_id = o.id
             WHERE t.to_user_id = $1
             ORDER BY t.created_at DESC LIMIT 50`,
            [userId]
        );

        res.json({
            wallet: wallet.rows[0] || { balance: 0, carbon_points: 0 },
            industry: industry.rows[0] || {},
            holdings: holdings.rows,
            total_credits_purchased: holdings.rows.length,
            carbon_offset_total_kg: industry.rows[0]?.carbon_offset_total || 0,
            total_pollution_tons: industry.rows[0]?.total_pollution_tons || 0,
            transactions: txs.rows,
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/industry/transactions — Detailed transaction ledger
router.get('/transactions', authenticate, authorize('INDUSTRY'), async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const txs = await pool.query(
            `SELECT t.*, cc.plant_species, cc.carbon_value, cc.carbon_points,
                    u_from.name as from_user_name, u_to.name as to_user_name,
                    o.order_number
             FROM transactions t
             LEFT JOIN carbon_credits cc ON t.credit_id = cc.id
             LEFT JOIN users u_from ON t.from_user_id = u_from.id
             LEFT JOIN users u_to ON t.to_user_id = u_to.id
             LEFT JOIN orders o ON t.order_id = o.id
             WHERE t.to_user_id = $1 OR t.from_user_id = $1
             ORDER BY t.created_at DESC`,
            [userId]
        );
        res.json({ transactions: txs.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

export default router;
