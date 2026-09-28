import {
    IPaymentProvider,
    CreatePaymentIntentParams,
    PaymentIntentResult,
    ProcessPaymentParams,
    PaymentVerificationResult,
} from './types';
import { MockPaymentProvider } from './mockProvider';

export class PaymentService {
    private static provider: IPaymentProvider = new MockPaymentProvider();

    /**
     * Switch payment provider (e.g. for testing or future real provider integration).
     */
    static setProvider(newProvider: IPaymentProvider) {
        this.provider = newProvider;
    }

    /**
     * Get active provider instance.
     */
    static getProvider(): IPaymentProvider {
        return this.provider;
    }

    /**
     * Initiate payment intent for an order.
     */
    static async createPaymentIntent(params: CreatePaymentIntentParams): Promise<PaymentIntentResult> {
        return await this.provider.createPaymentIntent(params);
    }

    /**
     * Verify and process simulated payment.
     */
    static async verifyAndProcessPayment(params: ProcessPaymentParams): Promise<PaymentVerificationResult> {
        return await this.provider.verifyAndProcessPayment(params);
    }
}

export * from './types';
export { MockPaymentProvider };
