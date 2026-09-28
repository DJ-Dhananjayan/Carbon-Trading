import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import {
    IPaymentProvider,
    CreatePaymentIntentParams,
    PaymentIntentResult,
    ProcessPaymentParams,
    PaymentVerificationResult,
} from './types';

interface MockSession {
    sessionId: string;
    orderId: number;
    orderNumber: string;
    amount: number;
    currency: string;
    buyerId: number;
    status: 'INITIATED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'CANCELLED';
    createdAt: Date;
    expiresAt: Date;
    processedPaymentId?: string;
}

export class MockPaymentProvider implements IPaymentProvider {
    readonly name = 'MOCK_PAYMENT_GATEWAY';

    // In-memory session registry and used payment IDs for replay protection
    private sessions = new Map<string, MockSession>();
    private usedPaymentIds = new Set<string>();

    async createPaymentIntent(params: CreatePaymentIntentParams): Promise<PaymentIntentResult> {
        const sessionId = `sim_sess_${uuidv4().replace(/-/g, '').substring(0, 16)}`;
        const clientSecret = crypto.randomBytes(24).toString('hex');
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 30 * 60 * 1000); // 30 minutes validity

        const session: MockSession = {
            sessionId,
            orderId: params.orderId,
            orderNumber: params.orderNumber,
            amount: params.amount,
            currency: params.currency || 'INR',
            buyerId: params.buyerId,
            status: 'INITIATED',
            createdAt: now,
            expiresAt,
        };

        this.sessions.set(sessionId, session);

        console.log(
            `[MockPaymentGateway] Created demo payment intent for Order ${params.orderNumber} (₹${params.amount}): session=${sessionId}`
        );

        return {
            paymentSessionId: sessionId,
            provider: this.name,
            amount: params.amount,
            currency: params.currency || 'INR',
            status: 'INITIATED',
            clientSecret,
            demoNotice: 'DEMO PAYMENT — NO REAL MONEY',
            allowedActions: ['SUCCESS', 'FAILURE', 'CANCEL'],
            expiresAt: expiresAt.toISOString(),
        };
    }

    async verifyAndProcessPayment(params: ProcessPaymentParams): Promise<PaymentVerificationResult> {
        const session = this.sessions.get(params.paymentSessionId);

        if (!session) {
            // If session was restarted or synthesized, check if valid format
            if (!params.paymentSessionId.startsWith('sim_sess_')) {
                throw new Error('Invalid or unknown simulated payment session');
            }
        }

        const now = new Date();
        if (session && session.expiresAt < now) {
            session.status = 'CANCELLED';
            throw new Error('Simulated payment session has expired');
        }

        // Action routing
        if (params.action === 'CANCEL') {
            if (session) session.status = 'CANCELLED';
            return {
                success: false,
                paymentId: `sim_pay_cancelled_${uuidv4().substring(0, 8)}`,
                orderNumber: params.orderNumber,
                status: 'CANCELLED',
                amount: session ? session.amount : 0,
                currency: session ? session.currency : 'INR',
                providerTransactionId: `sim_tx_canc_${Date.now()}`,
                failureReason: 'User cancelled simulated payment',
                verifiedAt: now.toISOString(),
                isSimulated: true,
                demoNotice: 'DEMO PAYMENT — NO REAL MONEY',
            };
        }

        if (params.action === 'FAILURE') {
            if (session) session.status = 'FAILED';
            return {
                success: false,
                paymentId: `sim_pay_failed_${uuidv4().substring(0, 8)}`,
                orderNumber: params.orderNumber,
                status: 'FAILED',
                amount: session ? session.amount : 0,
                currency: session ? session.currency : 'INR',
                providerTransactionId: `sim_tx_fail_${Date.now()}`,
                failureReason: params.failureReason || 'Simulated bank card decline (insufficient demo funds)',
                verifiedAt: now.toISOString(),
                isSimulated: true,
                demoNotice: 'DEMO PAYMENT — NO REAL MONEY',
            };
        }

        if (params.action === 'SUCCESS') {
            if (session?.status === 'PAID') {
                throw new Error('Payment replay error: This payment ID has already been settled and cannot be reprocessed');
            }

            // Generate unique mock payment ID
            const paymentId = session?.processedPaymentId || `sim_pay_${uuidv4().replace(/-/g, '').substring(0, 16)}`;

            // Double-spend / Replay Protection
            if (this.usedPaymentIds.has(paymentId) || this.usedPaymentIds.has(params.paymentSessionId)) {
                console.error(`[MockPaymentGateway] Replay attack detected for payment ID: ${paymentId}`);
                throw new Error('Payment replay error: This payment ID has already been settled and cannot be reprocessed');
            }

            this.usedPaymentIds.add(paymentId);
            this.usedPaymentIds.add(params.paymentSessionId);
            if (session) {
                session.status = 'PAID';
                session.processedPaymentId = paymentId;
            }

            console.log(
                `[MockPaymentGateway] Verified successful demo payment for Order ${params.orderNumber}: paymentId=${paymentId}`
            );

            return {
                success: true,
                paymentId,
                orderNumber: params.orderNumber,
                status: 'PAID',
                amount: session ? session.amount : 0,
                currency: session ? session.currency : 'INR',
                providerTransactionId: `sim_gateway_ref_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
                verifiedAt: now.toISOString(),
                isSimulated: true,
                demoNotice: 'DEMO PAYMENT — NO REAL MONEY',
            };
        }

        throw new Error(`Unsupported payment simulation action: ${(params as any).action}`);
    }

    /**
     * Clear mock state (useful for tests)
     */
    reset() {
        this.sessions.clear();
        this.usedPaymentIds.clear();
    }
}
