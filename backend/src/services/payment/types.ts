export interface CreatePaymentIntentParams {
    orderId: number;
    orderNumber: string;
    amount: number; // in INR rupees
    currency: string;
    buyerId: number;
    buyerEmail?: string;
    description: string;
    idempotencyKey?: string;
}

export interface PaymentIntentResult {
    paymentSessionId: string;
    provider: string; // 'MOCK_GATEWAY'
    amount: number;
    currency: string;
    status: 'INITIATED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'CANCELLED';
    clientSecret: string;
    demoNotice: string;
    allowedActions: Array<'SUCCESS' | 'FAILURE' | 'CANCEL'>;
    expiresAt: string;
}

export interface ProcessPaymentParams {
    paymentSessionId: string;
    orderNumber: string;
    action: 'SUCCESS' | 'FAILURE' | 'CANCEL';
    failureReason?: string;
    paymentMethod?: string;
    simulationDelayMs?: number;
}

export interface PaymentVerificationResult {
    success: boolean;
    paymentId: string;
    orderNumber: string;
    status: 'PAID' | 'FAILED' | 'CANCELLED';
    amount: number;
    currency: string;
    providerTransactionId: string;
    failureReason?: string;
    verifiedAt: string;
    isSimulated: true;
    demoNotice: string;
}

export interface IPaymentProvider {
    readonly name: string;
    createPaymentIntent(params: CreatePaymentIntentParams): Promise<PaymentIntentResult>;
    verifyAndProcessPayment(params: ProcessPaymentParams): Promise<PaymentVerificationResult>;
}
